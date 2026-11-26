"use strict";

const byId = id => document.getElementById(id);
const choices = [...document.querySelectorAll(".scenario")];
const svgNS = "http://www.w3.org/2000/svg";
const color = { route: "#4a91a5", match: "#63e6ba", gps: "#ffbb73", truth: "#f3f8f9", border: "#66828e" };
const statuses = {
  "Keep current route": ["Keep current route", "The car can continue on the ORR."],
  "Checking which road you're on": ["Checking the road", "The current route stays visible."],
  "Checking whether you left the route": ["Checking the exit", "Waiting for more fixes before rerouting."],
  "Route updated": ["Route updated", "The new route starts on the frontage road."],
};

let replay;
let selected = 0;
let cursor = 0;
let timer;

function svg(parent, tag, attributes, label) {
  const element = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (label) element.textContent = label;
  parent.append(element);
  return element;
}

function project([lon, lat]) {
  const [forkLon, forkLat] = replay.roads["Exit connector"][0];
  const east = (lon - forkLon) * 108380;
  const north = (lat - forkLat) * 111195;
  const angle = 26 * Math.PI / 180;
  const west = -Math.cos(angle) * east - Math.sin(angle) * north;
  const south = Math.sin(angle) * east - Math.cos(angle) * north;
  return [398 + 1.75 * west, 116 + 2.4 * south];
}

function path(points) {
  return points.map(point => project(point).map(value => value.toFixed(2)).join(",")).join(" ");
}

function line(parent, points, stroke, width) {
  svg(parent, "polyline", { points, stroke, "stroke-width": width, fill: "none",
    "stroke-linejoin": "round", "stroke-linecap": "round" });
}

function circle(parent, point, radius, fill, stroke, width) {
  const [cx, cy] = project(point);
  svg(parent, "circle", { cx, cy, r: radius, fill, stroke, "stroke-width": width });
}

function initMap() {
  const map = byId("map");
  const defs = svg(map, "defs", {});
  const pattern = svg(defs, "pattern", { id: "grid", width: 32, height: 32, patternUnits: "userSpaceOnUse" });
  svg(pattern, "circle", { cx: 1, cy: 1, r: .8, fill: "#2d4551" });
  svg(map, "rect", { width: 850, height: 302, fill: "url(#grid)" });
  for (const [name, points] of Object.entries(replay.roads)) {
    const main = name === "Main road";
    line(map, path(points), "#0c171d", main ? 20 : 14);
    line(map, path(points), main ? "#607785" : "#465e6b", main ? 12 : 8);
  }
  svg(map, "polyline", { id: "route-line", fill: "none", "stroke-width": 4, "stroke-linejoin": "round" });
  const fork = replay.roads["Exit connector"][0];
  const merge = replay.roads.Merge.at(-1);
  for (const [point, label] of [[fork, "EXIT"], [merge, "REJOIN"]]) {
    const [x, y] = project(point);
    line(map, `${x},${y - 11} ${x},65`, color.border, 1);
    svg(map, "text", { x, y: 55, "text-anchor": "middle", "font-size": 15 }, label);
  }
  svg(map, "text", { x: 822, y: 92, "text-anchor": "end", "font-size": 17 }, "Main carriageway");
  line(map, "747,149 747,179", color.border, 1);
  svg(map, "text", { x: 822, y: 199, "text-anchor": "end", "font-size": 17 }, "Service / frontage road");
  svg(map, "g", { id: "positions" });
}

function drawPositions(sample) {
  const run = replay.runs[selected];
  const updated = run.reroute && sample.t >= run.reroute.t;
  const route = byId("route-line");
  route.setAttribute("points", path(updated ? run.reroute.shape : replay.roads["Main road"]));
  route.setAttribute("stroke", updated ? color.match : color.route);

  const positions = byId("positions");
  positions.replaceChildren();
  circle(positions, sample.true, 10, "none", color.truth, 2.5);
  if (sample.confirmed) circle(positions, sample.match, 5.5, color.match, "none", 0);
  circle(positions, sample.raw, 14, "none", color.gps, 2);
  if (sample.drift) {
    const [x, y] = project(sample.raw);
    line(positions, `${x},${y + 16} ${x},${y + 41}`, color.gps, 1);
    svg(positions, "text", { x, y: y + 60, "text-anchor": "middle", "font-size": 16,
      style: `fill:${color.gps}` }, "GPS drift");
  }
}

function render() {
  const run = replay.runs[selected];
  const sample = run.samples[cursor];
  const last = run.samples.length - 1;
  const [title, detail] = statuses[sample.state];
  byId("actual").textContent = sample.truth_name;
  byId("nearest").textContent = sample.nearest;
  byId("nearest").dataset.state = sample.nearest === sample.truth_name ? "" : "drift";
  byId("matched").textContent = sample.confirmed ? sample.match_name : "Road uncertain";
  byId("matched").dataset.state = sample.confirmed ? "confirmed" : "";
  byId("status").textContent = title;
  byId("detail").textContent = detail;
  byId("time").textContent = `${sample.t} / ${run.samples[last].t} s`;
  byId("scrub").value = cursor;
  byId("step").disabled = cursor >= last;
  drawPositions(sample);
}

function pause() {
  clearInterval(timer);
  timer = undefined;
  byId("play").textContent = "Play";
}

function seek(index) {
  const last = replay.runs[selected].samples.length - 1;
  cursor = Math.min(last, Math.max(0, index));
  render();
  if (cursor === last) pause();
}

function choose(index) {
  pause();
  selected = index;
  const run = replay.runs[selected];
  for (const button of choices) button.setAttribute("aria-pressed", Number(button.dataset.run) === index);
  byId("scrub").max = run.samples.length - 1;
  const drift = run.samples.filter(sample => sample.drift);
  if (run.reroute) {
    const delay = run.reroute.t - replay.fork / replay.source.speed_metres_per_second;
    byId("case-title").textContent = "The car takes the exit";
    byId("case-detail").textContent =
      `The matcher requests a reroute ${delay.toFixed(1)} simulated seconds after the fork. Valhalla starts the new route on the confirmed frontage road.`;
  } else {
    const nearestWrong = drift.filter(sample => sample.nearest !== sample.truth_name).length;
    byId("case-title").textContent = "GPS drifts while the car stays on the ORR";
    byId("case-detail").textContent =
      `The nearest-road baseline picks the frontage road on ${nearestWrong} of ${drift.length} drift readings. The app keeps its route.`;
  }
  seek(0);
}

async function load() {
  try {
    const embedded = byId("replay-data");
    if (embedded) {
      replay = JSON.parse(embedded.textContent);
    } else {
      const response = await fetch("/bellandur-replay.json");
      if (!response.ok) throw new Error("Replay request failed");
      replay = await response.json();
    }
    initMap();
    choose(0);
    byId("replay").hidden = false;
    byId("load-status").hidden = true;
    for (const button of choices) button.disabled = false;
  } catch {
    byId("load-status").textContent = "Could not load the Bellandur replay.";
  }
}

for (const button of choices) button.addEventListener("click", () => choose(Number(button.dataset.run)));
byId("play").addEventListener("click", () => {
  if (timer !== undefined) return pause();
  if (cursor >= replay.runs[selected].samples.length - 1) seek(0);
  byId("play").textContent = "Pause";
  timer = setInterval(() => seek(cursor + 1), 550);
});
byId("step").addEventListener("click", () => { pause(); seek(cursor + 1); });
byId("restart").addEventListener("click", () => { pause(); seek(0); });
byId("scrub").addEventListener("input", event => { pause(); seek(Number(event.target.value)); });
load();
