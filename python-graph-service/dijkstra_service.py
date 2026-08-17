"""
Phase 4 — Custom Dijkstra implementation.

Hand-written (not networkx.shortest_path) so it can use our combined
alpha-weighted edge cost, and so it's something you can actually explain
in depth rather than a black-box library call.
"""
import heapq

from graph_service import edge_cost


def dijkstra(graph, source, target, alpha, debug=False):
    """
    Standard priority-queue Dijkstra over a MultiDiGraph (as returned by
    OSMnx), using edge_cost(data, alpha) as the per-edge weight.

    Returns:
        {
          "path": [node_id, ...],       # ordered list of node IDs, source -> target
          "total_cost": float,           # sum of edge_cost() along the path
          "total_travel_time_s": float,  # sum of real travel_time_s along the path
          "total_aqi_exposure": float,   # sum of raw IDW AQI along the path
        }
    Raises ValueError if no path exists.
    """
    if source not in graph or target not in graph:
        raise ValueError(f"Source or target node not in graph: {source}, {target}")

    print(f"Dijkstra edge-cost alpha: {alpha}")

    # dist[node] = best known cost from source to node so far
    dist = {source: 0.0}
    prev = {}  # prev[node] = (previous_node, edge_key) used to reach it on the best path

    # Priority queue entries: (cost_so_far, node_id)
    queue = [(0.0, source)]
    visited = set()

    while queue:
        current_cost, current_node = heapq.heappop(queue)

        if current_node in visited:
            continue  # stale queue entry from before we found a better path
        visited.add(current_node)

        if current_node == target:
            break  # shortest path to target is finalized

        # graph[current_node] gives {neighbor: {edge_key: edge_data_dict}} for a MultiDiGraph
        for neighbor, edges in graph[current_node].items():
            if neighbor in visited:
                continue

            # A MultiDiGraph can have multiple parallel edges between two
            # nodes (e.g. divided roads) — take the cheapest one.
            best_edge_key, best_edge_cost = None, None
            for edge_key, edge_data in edges.items():
                cost = edge_cost(edge_data, alpha)
                if best_edge_cost is None or cost < best_edge_cost:
                    best_edge_key, best_edge_cost = edge_key, cost

            new_cost = current_cost + best_edge_cost

            if neighbor not in dist or new_cost < dist[neighbor]:
                dist[neighbor] = new_cost
                prev[neighbor] = (current_node, best_edge_key)
                heapq.heappush(queue, (new_cost, neighbor))

    if target not in dist:
        raise ValueError(f"No path found between {source} and {target}")

    # Reconstruct path by walking prev[] backward from target to source.
    path = [target]
    node = target
    while node != source:
        prev_node, _ = prev[node]
        path.append(prev_node)
        node = prev_node
    path.reverse()

    # Sum raw (non-normalized) travel time and IDW AQI along the selected path
    # for reporting. The adjusted routing AQI affects only the abstract cost.
    total_travel_time_s = 0.0
    total_aqi_exposure = 0.0
    total_distance_m = 0.0
    segments = []
    for i in range(len(path) - 1):
        u, v = path[i], path[i + 1]
        edges = graph[u][v]
        _, edge_key = prev[path[i + 1]]
        edge_data = edges[edge_key]
        total_travel_time_s += edge_data["travel_time_s"]
        raw_aqi_exposure = edge_data["aqi_exposure"]
        routing_aqi_exposure = edge_data.get("routing_aqi_exposure", raw_aqi_exposure)
        total_aqi_exposure += raw_aqi_exposure
        total_distance_m += edge_data.get("length", 0.0)

        segments.append({
            "from_node": u,
            "to_node": v,
            "aqi_exposure": raw_aqi_exposure,
            "routing_aqi_exposure": routing_aqi_exposure,
            "road_type_multiplier": edge_data.get("road_type_multiplier", 1.0),
            "industrial_zone_multiplier": edge_data.get("industrial_zone_multiplier", 1.0),
            "industrial_zone_names": edge_data.get("industrial_zone_names", ""),
            "highway": edge_data.get("highway"),
            "aqi_confidence": edge_data["aqi_confidence"],
        })

    if debug:
        print(f"AQI routing proxy debug: {len(segments)} edge(s), alpha={alpha}")
        for index, segment in enumerate(segments, start=1):
            zone_label = segment["industrial_zone_names"] or "none"
            print(
                f"  edge {index}: {segment['from_node']}->{segment['to_node']} "
                f"highway={segment['highway']!r} raw_idw_aqi={segment['aqi_exposure']:.2f} "
                f"road_multiplier={segment['road_type_multiplier']:.2f} "
                f"industrial_multiplier={segment['industrial_zone_multiplier']:.2f} "
                f"zones={zone_label!r} adjusted_aqi_exposure={segment['routing_aqi_exposure']:.2f}"
            )

    return {
        "path": path,
        "total_cost": dist[target],
        "total_travel_time_s": total_travel_time_s,
        "total_aqi_exposure": total_aqi_exposure,
        "total_distance_m": total_distance_m,
        "segments": segments,
    }


def segments_to_colored_geojson(graph, segments):
    """
    Converts the per-edge `segments` list from dijkstra() into a list of
    small GeoJSON LineStrings, each tagged with an AQI color band — so the
    frontend can draw the route as many short colored pieces instead of
    one flat-colored line.
    """
    from aqi_colors import aqi_color

    features = []
    for seg in segments:
        u_data = graph.nodes[seg["from_node"]]
        v_data = graph.nodes[seg["to_node"]]
        features.append({
            "geometry": {
                "type": "LineString",
                "coordinates": [[u_data["x"], u_data["y"]], [v_data["x"], v_data["y"]]],
            },
            "aqi_exposure": seg["aqi_exposure"],
            "aqi_confidence": seg["aqi_confidence"],
            "color": aqi_color(seg["aqi_exposure"]),
        })
    return features


def path_to_geojson(graph, path):
    """
    Converts a list of node IDs into a GeoJSON LineString, using each
    node's stored lat/lon (OSMnx stores these as 'y' and 'x' respectively).
    """
    coordinates = [[graph.nodes[node]["x"], graph.nodes[node]["y"]] for node in path]
    return {"type": "LineString", "coordinates": coordinates}
