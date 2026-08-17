"""
Phase 4 — Custom weighted graph.

Step 3: extract the Bengaluru drivable road network using OSMnx and
cache it locally so it doesn't get re-downloaded on every run.
"""
from pathlib import Path
import ast
import os

import osmnx as ox
from idw_service import haversine_km, idw_estimate

# Preserve the existing cached graph location instead of extracting it again.
GRAPH_CACHE_PATH = Path(os.getenv("GREENPATH_GRAPH_PATH", str(Path(__file__).resolve().parent.parent / "backend" / "bengaluru_graph.graphml")))

# Same rough bounding area as your AQI stations — central Bengaluru.
# Using a place name is simpler than a manual bounding box and lets
# OSMnx resolve the boundary via Nominatim.
PLACE_NAME = "Bengaluru, Karnataka, India"


# Land-use-regression-inspired routing proxy. These values are deliberately
# kept as data so they can be calibrated without changing the routing logic.
# They reflect the highway categories present in the cached Bengaluru graph.
ROAD_TYPE_MULTIPLIERS = {
    "motorway": 1.35,
    "motorway_link": 1.35,
    "trunk": 1.35,
    "trunk_link": 1.35,
    "primary": 1.20,
    "primary_link": 1.20,
    "secondary": 1.12,
    "secondary_link": 1.12,
    "tertiary": 1.05,
    "tertiary_link": 1.05,
    "residential": 1.00,
    "living_street": 1.00,
    "unclassified": 1.00,
    "road": 1.00,
    "busway": 1.00,
}
DEFAULT_ROAD_TYPE_MULTIPLIER = 1.00

# Additional zones can be appended here without changing the weighting code.
# Coordinates are approximate zone centres; each multiplier applies to edges
# whose midpoint falls within the configured radius.
INDUSTRIAL_POLLUTION_ZONES = [
    {
        "name": "Peenya Industrial Area",
        "lat": 13.0300,
        "lon": 77.5150,
        "radius_km": 2.0,
        "multiplier": 1.15,
    },
]


def _highway_values(highway):
    """Return OSM highway values as a normalized list, including GraphML lists."""
    if highway is None:
        return []
    if isinstance(highway, (list, tuple, set)):
        values = []
        for value in highway:
            values.extend(_highway_values(value))
        return values
    if isinstance(highway, str):
        value = highway.strip()
        if not value:
            return []
        # OSMnx normally restores lists from GraphML, but accept a serialized
        # list as well so this remains robust across cached graph versions.
        if value.startswith("[") and value.endswith("]"):
            try:
                parsed = ast.literal_eval(value)
            except (ValueError, SyntaxError):
                parsed = value
            if isinstance(parsed, (list, tuple, set)):
                return _highway_values(parsed)
        return [value]
    return [str(highway)]


def road_type_multiplier(highway):
    """Use the highest applicable road multiplier for multi-value OSM tags."""
    values = _highway_values(highway)
    return max(
        (ROAD_TYPE_MULTIPLIERS.get(value, DEFAULT_ROAD_TYPE_MULTIPLIER) for value in values),
        default=DEFAULT_ROAD_TYPE_MULTIPLIER,
    )


def industrial_zone_multiplier(lat, lon):
    """Return the highest matching zone penalty and its names for an edge midpoint."""
    matching_zones = [
        zone for zone in INDUSTRIAL_POLLUTION_ZONES
        if haversine_km(lat, lon, zone["lat"], zone["lon"]) <= zone["radius_km"]
    ]
    if not matching_zones:
        return 1.0, []
    return max(zone["multiplier"] for zone in matching_zones), [zone["name"] for zone in matching_zones]


def get_graph(force_refresh: bool = False):
    """
    Returns the cached graph if it exists, otherwise downloads it from
    OSM via OSMnx and caches it to GRAPH_CACHE_PATH for next time.
    """
    if GRAPH_CACHE_PATH.exists() and not force_refresh:
        print(f"Loading cached graph from {GRAPH_CACHE_PATH}")
        return ox.load_graphml(GRAPH_CACHE_PATH)

    print(f"Downloading drivable network for '{PLACE_NAME}' — this can take a few minutes...")
    graph = ox.graph_from_place(PLACE_NAME, network_type="drive")

    print(f"Caching graph to {GRAPH_CACHE_PATH}")
    ox.save_graphml(graph, GRAPH_CACHE_PATH)

    return graph





DEFAULT_SPEED_KPH = 30.0  # fallback for edges with no speed data


