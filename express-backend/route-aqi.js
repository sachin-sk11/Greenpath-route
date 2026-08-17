const EARTH_RADIUS_KM = 6371.0;
const DEFAULT_MAX_RADIUS_KM = 3.0;

function haversineKm(lat1, lon1, lat2, lon2) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const phi1 = radians(lat1);
  const phi2 = radians(lat2);
  const dphi = radians(lat2 - lat1);
  const dlambda = radians(lon2 - lon1);
  const a = Math.sin(dphi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dlambda / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  const scaled = value * factor;
  const floor = Math.floor(scaled);
  const fraction = scaled - floor;
  // Python's round uses ties-to-even, so retain that behavior here.
  const rounded = fraction > 0.5 ? floor + 1 : fraction < 0.5 ? floor : (floor % 2 === 0 ? floor : floor + 1);
  return rounded / factor;
}

function idwEstimate(targetLat, targetLon, stations, maxRadiusKm = DEFAULT_MAX_RADIUS_KM) {
  const inRange = [];
  for (const station of stations) {
    if (station.aqi === null || station.aqi === undefined) continue;
    const distance = haversineKm(targetLat, targetLon, station.lat, station.lon);
    if (distance <= maxRadiusKm) inRange.push([distance, station.aqi]);
  }

  if (!inRange.length) {
    return { aqi: null, confidence: "none", stations_used: 0, nearest_distance_km: null };
  }

  const nearestDistance = Math.min(...inRange.map(([distance]) => distance));
  for (const [distance, aqi] of inRange) {
    if (distance < 0.01) {
      return { aqi, confidence: "high", stations_used: 1, nearest_distance_km: distance };
    }
  }

  const weights = inRange.map(([distance]) => 1 / distance ** 2);
  const weightedSum = weights.reduce((sum, weight, index) => sum + weight * inRange[index][1], 0);
  const estimate = weightedSum / weights.reduce((sum, weight) => sum + weight, 0);

  let confidence = "low";
  if (inRange.length >= 3 && nearestDistance <= 1.0) confidence = "high";
  else if (inRange.length >= 2 && nearestDistance <= 2.0) confidence = "medium";

  return {
    aqi: roundTo(estimate, 1),
    confidence,
    stations_used: inRange.length,
    nearest_distance_km: roundTo(nearestDistance, 3),
  };
}

function sampleRoutePoints(geometry, spacingM = 400) {
  const coordinates = geometry.coordinates || [];
  if (coordinates.length < 2) return [];

  const spacingKm = spacingM / 1000;
  const samples = [{ lat: coordinates[0][1], lon: coordinates[0][0], distance_from_start_km: 0.0 }];
  let cumulativeKm = 0.0;
  let nextSampleAtKm = spacingKm;

  for (let index = 0; index < coordinates.length - 1; index += 1) {
    const [lon1, lat1] = coordinates[index];
    const [lon2, lat2] = coordinates[index + 1];
    const segmentLengthKm = haversineKm(lat1, lon1, lat2, lon2);
    if (segmentLengthKm === 0) continue;

    while (cumulativeKm + segmentLengthKm >= nextSampleAtKm) {
      const remainingKm = nextSampleAtKm - cumulativeKm;
      const fraction = remainingKm / segmentLengthKm;
      samples.push({
        lat: lat1 + fraction * (lat2 - lat1),
        lon: lon1 + fraction * (lon2 - lon1),
        distance_from_start_km: nextSampleAtKm,
      });
      nextSampleAtKm += spacingKm;
    }
    cumulativeKm += segmentLengthKm;
  }

  const [lastLon, lastLat] = coordinates[coordinates.length - 1];
  if (samples[samples.length - 1].lat !== lastLat || samples[samples.length - 1].lon !== lastLon) {
    samples.push({ lat: lastLat, lon: lastLon, distance_from_start_km: cumulativeKm });
  }
  return samples;
}

function computeRouteAqi(samples, stations, totalDurationS, totalDistanceKm, maxRadiusKm = DEFAULT_MAX_RADIUS_KM) {
  if (!samples.length || totalDistanceKm <= 0) {
    return { avg_aqi: null, peak_aqi: null, peak_location: null, breakdown: [] };
  }

  const secondsPerKm = totalDurationS / totalDistanceKm;
  const breakdown = samples.map((point, index) => {
    const estimate = idwEstimate(point.lat, point.lon, stations, maxRadiusKm);
    const previousKm = index > 0 ? samples[index - 1].distance_from_start_km : 0.0;
    const timeWeightS = (point.distance_from_start_km - previousKm) * secondsPerKm;
    return {
      ...point,
      aqi: estimate.aqi,
      confidence: estimate.confidence,
      stations_used: estimate.stations_used,
      time_weight_s: roundTo(timeWeightS, 1),
    };
  });

  const weightedPoints = breakdown.filter((point) => point.aqi !== null && point.aqi !== undefined);
  if (!weightedPoints.length) {
    return { avg_aqi: null, peak_aqi: null, peak_location: null, breakdown };
  }

  const totalWeight = weightedPoints.reduce((sum, point) => sum + point.time_weight_s, 0);
  const average = totalWeight > 0
    ? weightedPoints.reduce((sum, point) => sum + point.aqi * point.time_weight_s, 0) / totalWeight
    : weightedPoints.reduce((sum, point) => sum + point.aqi, 0) / weightedPoints.length;
  const peakPoint = weightedPoints.reduce((peak, point) => (point.aqi > peak.aqi ? point : peak));

  return {
    avg_aqi: roundTo(average, 1),
    peak_aqi: peakPoint.aqi,
    peak_location: {
      lat: peakPoint.lat,
      lon: peakPoint.lon,
      distance_from_start_km: roundTo(peakPoint.distance_from_start_km, 2),
    },
    breakdown,
  };
}

module.exports = { haversineKm, idwEstimate, sampleRoutePoints, computeRouteAqi };
