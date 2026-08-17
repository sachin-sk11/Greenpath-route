const API_BASE = "http://localhost:8000";
const BENGALURU_CENTER = [12.9716, 77.5946];

const map = L.map("map").setView(BENGALURU_CENTER, 12);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: "&copy; OpenStreetMap contributors",
  maxZoom: 19,
}).addTo(map);

const statusEl = document.getElementById("status");
const sourceSearchInput = document.getElementById("source-search");
const destinationSearchInput = document.getElementById("destination-search");
const sourceSuggestionsEl = document.getElementById("source-suggestions");
const destinationSuggestionsEl = document.getElementById("destination-suggestions");
const findRouteButton = document.getElementById("find-route-button");
const routeComparisonEl = document.getElementById("route-comparison");
const fastestDistanceEl = document.getElementById("fastest-distance");
const fastestTimeEl = document.getElementById("fastest-time");
const fastestAqiEl = document.getElementById("fastest-aqi");
const greenDistanceEl = document.getElementById("green-distance");
const greenTimeEl = document.getElementById("green-time");
const greenAqiEl = document.getElementById("green-aqi");

function setStatus(msg, isError = false) {
  statusEl.textContent = msg;
  statusEl.style.color = isError ? "#b00020" : "#555";
}

// ---------------------------------------------------------------------------
// Source/destination selection — map clicks and place search share this state.
// ---------------------------------------------------------------------------
let srcMarker = null;
let dstMarker = null;
let routeLine = null;
let greenRouteLine = null;
const routeComparison = { fastest: null, green: null };

