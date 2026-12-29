import { GOOGLE_MAPS_KEY } from "./config.js?v=2";
import { DATASETS, COVERAGE_DATASET } from "./datasets.js?v=2";
import { Raster, areaKm2, cleanRing, crossesItself } from "./engine.js?v=2";

const MAX_POINTS = 500;
const SMALL_LIVESTOCK_KM2 = 75;  // about one livestock cell
const SMALL_PEOPLE_KM2 = 0.1;    // about a dozen population cells
const SHAPE = { strokeColor: "#f0b73c", strokeWeight: 3 };

const $ = (id) => document.getElementById(id);
const fmt = (n, digits = 0) => n.toLocaleString("en-US", { maximumFractionDigits: digits });
const small = (n) => fmt(n, n < 10 ? 1 : 0);

let map, line, polygon, job;
let points = [];
let drawing = false;

function status(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", isError);
}

/* ---------- Data ---------- */

const rasters = {};
function raster(dataset) {
  rasters[dataset.id] ??= Raster.open(GeoTIFF, dataset).catch((e) => {
    delete rasters[dataset.id]; // allow another try
    throw e;
  });
  return rasters[dataset.id];
}

/* ---------- Drawing ---------- */

function showTools() {
  $("draw").hidden = drawing;
  $("draw").textContent = polygon ? "Draw a new area" : "Draw an area";
  $("finish").hidden = $("undo").hidden = !drawing;
  $("finish").disabled = cleanRing(points).length < 3;
  $("undo").disabled = points.length === 0;
  $("clear").hidden = !drawing && !polygon;
}

function clearAll() {
  job?.abort();
  line?.setMap(null);
  polygon?.setMap(null);
  line = polygon = null;
  points = [];
  drawing = false;
  map.setOptions({ draggableCursor: null, disableDoubleClickZoom: false });
  $("results").hidden = true;
  $("intro").hidden = false;
  status("");
  showTools();
}

function startDrawing() {
  clearAll();
  drawing = true;
  map.setOptions({ draggableCursor: "crosshair", disableDoubleClickZoom: true });
  line = new google.maps.Polyline({ map, path: [], editable: true, ...SHAPE });
  // Handles can be dragged while drawing, so read the points back from the line.
  const sync = () => { points = line.getPath().getArray().map((p) => [p.lng(), p.lat()]); showTools(); };
  for (const e of ["insert_at", "set_at", "remove_at"]) line.getPath().addListener(e, sync);
  line.addListener("click", (e) => {
    if (e.vertex === 0) finishDrawing();
    else if (e.vertex == null) addPoint(e.latLng);
  });
  line.addListener("dblclick", finishDrawing);
  status("Click the map to place the corners.");
  showTools();
}

function addPoint(latLng) {
  if (!drawing) return;
  if (points.length >= MAX_POINTS) return status(`An area can have up to ${MAX_POINTS} corners. Finish this one.`, true);
  line.getPath().push(latLng);
  status(points.length < 3
    ? "Keep adding corners. You need at least three."
    : "Add more corners, or finish by clicking the first one.");
}

function finishDrawing() {
  if (!drawing) return;
  const ring = cleanRing(points);
  if (ring.length < 3) return status("Add at least three corners first.", true);
  if (crossesItself(ring)) return status("The sides cross each other. Drag a corner or undo a point, then finish.", true);
  drawing = false;
  line.setMap(null);
  line = null;
  map.setOptions({ draggableCursor: null, disableDoubleClickZoom: false });
  polygon = new google.maps.Polygon({
    map, editable: true, fillColor: "#f0b73c", fillOpacity: 0.2, ...SHAPE,
    paths: ring.map(([lng, lat]) => ({ lng, lat })),
  });
  let timer;
  const changed = () => { clearTimeout(timer); timer = setTimeout(calculate, 250); };
  for (const e of ["insert_at", "set_at", "remove_at"]) polygon.getPath().addListener(e, changed);
  polygon.addListener("contextmenu", (e) => {
    if (e.vertex != null && polygon.getPath().getLength() > 3) polygon.getPath().removeAt(e.vertex);
  });
  $("intro").hidden = true;
  showTools();
  calculate();
}

/* ---------- Results ---------- */

