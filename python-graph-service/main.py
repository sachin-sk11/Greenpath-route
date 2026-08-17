"""GreenPath graph service: the custom Dijkstra-backed /green-route API only."""
import os

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

import db
from dijkstra_service import dijkstra, path_to_geojson, segments_to_colored_geojson
from graph_service import get_graph, add_travel_time_weights, add_aqi_weights, normalize_graph_weights
from idw_service import haversine_km


# The graph calculation is deliberately unchanged from the former FastAPI
# application. It is cached per process because loading and weighting the
# Bengaluru graph is expensive.
_graph_cache = {"graph": None}
ROUTE_PROXY_DEBUG = os.getenv("GREENPATH_ROUTE_PROXY_DEBUG", "").lower() in {"1", "true", "yes"}


def get_weighted_graph():
    if _graph_cache["graph"] is None:
        print("Building weighted graph (first request since startup)...")
        graph = get_graph()
        graph = add_travel_time_weights(graph)

        with db.get_conn() as conn:
            stations = db.latest_reading_all_stations(conn)

        graph = add_aqi_weights(graph, stations)
        graph = normalize_graph_weights(graph)
        _graph_cache["graph"] = graph
        print("Weighted graph ready and cached.")
    return _graph_cache["graph"]


def nearest_node(graph, lat, lon):
    """Simple linear-scan nearest-node lookup (avoids scikit-learn)."""
    best_node, best_dist = None, float("inf")
    for node, data in graph.nodes(data=True):
        dist = haversine_km(lat, lon, data["y"], data["x"])
        if dist < best_dist:
            best_node, best_dist = node, dist
    return best_node


app = FastAPI(title="GreenPath Bengaluru Graph Service")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup():
    db.init_db()


def _parse_latlon(value: str, field_name: str) -> tuple[float, float]:
    try:
        lat_str, lon_str = value.split(",")
        return float(lat_str), float(lon_str)
    except (ValueError, AttributeError):
        raise HTTPException(status_code=400, detail=f"'{field_name}' must be 'lat,lon', got '{value}'")


@app.get("/green-route")
def green_route(src: str, dst: str, alpha: float = 0.5):
    if not 0.0 <= alpha <= 1.0:
        raise HTTPException(status_code=400, detail="alpha must be between 0.0 and 1.0")

    src_lat, src_lon = _parse_latlon(src, "src")
    dst_lat, dst_lon = _parse_latlon(dst, "dst")

    graph = get_weighted_graph()
    source = nearest_node(graph, src_lat, src_lon)
    target = nearest_node(graph, dst_lat, dst_lon)

    try:
        result = dijkstra(graph, source, target, alpha, debug=ROUTE_PROXY_DEBUG)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error))

    return {
        "geometry": path_to_geojson(graph, result["path"]),
        "segments": segments_to_colored_geojson(graph, result["segments"]),
        "duration_seconds": result["total_travel_time_s"],
        "distance_meters": result["total_distance_m"],
        "avg_aqi_exposure": result["total_aqi_exposure"] / max(len(result["path"]) - 1, 1),
        "alpha": alpha,
    }
