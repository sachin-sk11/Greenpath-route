require("dotenv").config();

const cors = require("cors");
const express = require("express");
const { BENGALURU_STATIONS } = require("./aqi");
const { initDb } = require("./db");
const fastestRoute = require("./routes/fastest-route");
const aqiStations = require("./routes/aqi-stations");
const routeAqi = require("./routes/route-aqi");
const greenRoute = require("./routes/green-route");
const geocode = require("./routes/geocode");

initDb();

const app = express();
app.use(cors());
app.use(express.json());

app.get("/fastest-route", fastestRoute);
app.get("/aqi-stations", aqiStations);
app.post("/route-aqi", routeAqi);
app.get("/green-route", greenRoute);
app.get("/geocode", geocode);
app.get("/health", (_req, res) => res.json({ status: "ok", tracked_stations: BENGALURU_STATIONS.length }));

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(error.status || 500).json({ detail: error.message || "Internal Server Error" });
});

const port = Number(process.env.PORT || 8000);
app.listen(port, () => console.log(`GreenPath Express API listening on http://localhost:${port}`));
