const byId = id => document.getElementById(id);
const origin = byId("origin");
const destination = byId("destination");
const preset = byId("preset");
const preview = byId("preview");
const mapsLink = byId("maps-link");
const routeStatus = byId("route-status");
const routeMap = byId("route-map");
const routeWarnings = byId("route-warnings");
const routeDetails = byId("route-details");
const routeSteps = byId("route-steps");
const gpsOrigin = byId("gps-origin");
const gpsToggle = byId("gps-toggle");
const gpsStatus = byId("gps-status");
const gpsQuality = byId("gps-quality");

let config;
let mapsReady;
let map;
let polylines = [];
let routeRevision = 0;
let authFailed = false;
const points = () => [origin.value.trim(), destination.value.trim()];
const routeHint = () => config.browser_key
  ? "Planned directions for the selected endpoints."
  : "Open the route in Google Maps, or configure a browser key for an in-page preview.";

function clearRoute() {
  routeRevision++;
  polylines.forEach(line => line.setMap(null));
  polylines = [];
  routeMap.hidden = true;
  routeWarnings.hidden = true;
  routeWarnings.textContent = "";
  routeDetails.hidden = true;
  routeSteps.replaceChildren();
}

function updateEndpoints() {
  const [from, to] = points();
  const parameters = new URLSearchParams({api: "1", origin: from, destination: to, travelmode: "driving"});
  const href = `https://www.google.com/maps/dir/?${parameters}`;
  mapsLink.hidden = !from || !to || href.length > 2048;
  mapsLink.href = mapsLink.hidden ? "" : href;
  preview.disabled = !config.browser_key || authFailed || !from || !to;
  clearRoute();
  if (href.length > 2048) {
    routeStatus.textContent = "Shorten the origin or destination to open this route in Google Maps.";
  } else {
    routeStatus.textContent = authFailed ? "Google Maps rejected the browser key." : routeHint();
  }
}

function loadMaps() {
  if (mapsReady) return mapsReady;
  mapsReady = new Promise((resolve, reject) => {
    window.gm_authFailure = () => {
      authFailed = true;
      updateEndpoints();
      reject(new Error("Google Maps rejected the browser key"));
    };
    window.loadCompanionMaps = resolve;
    const script = document.createElement("script");
    const parameters = new URLSearchParams({
      key: config.browser_key, loading: "async", callback: "loadCompanionMaps", v: "weekly",
    });
    script.src = `https://maps.googleapis.com/maps/api/js?${parameters}`;
    script.onerror = () => {
      script.remove();
      reject(new Error("Could not load Google Maps"));
    };
    document.head.append(script);
  }).catch(error => {
    mapsReady = undefined;
    throw error;
  });
  return mapsReady;
}

function routePoint(value) {
  const coordinate = value.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  return coordinate ? {lat: Number(coordinate[1]), lng: Number(coordinate[2])} : value;
}

byId("route-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (preview.disabled) return;
  clearRoute();
  const revision = routeRevision;
  const [from, to] = points();
  routeStatus.textContent = "Requesting a driving route…";
  preview.disabled = true;
  try {
    await loadMaps();
    const [{Map}, {Route}] = await Promise.all([
      google.maps.importLibrary("maps"), google.maps.importLibrary("routes"),
    ]);
    if (revision !== routeRevision) return;
    const {routes} = await Route.computeRoutes({
      origin: routePoint(from), destination: routePoint(to), travelMode: "DRIVING",
      fields: ["path", "viewport", "legs", "warnings"],
    });
    if (revision !== routeRevision) return;
    const route = routes?.[0];
    if (!route?.path?.length) {
      routeStatus.textContent = "Google Maps found no driving route for these endpoints.";
      return;
    }
    routeMap.hidden = false;
    map ??= new Map(routeMap, {center: routePoint(config.junction.join(",")), zoom: 17});
    polylines = route.createPolylines();
    polylines.forEach(line => line.setMap(map));
    if (route.viewport) map.fitBounds(route.viewport, 24);
    routeWarnings.textContent = (route.warnings ?? []).join(" ");
    routeWarnings.hidden = !routeWarnings.textContent;
    for (const leg of route.legs ?? []) {
      for (const step of leg.steps ?? []) {
        if (!step.instructions) continue;
        const item = document.createElement("li");
        item.textContent = step.instructions;
        routeSteps.append(item);
      }
    }
    routeDetails.hidden = !routeSteps.childElementCount;
    routeStatus.textContent = "Google Maps driving route";
  } catch {
    if (revision !== routeRevision) return;
    clearRoute();
    preview.disabled = false;
    routeStatus.textContent = "Route preview unavailable. Check the Maps APIs and key, or open Google Maps.";
  } finally {
    if (revision === routeRevision) preview.disabled = false;
  }
});

