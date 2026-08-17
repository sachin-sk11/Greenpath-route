# GreenPath Bengaluru

Pollution-aware route planner for Bengaluru — compares the fastest route
(OSRM) against a live-AQI-optimized "green route" (custom weighted Dijkstra),
with real-time AQI data from WAQI and per-segment pollution visualization.

**Status:** Phases 0–4 complete and working end-to-end.

| ![Fastest route](screenshots/path1.png) | ![Green route](screenshots/path2.png) | ![AQI markers](screenshots/path3.png) |

```
## What's here
greenpath/
│
├── README.md                     # Project overview, setup instructions, API documentation
├── start-all.ps1                 # Starts OSRM, FastAPI backend, and frontend
│
├── backend/
│   ├── main.py                   # FastAPI application and API endpoints
│   ├── aqi_service.py            # WAQI API client, Bengaluru stations, AQI color mapping
│   ├── db.py                     # SQLite schema and database helper functions
│   ├── idw_service.py            # Inverse Distance Weighting (IDW) interpolation
│   ├── route_aqi.py              # Route sampling and AQI aggregation (Phase 3)
│   ├── graph_service.py          # OSMnx graph loading, graph caching, edge cost computation
│   ├── dijkstra_service.py       # Custom Dijkstra implementation and GeoJSON conversion
│   ├── requirements.txt          # Python dependencies
│   ├── .env.example              # Environment variable template
│   ├── .env                      # Local environment variables (not committed)
│   ├── greenpath.db              # SQLite database (generated at runtime)
│   └── venv/                     # Python virtual environment
│
├── frontend/
│   ├── index.html                # Leaflet map UI
│   ├── app.js                    # Frontend logic: routing, AQI markers, green-route visualization
│   └── style.css                 # Application styling
│
└── osrm-bengaluru/
    ├── bengaluru.osm.pbf         # Downloaded OpenStreetMap extract
    ├── bengaluru.osrm*           # Preprocessed OSRM routing files
    └── ...                       # Other OSRM-generated files
```
## Run it

## Phase 0 — OSRM setup (one-time)

GreenPath's fastest-route feature depends on a locally-run OSRM instance,
which needs the Bengaluru road network preprocessed once before it can serve routes.

**1. Get the OSM extract:**
Download the Karnataka extract (or a Bengaluru-clipped `.pbf`) from
[Geofabrik](https://download.geofabrik.de/asia/india/karnataka.html),
save it as `bengaluru.osm.pbf` in a folder (this project used
`C:\Users\Sachin\osrm-bengaluru` — adjust paths below if yours differs).

**2. Preprocess it (run once, in order):**
```powershell
docker run --rm -t -v "C:\Users\Sachin\osrm-bengaluru:/data" ghcr.io/project-osrm/osrm-backend:v26.4.0 osrm-extract -p /opt/car.lua /data/bengaluru.osm.pbf
docker run --rm -t -v "C:\Users\Sachin\osrm-bengaluru:/data" ghcr.io/project-osrm/osrm-backend:v26.4.0 osrm-partition /data/bengaluru.osrm
docker run --rm -t -v "C:\Users\Sachin\osrm-bengaluru:/data" ghcr.io/project-osrm/osrm-backend:v26.4.0 osrm-customize /data/bengaluru.osrm
```

**3. Serve it (run every time you use the app):**
```powershell
docker run --rm -t -p 5000:5000 -v "C:\Users\Sachin\osrm-bengaluru:/data" ghcr.io/project-osrm/osrm-backend:v26.4.0 osrm-routed --algorithm mld /data/bengaluru.osrm
```
Confirm it's working:
```powershell
curl "http://localhost:5000/route/v1/driving/77.5946,12.9716;77.6046,12.9816"
```

## Run everything

## Service split (current architecture)

The browser still calls `http://localhost:8000` and needs no frontend changes:
Express preserves the existing `/fastest-route`, `/aqi-stations`, `/route-aqi`,
`/green-route`, and `/health` paths and response fields. It owns OSRM and WAQI
requests and writes AQI readings to the original `backend/greenpath.db` file.
The graph-only FastAPI service runs on port `8001`; Express forwards
`/green-route` to it unchanged. It reads that same SQLite file and retains the
existing cached graph at `backend/bengaluru_graph.graphml`.

Start the graph service before Express (then start OSRM before using
`/fastest-route`):

```powershell
# One-time setup for the graph service
cd python-graph-service
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload --port 8001

# In a second terminal, one-time Express setup then run it
cd express-backend
copy .env.example .env   # set WAQI_TOKEN
npm.cmd install
npm.cmd start
```

`start-all.ps1` starts OSRM, the Python graph service (8001), Express (8000),
and the frontend. Run the one-time setup above first so
`python-graph-service/venv` and `express-backend/node_modules` exist.

Easiest: from the project root, run `.\start-all.ps1` — opens each service in
its own terminal window.

Manual setup, if you'd rather do it by hand:

1. **Get a free WAQI token:** https://aqicn.org/data-platform/token/

2. **Graph service:**
```powershell
   cd python-graph-service
   python -m venv venv
   .\venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   uvicorn main:app --reload --port 8001
```

3. **Express API:**
```powershell
   cd express-backend
   copy .env.example .env   # then fill in WAQI_TOKEN
   npm.cmd install
   npm.cmd start
```

4. **Frontend:** open `frontend/index.html` directly, or serve it properly:
```powershell
   cd frontend
   python -m http.server 5500
```

**First-time notes:**
- `backend/greenpath.db` (SQLite) is created automatically on first run and is shared by both services.
- `backend/bengaluru_graph.graphml` (cached road network) downloads
  automatically on the first `/green-route` request — this can take a
  few minutes the very first time, and is fast on every request after.
- Neither file is committed to this repo (see `.gitignore`) — both
  regenerate on their own.

## Endpoints

- `GET /fastest-route?src=lat,lon&dst=lat,lon` — proxies OSRM (Phase 1)
- `GET /aqi-stations?refresh=true|false` — live AQI for tracked stations, persisted to SQLite (Phase 2)
- `POST /route-aqi` — AQI exposure (avg + peak) for a given route geometry (Phase 3)
- `GET /green-route?src=lat,lon&dst=lat,lon&alpha=0.5` — custom-weighted cleanest route, alpha trades off speed vs. air quality (Phase 4)
- `GET /health`

## Known limitations (current, honest state)

- **Station coverage:** of the 10 originally targeted Bengaluru locations,
  only 7 have a real WAQI monitoring station nearby. Bannerghatta Road and
  Dasarahalli have no live data — routes near them fall back to a city-wide
  average AQI rather than fabricating a number.
- **Data freshness:** several WAQI Bengaluru stations update on the order
  of weeks, not hours — this is a real limitation of the free public data
  source, not a bug in this app. One station (Peenya) was excluded from
  city-wide averaging for being over a month stale; a proper staleness/
  fallback system per station is a planned future phase.
- **Travel-time model:** ~98% of OSM edges in this region have no `maxspeed`
  tag, so most roads use a flat 30kph default. Real-world OSRM routing
  (used for the fastest-route comparison) has more accurate speed profiles.
- **No docker-compose yet** — OSRM, backend, and frontend currently run as
  three separate processes (see `start-all.ps1`); a single-command Docker
  Compose setup is a planned future step.

## Roadmap

Phases 0–4 (routing, live AQI, interpolation, custom weighted green-route
algorithm) are complete. Planned next: comparison UI polish, caching/
fallback for stale AQI data, trend-aware warnings, and deployment.
