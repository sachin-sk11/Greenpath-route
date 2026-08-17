const path = require("path");
const Database = require("better-sqlite3");

const dbPath = process.env.GREENPATH_DB_PATH
  ? path.resolve(__dirname, process.env.GREENPATH_DB_PATH)
  : path.resolve(__dirname, "../backend/greenpath.db");

const schema = `
CREATE TABLE IF NOT EXISTS aqi_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    station_name TEXT NOT NULL,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    aqi INTEGER,
    dominant_pollutant TEXT,
    fetched_at TEXT NOT NULL,
    station_time TEXT,
    source TEXT NOT NULL DEFAULT 'live'
);
`;

const index = `
CREATE INDEX IF NOT EXISTS idx_aqi_station_time
ON aqi_readings (station_name, fetched_at);
`;

let connection;

function getDb() {
  if (!connection) {
    connection = new Database(dbPath);
    connection.pragma("busy_timeout = 5000");
  }
  return connection;
}

function initDb() {
  const db = getDb();
  db.exec(schema);
  db.exec(index);
}

function insertReading(reading) {
  getDb()
    .prepare(`
      INSERT INTO aqi_readings
        (station_name, lat, lon, aqi, dominant_pollutant, fetched_at, station_time, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      reading.station_name,
      reading.lat,
      reading.lon,
      reading.aqi,
      reading.dominant_pollutant,
      reading.fetched_at,
      reading.station_time,
      reading.source || "live",
    );
}

function latestReadingForStation(stationName) {
  return getDb()
    .prepare(`
      SELECT * FROM aqi_readings
      WHERE station_name = ?
      ORDER BY fetched_at DESC
      LIMIT 1
    `)
    .get(stationName);
}

function latestReadingsForAllStations() {
  return getDb()
    .prepare(`
      SELECT ar.*
      FROM aqi_readings ar
      INNER JOIN (
        SELECT station_name, MAX(fetched_at) AS max_fetched
        FROM aqi_readings
        GROUP BY station_name
      ) latest
      ON ar.station_name = latest.station_name AND ar.fetched_at = latest.max_fetched
    `)
    .all();
}

module.exports = {
  dbPath,
  initDb,
  insertReading,
  latestReadingForStation,
  latestReadingsForAllStations,
};