preset.addEventListener("change", () => {
  if (preset.value !== "custom") {
    origin.value = config.origin.join(", ");
    destination.value = config.destinations[preset.value].join(", ");
  }
  updateEndpoints();
});

for (const input of [origin, destination]) {
  input.addEventListener("input", () => {
    if (!config) return;
    preset.value = "custom";
    updateEndpoints();
  });
}

const gpsMessages = {
  poor_accuracy: "GPS accuracy is too low to distinguish the roads.",
  outside_junction: "Outside the mapped Kudlu Gate junction.",
  collecting: "Collecting recent GPS readings…",
  uncertain: "Road position uncertain.",
};
const STALE_MS = 8_000;
let watchId = null;
let staleTimer;
let fixes = [];
let pending;
let usableOrigin;

function showGps(message, result) {
  gpsStatus.textContent = message;
  gpsQuality.hidden = !result;
  usableOrigin = result && result.status !== "poor_accuracy" ? fixes.at(-1) : undefined;
  gpsOrigin.hidden = !usableOrigin;
  if (result) {
    const confidence = result.confidence == null ? "" : ` · Model confidence ${Math.round(result.confidence * 100)}%`;
    gpsQuality.textContent = `Reported accuracy ±${Math.round(result.accuracy)} m${confidence}`;
  }
}

gpsOrigin.addEventListener("click", () => {
  if (!usableOrigin || Date.now() - usableOrigin.timestamp >= STALE_MS) return;
  origin.value = `${usableOrigin.latitude.toFixed(6)}, ${usableOrigin.longitude.toFixed(6)}`;
  origin.dispatchEvent(new Event("input"));
});

function clearFixes() {
  clearTimeout(staleTimer);
  pending?.abort();
  pending = undefined;
  fixes = [];
}

function stopGps(message = "Location is off.") {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  clearFixes();
  gpsToggle.textContent = "Start GPS";
  showGps(message);
}

async function handleFix({coords, timestamp}) {
  if (watchId === null || Date.now() - timestamp >= STALE_MS || timestamp <= fixes.at(-1)?.timestamp) return;
  const {latitude, longitude, accuracy} = coords;
  fixes = [...fixes, {timestamp, latitude, longitude, accuracy}].slice(-config.max_fixes);
  clearTimeout(staleTimer);
  staleTimer = setTimeout(() => {
    clearFixes();
    showGps("Waiting for a fresh GPS reading…");
  }, STALE_MS - Math.max(0, Date.now() - timestamp));

  pending?.abort();
  const controller = new AbortController();
  pending = controller;
  try {
    const response = await fetch("/api/junction/match", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({fixes}), signal: controller.signal,
    });
    if (!response.ok) throw new Error("GPS matcher failed");
    const result = await response.json();
    if (pending === controller) showGps(result.road ?? gpsMessages[result.status], result);
  } catch {
    if (pending === controller) showGps("GPS matcher unavailable.");
  }
}

gpsToggle.addEventListener("click", () => {
  if (watchId !== null) {
    stopGps();
    return;
  }
  showGps("Waiting for a GPS reading…");
  watchId = navigator.geolocation.watchPosition(handleFix, error => {
    if (watchId === null) return;
    if (error.code === 1) {
      stopGps("Location permission was denied.");
    } else {
      clearFixes();
      showGps("Location unavailable. Waiting for a GPS reading…");
    }
  }, {enableHighAccuracy: true, maximumAge: 0, timeout: 10_000});
  gpsToggle.textContent = "Stop GPS";
});

window.addEventListener("pagehide", () => stopGps());

async function start() {
  try {
    const response = await fetch("/api/junction/companion");
    if (!response.ok) throw new Error("Companion settings unavailable");
    config = await response.json();
    preset.disabled = false;
    preset.dispatchEvent(new Event("change"));
    if (window.isSecureContext && navigator.geolocation) {
      gpsToggle.disabled = false;
    } else {
      showGps("Device location requires HTTPS or localhost in a supported browser.");
    }
  } catch {
    routeStatus.textContent = "Companion settings unavailable. Reload to try again.";
  }
}

start();
