const { latestReadingsForAllStations } = require("../db");
const { sampleRoutePoints, computeRouteAqi } = require("../route-aqi");

module.exports = function routeAqi(req, res, next) {
  const payload = req.body || {};
  if (!payload.geometry || payload.geometry.type !== "LineString") {
    const error = new Error("geometry must be a GeoJSON LineString");
    error.status = 400;
    return next(error);
  }

  let samples;
  try {
    samples = sampleRoutePoints(payload.geometry, 400);
  } catch (error) {
    return next(error);
  }
  if (!samples.length) {
    const error = new Error("Route geometry has too few points to sample");
    error.status = 400;
    return next(error);
  }

  const stations = latestReadingsForAllStations();
  if (!stations.length) {
    const error = new Error("No AQI station data available — call /aqi-stations?refresh=true first");
    error.status = 404;
    return next(error);
  }

  return res.json(computeRouteAqi(
    samples,
    stations,
    payload.duration_seconds,
    payload.distance_meters / 1000.0,
  ));
};
