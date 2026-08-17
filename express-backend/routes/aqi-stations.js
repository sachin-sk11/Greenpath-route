const { fetchAllStations, shapeStation, utcIsoNow } = require("../aqi");
const { insertReading, latestReadingForStation, latestReadingsForAllStations } = require("../db");

function parseRefresh(value) {
  if (value === undefined) return true;
  const normalized = String(value).toLowerCase();
  if (["true", "1", "on", "yes"].includes(normalized)) return true;
  if (["false", "0", "off", "no"].includes(normalized)) return false;
  const error = new Error("refresh must be a valid boolean");
  error.status = 422;
  throw error;
}

module.exports = async function aqiStations(req, res, next) {
  let refresh;
  try {
    refresh = parseRefresh(req.query.refresh);
  } catch (error) {
    return next(error);
  }

  if (!refresh) {
    const rows = latestReadingsForAllStations();
    if (!rows.length) {
      const error = new Error("No stored AQI readings yet — call with refresh=true first.");
      error.status = 404;
      return next(error);
    }
    return res.json({ stations: rows.map(shapeStation), fetched_live: false });
  }

  const { readings, failures } = await fetchAllStations();
  for (const reading of readings) insertReading(reading);

  const stations = readings.map(shapeStation);
  for (const failure of failures) {
    const last = latestReadingForStation(failure.station_name);
    if (last) {
      last.source = "stale_cache";
      stations.push(shapeStation(last));
    }
  }

  return res.json({
    stations,
    fetched_live: true,
    fetched_at: utcIsoNow(),
    failures,
  });
};
