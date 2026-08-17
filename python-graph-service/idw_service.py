"""
Phase 3 — Inverse Distance Weighting (IDW) interpolation.

Step 1: given a target lat/lon and a list of nearby AQI stations,
estimate the AQI at that point using inverse-square distance weighting,
with a confidence flag based on station coverage.
"""
import math

# Stations farther than this are not trusted for interpolation at all.
DEFAULT_MAX_RADIUS_KM = 3.0


def haversine_km(lat1, lon1, lat2, lon2):
    """Great-circle distance between two lat/lon points, in kilometers."""
    R = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)

    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * R * math.asin(math.sqrt(a))


def idw_estimate(target_lat, target_lon, stations, max_radius_km=DEFAULT_MAX_RADIUS_KM):
    """
    stations: list of dicts, each with at least {"lat", "lon", "aqi"}.
              Stations with aqi=None are ignored (no valid reading).

    Returns a dict:
        {
          "aqi": float or None,       # interpolated estimate
          "confidence": "high" | "medium" | "low" | "none",
          "stations_used": int,
          "nearest_distance_km": float or None,
        }
    """
    in_range = []
    for s in stations:
        if s.get("aqi") is None:
            continue
        dist = haversine_km(target_lat, target_lon, s["lat"], s["lon"])
        if dist <= max_radius_km:
            in_range.append((dist, s["aqi"]))

    if not in_range:
        return {"aqi": None, "confidence": "none", "stations_used": 0, "nearest_distance_km": None}

    nearest_dist = min(d for d, _ in in_range)

    # A station sitting essentially on the target point: just use it directly,
    # avoids a divide-by-zero in the inverse-square weight.
    for dist, aqi in in_range:
        if dist < 0.01:
            return {"aqi": aqi, "confidence": "high", "stations_used": 1, "nearest_distance_km": dist}

    weights = [1 / (d ** 2) for d, _ in in_range]
    weighted_sum = sum(w * aqi for w, (_, aqi) in zip(weights, in_range))
    total_weight = sum(weights)
    estimate = weighted_sum / total_weight

    # Confidence: how many stations contributed, and how close the nearest one is.
    if len(in_range) >= 3 and nearest_dist <= 1.0:
        confidence = "high"
    elif len(in_range) >= 2 and nearest_dist <= 2.0:
        confidence = "medium"
    else:
        confidence = "low"

    return {
        "aqi": round(estimate, 1),
        "confidence": confidence,
        "stations_used": len(in_range),
        "nearest_distance_km": round(nearest_dist, 3),
    }