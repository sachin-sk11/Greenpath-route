const axios = require("axios");

function parseLatLon(value, fieldName) {
  try {
    const parts = value.split(",");
    if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) throw new Error("invalid coordinate count");
    const lat = Number(parts[0]);
    const lon = Number(parts[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error("not a number");
    return [lat, lon];
  } catch (_) {
    const shownValue = value === undefined ? "undefined" : value;
    const error = new Error(`'${fieldName}' must be 'lat,lon', got '${shownValue}'`);
    error.status = 400;
    throw error;
  }
}

module.exports = async function fastestRoute(req, res, next) {
  let srcLat;
  let srcLon;
  let dstLat;
  let dstLon;
  try {
    [srcLat, srcLon] = parseLatLon(req.query.src, "src");
    [dstLat, dstLon] = parseLatLon(req.query.dst, "dst");
  } catch (error) {
    return next(error);
  }

  const osrmBaseUrl = process.env.OSRM_BASE_URL || "http://localhost:5000";
  try {
    const response = await axios.get(
      `${osrmBaseUrl}/route/v1/driving/${srcLon},${srcLat};${dstLon},${dstLat}`,
      { params: { overview: "full", geometries: "geojson" }, timeout: 10000 },
    );
    const data = response.data;
    if (data.code !== "Ok" || !data.routes || !data.routes.length) {
      const error = new Error(`OSRM could not find a route: ${data.message || data.code}`);
      error.status = 502;
      throw error;
    }
    const route = data.routes[0];
    return res.json({
      duration_seconds: route.duration,
      distance_meters: route.distance,
      geometry: route.geometry,
    });
  } catch (error) {
    if (error.status) return next(error);
    const proxyError = new Error(`OSRM request failed: ${error.message}`);
    proxyError.status = 502;
    return next(proxyError);
  }
};