function pointLabel(lat, lng) {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

function clearRouteLayers() {
  if (routeLine) {
    map.removeLayer(routeLine);
    routeLine = null;
  }
  if (greenRouteLine) {
    map.removeLayer(greenRouteLine);
    greenRouteLine = null;
  }
  routeComparison.fastest = null;
  routeComparison.green = null;
  routeComparisonEl.hidden = true;
}

function formatDistance(distanceMeters) {
  return `${(distanceMeters / 1000).toFixed(2)} km`;
}

function formatDuration(durationSeconds) {
  return `${(durationSeconds / 60).toFixed(1)} min`;
}

function formatAqi(aqi) {
  return aqi === null || aqi === undefined ? "N/A" : Number(aqi).toFixed(1);
}

function renderRouteComparison() {
  if (!routeComparison.fastest || !routeComparison.green) return;

  fastestDistanceEl.textContent = formatDistance(routeComparison.fastest.distanceMeters);
  fastestTimeEl.textContent = formatDuration(routeComparison.fastest.durationSeconds);
  fastestAqiEl.textContent = formatAqi(routeComparison.fastest.avgAqi);
  greenDistanceEl.textContent = formatDistance(routeComparison.green.distanceMeters);
  greenTimeEl.textContent = formatDuration(routeComparison.green.durationSeconds);
  greenAqiEl.textContent = formatAqi(routeComparison.green.avgAqi);
  routeComparisonEl.hidden = false;
}

function updateFindRouteButton() {
  findRouteButton.disabled = !srcMarker || !dstMarker;
}

function setSourcePoint(lat, lng, label, panToPoint = false) {
  if (srcMarker) map.removeLayer(srcMarker);
  srcMarker = L.marker([lat, lng], { title: "Source" }).addTo(map).bindPopup("Source").openPopup();
  sourceSearchInput.value = label || pointLabel(lat, lng);
  if (panToPoint) map.setView([lat, lng], Math.max(map.getZoom(), 14));
  updateFindRouteButton();
}

function setDestinationPoint(lat, lng, label, panToPoint = false) {
  if (dstMarker) map.removeLayer(dstMarker);
  dstMarker = L.marker([lat, lng], { title: "Destination" }).addTo(map).bindPopup("Destination").openPopup();
  destinationSearchInput.value = label || pointLabel(lat, lng);
  if (panToPoint) map.setView([lat, lng], Math.max(map.getZoom(), 14));
  updateFindRouteButton();
}

async function routeWhenReady() {
  if (!srcMarker || !dstMarker) return;
  setStatus("Fetching fastest route...");
  await fetchAndDrawRoute();
  await fetchAndDrawGreenRoute(0.5);
}

map.on("click", async (e) => {
  const { lat, lng } = e.latlng;

  if (!srcMarker) {
    setSourcePoint(lat, lng);
    setStatus("Source set. Click again to set destination.");
    return;
  }
  if (!dstMarker) {
    setDestinationPoint(lat, lng);
    await routeWhenReady();
    return;
  }

  // Both already set: retain the existing click-to-reset behavior.
  [srcMarker, dstMarker].forEach((marker) => map.removeLayer(marker));
  srcMarker = null;
  dstMarker = null;
  clearRouteLayers();
  setSourcePoint(lat, lng);
  destinationSearchInput.value = "";
  updateFindRouteButton();
  setStatus("Source reset. Click again to set destination.");
});

findRouteButton.addEventListener("click", async () => {
  if (!srcMarker || !dstMarker) {
    setStatus("Choose both a source and destination first.", true);
    return;
  }
  clearRouteLayers();
  await routeWhenReady();
});

// ---------------------------------------------------------------------------
// Place search — debounced Bengaluru-only Nominatim suggestions via Express.
// ---------------------------------------------------------------------------
function closeSuggestions(container) {
  container.classList.remove("is-open");
  container.replaceChildren();
}

function showSuggestionMessage(container, message) {
  container.replaceChildren();
  const item = document.createElement("div");
  item.className = "suggestions-message";
  item.textContent = message;
  container.appendChild(item);
  container.classList.add("is-open");
}

function renderSuggestions(container, suggestions, onSelect) {
  if (!suggestions.length) {
    showSuggestionMessage(container, "No results found");
    return;
  }

  container.replaceChildren();
  suggestions.forEach((suggestion) => {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "suggestion";
    option.setAttribute("role", "option");

    const name = document.createElement("span");
    name.className = "suggestion-name";
    name.textContent = suggestion.name;
    const locality = document.createElement("span");
    locality.className = "suggestion-locality";
    locality.textContent = suggestion.locality;
    option.append(name, locality);

    option.addEventListener("mousedown", (event) => {
      event.preventDefault();
      onSelect(suggestion);
    });
    container.appendChild(option);
  });
  container.classList.add("is-open");
}

function setupPlaceSearch(input, container, type) {
  let debounceTimer;
  let requestId = 0;

  input.addEventListener("input", () => {
    window.clearTimeout(debounceTimer);
    const query = input.value.trim();
    requestId += 1;
    const currentRequestId = requestId;

    if (query.length < 2) {
      closeSuggestions(container);
      return;
    }

    debounceTimer = window.setTimeout(async () => {
      try {
        const response = await fetch(`${API_BASE}/geocode?q=${encodeURIComponent(query)}`);
        if (!response.ok) throw new Error("Geocoding request failed");
        const data = await response.json();
        if (currentRequestId !== requestId) return;

        renderSuggestions(container, data.suggestions || [], async (suggestion) => {
          // Keep the search field concise; locality remains visible in the dropdown.
          const label = suggestion.name;
          closeSuggestions(container);
          clearRouteLayers();

          if (type === "source") {
            setSourcePoint(suggestion.lat, suggestion.lon, label, true);
            setStatus(dstMarker ? "Source updated. Press Find routes." : "Source set. Choose a destination.");
          } else {
            setDestinationPoint(suggestion.lat, suggestion.lon, label, true);
            setStatus(srcMarker ? "Destination updated. Press Find routes." : "Destination set. Choose a source.");
          }
        });
      } catch (_) {
        if (currentRequestId === requestId) {
          showSuggestionMessage(container, "Search unavailable, click the map instead");
        }
      }
    }, 500);
  });

  input.addEventListener("blur", () => {
    window.setTimeout(() => closeSuggestions(container), 150);
  });
}

setupPlaceSearch(sourceSearchInput, sourceSuggestionsEl, "source");
setupPlaceSearch(destinationSearchInput, destinationSuggestionsEl, "destination");

async function fetchRouteAqi(route) {
  try {
    const response = await fetch(`${API_BASE}/route-aqi`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        geometry: route.geometry,
        duration_seconds: route.duration_seconds,
        distance_meters: route.distance_meters,
      }),
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data.avg_aqi;
  } catch (_) {
    return null;
  }
}