def add_travel_time_weights(graph):
    """
    For every edge, compute a travel_time_s attribute from length (meters)
    and speed limit (kph). OSM's 'maxspeed' tag is inconsistent — sometimes
    a string, sometimes a list (multiple lanes/directions), sometimes
    missing entirely — so this normalizes all of that to one float per edge.
    """
    for u, v, key, data in graph.edges(keys=True, data=True):
        length_m = data.get("length", 0.0)

        speed_kph = _parse_speed(data.get("maxspeed"))
        if speed_kph is None:
            speed_kph = DEFAULT_SPEED_KPH

        travel_time_s = (length_m / 1000.0) / speed_kph * 3600.0
        data["travel_time_s"] = travel_time_s
        data["speed_kph_used"] = speed_kph

    return graph


def _parse_speed(maxspeed_value):
    """Normalize OSM's messy maxspeed tag into a single float (kph) or None."""
    if maxspeed_value is None:
        return None

    # OSMnx sometimes gives a list if OSM has multiple conflicting tags — take the first.
    if isinstance(maxspeed_value, list):
        maxspeed_value = maxspeed_value[0] if maxspeed_value else None
        if maxspeed_value is None:
            return None

    if isinstance(maxspeed_value, (int, float)):
        return float(maxspeed_value)

    if isinstance(maxspeed_value, str):
        digits = "".join(c for c in maxspeed_value if c.isdigit() or c == ".")
        if digits:
            try:
                return float(digits)
            except ValueError:
                return None

    return None




# ~0.002 degrees latitude ≈ 220m — a reasonable grid cell size to balance
# accuracy against not re-running IDW hundreds of thousands of times.
GRID_PRECISION = 3  # decimal places to round lat/lon to for grid snapping


def _grid_key(lat, lon):
    return (round(lat, GRID_PRECISION), round(lon, GRID_PRECISION))


from datetime import datetime, timezone, timedelta

MAX_READING_AGE_HOURS = 24*34  # stale readings don't count toward the city-wide fallback average


def _is_reading_fresh(station, max_age_hours=MAX_READING_AGE_HOURS):
    """
    Checks station_time (when WAQI says the reading was taken) if present,
    otherwise falls back to fetched_at (when we pulled it). A reading with
    neither timestamp is treated as stale — we'd rather exclude it than
    silently trust an unknown-age number.
    """
    timestamp_str = station.get("station_time") or station.get("fetched_at")
    if not timestamp_str:
        return False

    try:
        reading_time = datetime.fromisoformat(timestamp_str)
        if reading_time.tzinfo is None:
            reading_time = reading_time.replace(tzinfo=timezone.utc)
    except ValueError:
        return False

    age = datetime.now(timezone.utc) - reading_time
    return age <= timedelta(hours=max_age_hours)


def add_aqi_weights(graph, stations, max_radius_km=3.0):
    """
    For every edge, compute the raw ``aqi_exposure`` using IDW at the edge's
    midpoint, plus a separate ``routing_aqi_exposure`` used only by Dijkstra.
    The routing value applies configurable road-type and industrial-zone
    proxy multipliers; the raw IDW value remains available for API reporting.
    Uses a coarse grid cache so nearby edges reuse the same interpolated value
    instead of recomputing IDW per edge.

    Edges outside IDW's coverage radius fall back to the city-wide average
    AQI — computed only from readings fresher than MAX_READING_AGE_HOURS,
    so one stale station doesn't skew the fallback for ~70% of the graph.
    A full staleness/fallback system comes in Phase 6; this is a minimal
    guard so Phase 4's routing isn't distorted by it in the meantime.

    stations: list of station dicts (same shape as db.latest_reading_all_stations()).
    """
    valid_stations = [s for s in stations if s.get("aqi") is not None]
    fresh_stations = [s for s in valid_stations if _is_reading_fresh(s)]
    stale_count = len(valid_stations) - len(fresh_stations)

    # Prefer fresh readings. If WAQI has no fresh station data at all, use the
    # last known readings so routing remains available, while marking every
    # resulting confidence value as stale for the frontend.
    using_stale_fallback = not fresh_stations and bool(valid_stations)
    weight_stations = fresh_stations or valid_stations
    city_avg_aqi = (
        sum(s["aqi"] for s in weight_stations) / len(weight_stations)
        if weight_stations else 0.0
    )

    if stale_count:
        print(f"Excluded {stale_count} stale reading(s) (older than {MAX_READING_AGE_HOURS}h) from city average")

    grid_cache = {}
    covered_edges = 0
    fallback_edges = 0

    for u, v, key, data in graph.edges(keys=True, data=True):
        u_data, v_data = graph.nodes[u], graph.nodes[v]
        mid_lat = (u_data["y"] + v_data["y"]) / 2
        mid_lon = (u_data["x"] + v_data["x"]) / 2

        grid_key = _grid_key(mid_lat, mid_lon)

        if grid_key not in grid_cache:
            grid_cache[grid_key] = idw_estimate(mid_lat, mid_lon, weight_stations, max_radius_km=max_radius_km)

        result = grid_cache[grid_key]

        if result["aqi"] is not None:
            raw_aqi_exposure = result["aqi"]
            data["aqi_confidence"] = (
                f"stale_{result['confidence']}" if using_stale_fallback else result["confidence"]
            )
            covered_edges += 1
        else:
            raw_aqi_exposure = city_avg_aqi
            data["aqi_confidence"] = "stale_city_average" if using_stale_fallback else "city_average"
            fallback_edges += 1

        road_multiplier = road_type_multiplier(data.get("highway"))
        zone_multiplier, zone_names = industrial_zone_multiplier(mid_lat, mid_lon)
        data["aqi_exposure"] = raw_aqi_exposure
        data["road_type_multiplier"] = road_multiplier
        data["industrial_zone_multiplier"] = zone_multiplier
        data["industrial_zone_names"] = ", ".join(zone_names)
        data["routing_aqi_exposure"] = raw_aqi_exposure * road_multiplier * zone_multiplier

    print(f"AQI grid cache: {len(grid_cache)} unique cells for {len(graph.edges)} edges")
    freshness = "stale fallback" if using_stale_fallback else "fresh readings"
    print(f"City average AQI (fallback, {freshness}): {city_avg_aqi}")
    print(f"Edges with real IDW coverage: {covered_edges}, using city-average fallback: {fallback_edges}")

    return graph