async function calculate() {
  if (!polygon) return;
  job?.abort();
  const mine = (job = new AbortController());
  const { signal } = mine;
  const ring = cleanRing(polygon.getPath().getArray().map((p) => [p.lng(), p.lat()]));
  $("results").classList.add("stale");

  if (ring.length < 3 || crossesItself(ring)) {
    return status("The sides cross each other. Drag a corner to fix the shape.", true);
  }
  status("Calculating…");
  try {
    const main = DATASETS.find((d) => d.id === COVERAGE_DATASET);
    const base = await (await raster(main)).sum(ring, {
      signal,
      onProgress: (p) => { if (!signal.aborted) status(`Calculating… ${Math.round(p * 100)}%`); },
    });
    const totals = { [main.id]: base.total };
    if (base.covered > 0) {
      await Promise.all(DATASETS.filter((d) => d !== main).map(async (d) => {
        totals[d.id] = (await (await raster(d)).sum(ring, { signal })).total;
      }));
    }
    if (signal.aborted) return;
    showResults(totals, areaKm2(ring), base.covered);
  } catch (e) {
    if (signal.aborted) return;
    console.error(e);
    status("The data didn't load. Check your connection, then move a corner to try again.", true);
  }
}

function row(dataset, total, km2) {
  const tr = document.createElement("tr");
  const th = document.createElement("th");
  th.scope = "row";
  th.textContent = dataset.label;
  tr.append(th);
  const unit = dataset.unit ? ` ${dataset.unit}` : "";
  for (const text of [fmt(total, dataset.decimals) + unit, small(total / km2)]) {
    const td = document.createElement("td");
    td.textContent = text;
    tr.append(td);
  }
  return tr;
}

function showResults(totals, km2, covered) {
  const inside = km2 * covered;
  const notes = [];
  if (covered === 0) {
    notes.push("This area is outside our coverage. GeoTally covers Pakistan only for now. Move the shape or draw a new one inside Pakistan.");
  } else {
    if (covered < 0.995) {
      const pct = covered < 0.01 ? "Less than 1" : fmt(covered * 100);
      notes.push(`${pct}% of your area is inside our coverage of Pakistan. The figures are for that part only.`);
    }
    if (inside < SMALL_PEOPLE_KM2) notes.push("This is a very small area, so the number of people is a rough estimate.");
    if (inside < SMALL_LIVESTOCK_KM2) notes.push("Livestock data comes in cells of about 10 km. For an area this small, treat the livestock numbers as rough.");
  }
  $("notes").replaceChildren(...notes.map((text) => {
    const li = document.createElement("li");
    li.textContent = text;
    return li;
  }));

  $("numbers").hidden = covered === 0;
  if (covered > 0) {
    $("people").textContent = fmt(totals.people);
    $("people-density").textContent = `${small(totals.people / inside)} per km²`;
    const livestock = DATASETS.filter((d) => d.group === "livestock");
    $("livestock").replaceChildren(...livestock.filter((d) => !d.unit).map((d) => row(d, totals[d.id], inside)));
    $("livestock-all").replaceChildren(...livestock.filter((d) => d.unit).map((d) => row(d, totals[d.id], inside)));
  }
  $("area").textContent = `${fmt(km2, km2 < 10 ? 3 : 1)} km²`;
  $("results").classList.remove("stale");
  $("results").hidden = false;
  status("Drag the corners to adjust the area.");
}

/* ---------- Start ---------- */

window.initGeoTally = () => {
  map = new google.maps.Map($("map"), {
    center: { lat: 30.4, lng: 69.4 }, zoom: 6, minZoom: 4,
    mapTypeId: "hybrid", streetViewControl: false, gestureHandling: "greedy",
  });
  map.addListener("click", (e) => addPoint(e.latLng));
  map.addListener("dblclick", finishDrawing);
  $("draw").disabled = false;
  $("draw").onclick = startDrawing;
  $("finish").onclick = finishDrawing;
  $("undo").onclick = () => line.getPath().pop();
  $("clear").onclick = clearAll;
  addEventListener("keydown", (e) => { if (e.key === "Escape" && drawing) clearAll(); });
  status("");
};

window.gm_authFailure = () => status("Google Maps rejected the map key, so drawing is unavailable.", true);

if (!GOOGLE_MAPS_KEY) {
  status("The Google Maps key is missing. Add it in config.js.", true);
} else {
  const s = document.createElement("script");
  s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GOOGLE_MAPS_KEY)}&v=quarterly&loading=async&callback=initGeoTally`;
  s.async = true;
  s.onerror = () => status("Google Maps didn't load. Check your connection and reload the page.", true);
  document.head.append(s);
}
