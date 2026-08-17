const axios = require("axios");

const BENGALURU_VIEWBOX = "77.45,13.15,77.75,12.80";
const cache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MIN_REQUEST_INTERVAL_MS = 1000;
let nextRequestAt = 0;

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function localityFrom(address = {}) {
  return address.suburb
    || address.neighbourhood
    || address.city_district
    || address.city
    || address.town
    || address.village
    || "Bengaluru";
}

function shapeSuggestion(result) {
  return {
    name: result.name || result.display_name.split(",")[0],
    locality: localityFrom(result.address),
    display_name: result.display_name,
    lat: Number(result.lat),
    lon: Number(result.lon),
  };
}

async function fetchNominatim(query) {
  const now = Date.now();
  const waitTime = Math.max(0, nextRequestAt - now);
  nextRequestAt = Math.max(nextRequestAt, now) + MIN_REQUEST_INTERVAL_MS;
  if (waitTime) await wait(waitTime);

  const baseUrl = process.env.NOMINATIM_BASE_URL || "https://nominatim.openstreetmap.org";
  const response = await axios.get(`${baseUrl}/search`, {
    params: {
      q: query,
      format: "jsonv2",
      addressdetails: 1,
      limit: 5,
      countrycodes: "in",
      viewbox: BENGALURU_VIEWBOX,
      bounded: 1,
    },
    headers: {
      "User-Agent": process.env.NOMINATIM_USER_AGENT || "GreenPath-Bengaluru/1.0 (local development)",
      Accept: "application/json",
    },
    timeout: 8000,
  });

  return response.data.map(shapeSuggestion);
}

module.exports = async function geocode(req, res, next) {
  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (!query) {
    const error = new Error("'q' is required");
    error.status = 400;
    return next(error);
  }

  const cacheKey = query.toLowerCase();
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return res.json({ suggestions: cached.suggestions });
  }

  try {
    const suggestions = await fetchNominatim(query);
    cache.set(cacheKey, { suggestions, expiresAt: Date.now() + CACHE_TTL_MS });
    return res.json({ suggestions });
  } catch (error) {
    const proxyError = new Error("Nominatim search failed; please click the map instead");
    proxyError.status = 503;
    return next(proxyError);
  }
};
