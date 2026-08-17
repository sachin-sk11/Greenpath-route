const axios = require("axios");

const WAQI_BASE_URL = "https://api.waqi.info/feed";

const BENGALURU_STATIONS = [
  { name: "Hombegowda Nagar", uid: 11270, lat: 12.938539, lon: 77.5901 },
  { name: "Jayanagar", uid: 11276, lat: 12.920984, lon: 77.584908 },
  { name: "Hebbal", uid: 11428, lat: 13.029152, lon: 77.585901 },
  { name: "Majestic", uid: 8686, lat: 12.9756843, lon: 77.5660749 },
  { name: "Silk Board Junction", uid: 11293, lat: 12.917348, lon: 77.622813 },
  { name: "Peenya", uid: 3758, lat: 13.0270199, lon: 77.494094 },
  { name: "Mysuru Road", uid: 11312, lat: 12.951913, lon: 77.539784 },
  { name: "Bannerghatta Road", uid: null, lat: 12.8988, lon: 77.597 },
  { name: "Dasarahalli", uid: null, lat: 13.0432, lon: 77.516 },
];

function aqiColor(aqi) {
  if (aqi === null || aqi === undefined) return "gray";
  if (aqi >= 0 && aqi <= 50) return "green";
  if (aqi >= 51 && aqi <= 100) return "yellow";
  if (aqi >= 101 && aqi <= 150) return "orange";
  if (aqi >= 151 && aqi <= 300) return "red";
  if (aqi >= 301 && aqi <= 10000) return "maroon";
  return "gray";
}

function utcIsoNow() {
  return new Date().toISOString().replace("Z", "+00:00");
}

function parseAqi(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return Number.parseInt(value, 10);
  return null;
}

async function fetchStationAqi(station) {
  const token = process.env.WAQI_TOKEN || "";
  if (!token) {
    throw new Error("WAQI_TOKEN is not set. Get a free token at https://aqicn.org/data-platform/token/");
  }
  if (station.uid === null || station.uid === undefined) {
    throw new Error(`No WAQI station mapped for '${station.name}' — no monitor nearby.`);
  }

  const response = await axios.get(`${WAQI_BASE_URL}/@${station.uid}/`, {
    params: { token },
    timeout: 6000,
  });
  const payload = response.data;
  if (payload.status !== "ok") {
    throw new Error(`WAQI returned status=${payload.status} for ${station.name}: ${payload.data}`);
  }

  const data = payload.data;
  return {
    station_name: station.name,
    lat: station.lat,
    lon: station.lon,
    aqi: parseAqi(data.aqi),
    dominant_pollutant: data.dominentpol,
    station_time: data.time && data.time.iso ? data.time.iso : null,
    fetched_at: utcIsoNow(),
    source: "live",
  };
}

async function fetchAllStations() {
  const readings = [];
  const failures = [];
  for (const station of BENGALURU_STATIONS) {
    try {
      readings.push(await fetchStationAqi(station));
    } catch (error) {
      failures.push({ station_name: station.name, error: error.message });
    }
  }
  return { readings, failures };
}

function shapeStation(reading) {
  return {
    name: reading.station_name,
    lat: reading.lat,
    lon: reading.lon,
    aqi: reading.aqi,
    color: aqiColor(reading.aqi),
    dominant_pollutant: reading.dominant_pollutant || null,
    station_time: reading.station_time || null,
    fetched_at: reading.fetched_at || null,
    source: reading.source || "live",
  };
}

module.exports = { BENGALURU_STATIONS, aqiColor, fetchAllStations, shapeStation, utcIsoNow };