def normalize_graph_weights(graph):
    """
    Min-max normalizes travel_time_s and routing_aqi_exposure across all
    edges, storing norm_travel_time and norm_aqi_exposure (each 0-1) per edge.
    Raw aqi_exposure remains pure IDW for user-facing reporting.
    This must run after add_travel_time_weights() and add_aqi_weights().

    Also stores the min/max stats as graph-level metadata (graph.graph)
    so they're inspectable later without recomputing.
    """
    all_times = [data["travel_time_s"] for _, _, data in graph.edges(data=True)]
    all_aqis = [data["routing_aqi_exposure"] for _, _, data in graph.edges(data=True)]

    time_min, time_max = min(all_times), max(all_times)
    aqi_min, aqi_max = min(all_aqis), max(all_aqis)

    time_range = time_max - time_min or 1.0  # avoid divide-by-zero if graph is degenerate
    aqi_range = aqi_max - aqi_min or 1.0

    for u, v, key, data in graph.edges(keys=True, data=True):
        data["norm_travel_time"] = (data["travel_time_s"] - time_min) / time_range
        data["norm_aqi_exposure"] = (data["routing_aqi_exposure"] - aqi_min) / aqi_range

    graph.graph["travel_time_range"] = (time_min, time_max)
    graph.graph["routing_aqi_exposure_range"] = (aqi_min, aqi_max)

    print(f"Travel time range: {time_min:.1f}s - {time_max:.1f}s")
    print(f"Routing AQI exposure range (IDW x road/zone proxy): {aqi_min:.1f} - {aqi_max:.1f}")

    return graph


def edge_cost(data, alpha):
    """
    Combined cost for a single edge, given normalized weights already
    computed by normalize_graph_weights().

    alpha=1.0 -> pure fastest routing (ignores AQI entirely)
    alpha=0.0 -> pure clean-air routing (ignores travel time entirely)
    """
    return alpha * data["norm_travel_time"] + (1 - alpha) * data["norm_aqi_exposure"]


if __name__ == "__main__":
    import db

    g = get_graph()
    print(f"Graph loaded: {len(g.nodes)} nodes, {len(g.edges)} edges")

    g = add_travel_time_weights(g)

    with db.get_conn() as conn:
        stations = db.latest_reading_all_stations(conn)
    print(f"Loaded {len(stations)} stations from SQLite")

    g = add_aqi_weights(g, stations)
    g = normalize_graph_weights(g)

    sample_edges = list(g.edges(keys=True, data=True))[:5]
    for u, v, key, data in sample_edges:
        cost_fast = edge_cost(data, alpha=1.0)
        cost_clean = edge_cost(data, alpha=0.0)
        cost_mid = edge_cost(data, alpha=0.5)
        print(f"  edge {u}->{v}: norm_time={data['norm_travel_time']:.4f}, "
              f"norm_aqi={data['norm_aqi_exposure']:.4f}, "
              f"cost(α=1.0)={cost_fast:.4f}, cost(α=0.5)={cost_mid:.4f}, cost(α=0.0)={cost_clean:.4f}")