async function fetchAndDrawRoute() {
  const src = `${srcMarker.getLatLng().lat},${srcMarker.getLatLng().lng}`;
  const dst = `${dstMarker.getLatLng().lat},${dstMarker.getLatLng().lng}`;

  try {
    const res = await fetch(`${API_BASE}/fastest-route?src=${src}&dst=${dst}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }
    const data = await res.json();

    if (routeLine) map.removeLayer(routeLine);
    routeLine = L.geoJSON(data.geometry, { style: { color: "#1a73e8", weight: 5 } }).addTo(map);
    map.fitBounds(routeLine.getBounds(), { padding: [30, 30] });

    const etaMin = (data.duration_seconds / 60).toFixed(1);
    const distKm = (data.distance_meters / 1000).toFixed(2);
    window._lastFastestStatus = `Fastest: ${etaMin} min, ${distKm} km`;
    routeComparison.fastest = {
      durationSeconds: data.duration_seconds,
      distanceMeters: data.distance_meters,
      avgAqi: await fetchRouteAqi(data),
    };
    renderRouteComparison();
    setStatus(window._lastFastestStatus);
  } catch (err) {
    setStatus(`Route error: ${err.message}. Is the backend + OSRM running?`, true);
  }
}

// ---------------------------------------------------------------------------
// Green route (custom weighted Dijkstra), drawn alongside the fastest route.
// ---------------------------------------------------------------------------
async function fetchAndDrawGreenRoute(alpha = 0.5) {
  const src = `${srcMarker.getLatLng().lat},${srcMarker.getLatLng().lng}`;
  const dst = `${dstMarker.getLatLng().lat},${dstMarker.getLatLng().lng}`;

  try {
    setStatus("Computing green route (this can take a while on first request)...");
    const res = await fetch(`${API_BASE}/green-route?src=${src}&dst=${dst}&alpha=${alpha}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }
    const data = await res.json();

    if (greenRouteLine) map.removeLayer(greenRouteLine);
    greenRouteLine = L.layerGroup();

    data.segments.forEach((seg) => {
      const line = L.geoJSON(seg.geometry, {
        style: { color: seg.color, weight: 5 },
      });
      line.bindPopup(`AQI: ${seg.aqi_exposure.toFixed(1)} (${seg.aqi_confidence})`);
      line.addTo(greenRouteLine);
    });

    greenRouteLine.addTo(map);

    const etaMin = (data.duration_seconds / 60).toFixed(1);
    const greenDistKm = (data.distance_meters / 1000).toFixed(2);
    routeComparison.green = {
      durationSeconds: data.duration_seconds,
      distanceMeters: data.distance_meters,
      // Use the same route-level estimator as the fastest route so the
      // comparison panel is measuring both routes on an equal basis.
      avgAqi: await fetchRouteAqi(data),
    };
    renderRouteComparison();
    setStatus("Routes ready. Compare distance, time, and AQI in the map panel.");
  } catch (err) {
    setStatus(`Green route error: ${err.message}`, true);
  }
}

// ---------------------------------------------------------------------------
// Live AQI station markers.
// ---------------------------------------------------------------------------
let aqiLayer = L.layerGroup().addTo(map);

async function loadAqiStations(refresh = true) {
  try {
    const res = await fetch(`${API_BASE}/aqi-stations?refresh=${refresh}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }
    const data = await res.json();
    drawAqiMarkers(data.stations);

    if (data.failures && data.failures.length) {
      console.warn("AQI fetch failures:", data.failures);
    }
    const ok = data.stations.filter((station) => station.aqi !== null).length;
    setStatus(`AQI loaded: ${ok}/${data.stations.length} stations reporting.`);
  } catch (err) {
    setStatus(`AQI load error: ${err.message}`, true);
  }
}

function drawAqiMarkers(stations) {
  aqiLayer.clearLayers();
  stations.forEach((station) => {
    const marker = L.circleMarker([station.lat, station.lon], {
      radius: 9,
      color: "#333",
      weight: 1,
      fillColor: station.color,
      fillOpacity: 0.85,
    });

    const aqiText = station.aqi !== null && station.aqi !== undefined ? station.aqi : "no data";
    const updated = station.station_time || station.fetched_at || "unknown";
    const sourceTag = station.source !== "live" ? ` (${station.source})` : "";

    marker.bindPopup(
      `<strong>${station.name}</strong><br/>AQI: ${aqiText}${sourceTag}<br/>Pollutant: ${station.dominant_pollutant || "n/a"}<br/>Updated: ${updated}`,
    );
    marker.addTo(aqiLayer);
  });
}

loadAqiStations(true);
setInterval(() => loadAqiStations(true), 15 * 60 * 1000);
