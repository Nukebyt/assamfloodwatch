/* "My place": flood facts for one spot, for people who live there. Reads
 * web/data/place_<aoi>.json (`python -m brahmaputra_sar.place <aoi>`), the evidence tiles beside
 * it, and, when present, the outlook (web/data/outlook_<aoi>.json) for "right now".
 * Every sentence is built from those numbers; nothing is invented. */
"use strict";

const AOI = new URLSearchParams(location.search).get("aoi") || "pilot";
const NO_DATA = 255, NONE16 = 65535;
const MONTHS = ["", "January", "February", "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December"];
const RIVER = {
  Pasighat: "the Siang at Pasighat", Dibrugarh: "the Brahmaputra at Dibrugarh",
  Khowang: "the Burhidihing at Chenimari (Khowang)", Sivasagar: "the Dikhow at Sivasagar",
  Badatighat: "the Subansiri at Badatighat", Numaligarh: "the Dhansiri at Numaligarh",
  Neamatighat: "the Brahmaputra at Neamatighat",
};
const CLASSES = [[1, 2, "--c1"], [3, 4, "--c2"], [5, 6, "--c3"], [7, 99, "--c4"]];
const AREA_ERR = [0.5, 2.0];  // see app.js: past forecasts were off by up to about half or double

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Math.round(n).toLocaleString("en-IN");
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const u16 = (s) => { const b = b64(s); return new Uint16Array(b.buffer, b.byteOffset, b.byteLength / 2); };
const i32 = (s) => { const b = b64(s); return new Int32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
const dayName = (iso, long = false) => new Date(iso + "T00:00:00").toLocaleDateString("en-GB",
  long ? { weekday: "long", day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
const km = (m) => m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`;

let P = null, O = null, U = {}, IDX = null, map, overlay, marker;
const tiles = new Map();

async function init() {
  P = await (await fetch(`data/place_${AOI}.json`, { cache: "no-store" })).json();
  [P.S, P.W, P.N, P.E] = P.bounds_swne;
  [P.h, P.w] = P.shape;
  [P.uh, P.uw] = P.utm_shape;
  for (const [k, v] of Object.entries(P.grids_utm)) U[k] = k.startsWith("river_m") ? u16(v) : b64(v);
  IDX = i32(P.cell_index);
  try {  // the outlook is optional: history works without it
    O = await (await fetch(`data/outlook_${AOI}.json`, { cache: "no-store" })).json();
    if (O.shape[0] !== P.h || O.shape[1] !== P.w) O = null;
    else { O.G = {}; for (const k of Object.keys(O.grids)) O.G[k] = b64(O.grids[k]); O.n = P.h * P.w; }
  } catch (e) { O = null; }
  const age = SITE.forecastAge(O);
  $("built").textContent = `Majuli · Lakhimpur · Dhemaji · satellite history ${P.years[0]}–${P.years[P.years.length - 1]}` +
    (!O ? "" : age.state === "fresh" ? ` · river forecast issued ${dayName(O.issued)}`
      : ` · last river forecast on this site: ${dayName(O.issued)} (not updated since)`);
  $("placelist").innerHTML = P.places.map((p) => `<option value="${esc(p[0])}">`).join("");
  initMap();
  drawOverlay();
  renderLegend();
  readHash();
}

function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function hexRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }

function initMap() {
  map = L.map("map").fitBounds([[P.S, P.W], [P.N, P.E]]);
  const bases = SITE.baseLayers();
  bases["Map"].addTo(map);
  L.control.layers(bases, null, { position: "topright", collapsed: true }).addTo(map);
  map.on("click", (e) => select(e.latlng.lat, e.latlng.lng));
}

function drawOverlay() {
  const cols = CLASSES.map(([, , v]) => hexRgb(cssVar(v)));
  const cv = document.createElement("canvas");
  cv.width = P.w; cv.height = P.h;
  const ctx = cv.getContext("2d"), img = ctx.createImageData(P.w, P.h);
  for (let i = 0; i < P.w * P.h; i++) {
    const u = IDX[i];
    if (u < 0) continue;
    if (!U.covered[u]) { img.data.set([128, 128, 128, 90], i * 4); continue; }  // not imaged
    const y = U.years_flooded[u];
    if (!y || U.years_seen[u] < 1) continue;
    const c = cols[CLASSES.findIndex(([lo, hi]) => y >= lo && y <= hi)];
    img.data.set([c[0], c[1], c[2], 190], i * 4);
  }
  ctx.putImageData(img, 0, 0);
  overlay = L.imageOverlay(cv.toDataURL(), [[P.S, P.W], [P.N, P.E]], { opacity: 0.8, interactive: false }).addTo(map);
}

function renderLegend() {
  $("legend").innerHTML = `<span>Years with flooding seen since ${P.years[0]}:</span>` +
    CLASSES.map(([lo, hi, v]) => `<span><i class="sw" style="background:var(${v})"></i>${hi > 50 ? `${lo} or more` : `${lo}–${hi}`}</span>`).join("") +
    `<span><i class="sw" style="background:rgba(128,128,128,0.45)"></i>not imaged by these satellite tracks</span>`;
}

function cellAt(lat, lon) {
  const r = Math.floor((P.N - lat) / (P.N - P.S) * P.h), c = Math.floor((lon - P.W) / (P.E - P.W) * P.w);
  return r < 0 || c < 0 || r >= P.h || c >= P.w ? -1 : r * P.w + c;
}

function showDetail(html) { $("detail").innerHTML = html; $("panel").scrollTop = 0; }

// ------------------------------------------------------------------ the facts
const OFFICIAL = `For official warnings follow <a href="https://asdma.assam.gov.in" target="_blank" rel="noopener">ASDMA</a>` +
  ` and <a href="https://ffs.india-water.gov.in" target="_blank" rel="noopener">CWC</a>.`;

function rightNow(i) {
  if (!O) return "";
  const ob = O.G.onset_band[i], age = SITE.forecastAge(O);
  // only forecast days that are still today or ahead
  const keep = O.days.map((d, k) => k).filter((k) => age.state === "fresh" || SITE.ageDays(O.days[k]) <= 0);
  const days = keep.map((k) => O.days[k]);
  const chances = keep.map((k) => O.G.chance_pct[k * O.n + i]);
  const g = O.stations.find((s) => s.name === O.gauge), river = RIVER[O.gauge] || O.gauge;
  const onsetQ = ob < O.band_edges.length ? O.band_edges[ob] : null;
  if (age.state === "expired") {
    let s = `<h3>Right now</h3><ul class="why"><li><strong>This site has no current river forecast.</strong> ` +
      `The last one was issued ${dayName(O.issued)} and is not updated automatically. ${OFFICIAL}</li>`;
    if (onsetQ) s += `<li>For reference: this spot usually starts to flood once ${river} passes about ${fmt(onsetQ)} m³/s.</li>`;
    return s + "</ul>";
  }
  if (chances.every((p) => p === NO_DATA)) return "";
  const med = keep.map((k) => g.median[k]);
  const now = g.past[g.past.length - 1], peak = Math.max(...med), pd = med.indexOf(peak);
  const head = age.state === "fresh" ? `Right now (forecast issued ${dayName(O.issued)})`
    : `River forecast issued ${dayName(O.issued)}, ${age.days} days ago`;
  let s = `<h3>${head}</h3><ul class="why">`;
  if (age.state === "old") s += `<li><strong>This forecast is ${age.days} days old and is not updated automatically.</strong> ${OFFICIAL}</li>`;
  if (onsetQ) {
    s += `<li>This spot usually starts to flood once ${river} passes about <strong>${fmt(onsetQ)} m³/s</strong>.</li>`;
    const verb = peak > now * 1.05 ? "rise to" : peak < now * 0.95 ? "fall to" : "stay near";
    s += `<li>It ${age.state === "fresh" ? "is" : `was (on ${dayName(O.issued)})`} at ${fmt(now)} m³/s and forecast to ${verb} about ${fmt(peak)} by ${dayName(days[pd], true)}` +
      ` — ${peak >= onsetQ ? "<strong>at or above</strong>" : "below"} this spot's usual flood level.</li>`;
  } else {
    s += `<li>In the satellite record this spot did not reliably flood at any river level seen so far.</li>`;
  }
  const mx = Math.max(...chances.filter((p) => p !== NO_DATA)), md = chances.indexOf(mx);
  s += `<li>Chance of flooding here ${age.state === "fresh" ? `in the next ${days.length} days` : `from today to ${dayName(days[days.length - 1], true)}`}: highest <strong>${mx}%</strong> on ${dayName(days[md], true)}` +
    `${keep[md] >= 3 ? " (days 4–7 of a forecast are indicative only)" : ""}.</li>`;
  if (age.state === "fresh") s += `<li>This is not a warning. ${OFFICIAL}</li>`;
  s += "</ul>";
  return s;
}

function historyHtml(u) {
  const yf = U.years_flooded[u], ys = U.years_seen[u], m0 = U.month_first[u], m1 = U.month_last[u];
  let s = `<h3>What the satellites saw (${P.years[0]}–${P.years[P.years.length - 1]})</h3><ul class="why">`;
  if (!U.covered[u]) return s + `<li>This spot is outside what these satellite tracks image (most of northern and eastern Dhemaji), so there is no history here yet.</li></ul>`;
  if (ys === 0) return s + `<li>The radar could not see this square clearly (river channel, sandbar or radar shadow).</li></ul>`;
  s += yf ? `<li>Flooded in <strong>${yf} of ${ys}</strong> years seen.</li>` : `<li>No flooding seen in ${ys} years.</li>`;
  if (m0) s += `<li>Floods here usually come ${m0 === m1 ? `in ${MONTHS[m0]}` : `between ${MONTHS[m0]} and ${MONTHS[m1]}`} (seen in at least two years).</li>`;
  const d0 = U.river_m_first[u], d1 = U.river_m_last[u], [w0, w1] = P.winters;
  if (d0 !== NONE16 && d1 !== NONE16 && Math.min(d0, d1) <= 5000) {
    const ch = d0 - d1;
    s += `<li>The river channel was ${km(d0)} away in winter ${w0}-${String(w0 + 1).slice(2)} and ${km(d1)} away in ${w1}-${String(w1 + 1).slice(2)}` +
      (Math.abs(ch) >= 150 ? ` — <strong>${ch > 0 ? `${km(ch)} closer` : `${km(-ch)} further`}</strong>.` : " — about the same.") + `</li>`;
  }
  return s + "</ul>";
}

async function tile(tr, tc) {
  const key = `${tr}_${tc}`;
  if (!tiles.has(key)) {
    tiles.set(key, fetch(`data/evidence_${AOI}/${key}.bin`)
      .then((r) => r.ok ? r.arrayBuffer().then(SITE.maybeGunzip) : null).catch(() => null));
  }
  return tiles.get(key);
}

async function evidence(u) {
  const ev = P.evidence, t = ev.tile, nb = ev.bytes_per_set;
  const r = Math.floor(u / P.uw), c = u % P.uw;
  const buf = await tile(Math.floor(r / t), Math.floor(c / t));
  if (!buf) return { seen: [], flooded: [] };
  const off = (((r % t) * t) + (c % t)) * 2 * nb, b = new Uint8Array(buf);
  const bit = (base, k) => (b[base + (k >> 3)] >> (7 - (k & 7))) & 1;
  const seen = [], flooded = [];
  for (let k = 0; k < ev.passes.length; k++) {
    if (bit(off, k)) seen.push(k);
    if (bit(off + nb, k)) flooded.push(k);
  }
  return { seen, flooded };
}

function evidenceHtml(e) {
  const ev = P.evidence;
  if (!e.seen.length) return "";
  const byYear = {};
  for (const k of e.flooded) (byYear[ev.passes[k].slice(0, 4)] ||= []).push(k);
  let s = `<h3>Satellite evidence</h3><p class="muted">Sentinel-1 saw this square on ${e.seen.length} passes ` +
    `(${dayName(ev.passes[e.seen[0]])} to ${dayName(ev.passes[e.seen[e.seen.length - 1]])}). ` +
    `It was at least ${ev.flood_pct}% under water on ${e.flooded.length} of them.</p>`;
  if (!e.flooded.length) return s;
  s += `<table class="daytab evidence">` + Object.entries(byYear).sort().reverse().map(([y, ks]) =>
    `<tr><td>${y}</td><td>${ks.map((k) => dayName(ev.passes[k]).replace(` ${y}`, "")).join(", ")}</td></tr>`).join("") + `</table>`;
  s += `<p class="muted">Dates are satellite passes, not the whole flood: water may have stayed longer between passes. ` +
    `This record supports, but does not replace, an official assessment.</p>` +
    `<p><button type="button" class="print">Print this summary</button></p>`;
  return s;
}

async function select(lat, lon, label) {
  if (marker) marker.remove();
  marker = L.circleMarker([lat, lon], { radius: 8, weight: 3, color: cssVar("--ink"), fillOpacity: 0 }).addTo(map);
  window.history.replaceState(null, "", `${location.search}#${lat.toFixed(5)},${lon.toFixed(5)}`);
  const i = cellAt(lat, lon), u = i >= 0 ? IDX[i] : -1;
  const title = `<h2>${esc(label || "Selected place")}</h2><p class="muted">${lat.toFixed(4)}, ${lon.toFixed(4)}</p>`;
  if (u < 0) {
    showDetail(title + `<p>This spot is outside the area covered (Majuli, Lakhimpur and Dhemaji, west of Jonai and south of the foothills).</p>`);
    return;
  }
  showDetail(title + rightNow(i) + historyHtml(u) + `<div id="ev"><p class="muted">Loading satellite evidence…</p></div>`);
  const e = await evidence(u);
  const el = document.getElementById("ev");
  if (el) el.innerHTML = evidenceHtml(e);
}

// ------------------------------------------------------------------ search
function parseCoords(text) {
  const t = text.trim();
  const pats = [/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /[?&](?:q|query|ll|destination|center)=(-?\d+\.?\d*)(?:,|%2C)\s*(-?\d+\.?\d*)/i,
    /@(-?\d+\.\d+),(-?\d+\.\d+)/, /^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/];
  for (const p of pats) {
    const m = t.match(p);
    if (m) { const lat = parseFloat(m[1]), lon = parseFloat(m[2]); if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon }; }
  }
  return null;
}

async function search(text) {
  if (!text.trim()) return;
  const c = parseCoords(text);
  if (c) { map.setView([c.lat, c.lon], 14); select(c.lat, c.lon); return; }
  const q = text.trim().toLowerCase();
  const local = P.places.filter((p) => p[0].toLowerCase() === q).concat(P.places.filter((p) => p[0].toLowerCase().startsWith(q) && p[0].toLowerCase() !== q));
  if (local.length) { const [n, la, lo] = local[0]; map.setView([la, lo], 14); select(la, lo, n); return; }
  if (/goo\.gl|maps\.app\.goo/i.test(text)) {
    showDetail(`<h2>Short Google Maps link</h2><p>Open the link, copy the full address from the browser's address bar (it has the coordinates) and paste that.</p>`);
    return;
  }
  try {
    const res = await SITE.geocode(text, [P.S, P.W, P.N, P.E]);
    const hit = res.find((r) => cellAt(+r.lat, +r.lon) >= 0) || res[0];
    if (!hit) { showDetail(`<h2>Not found</h2><p>No place called “${esc(text)}”. Try a nearby village, or tap the map.</p>`); return; }
    map.setView([+hit.lat, +hit.lon], 14);
    select(+hit.lat, +hit.lon, hit.display_name.split(",").slice(0, 2).join(","));
  } catch (e) {
    showDetail(`<h2>Search unavailable</h2><p>Tap the map, or paste coordinates.</p>`);
  }
}

function readHash() {
  const c = parseCoords(decodeURIComponent(location.hash.slice(1)));
  if (c) { map.setView([c.lat, c.lon], 14); select(c.lat, c.lon); }
}

$("detail").addEventListener("click", (e) => { if (e.target.closest("button.print")) window.print(); });
$("search").addEventListener("submit", (e) => { e.preventDefault(); search($("q").value); });
$("locate").addEventListener("click", () => {
  if (!navigator.geolocation) return showDetail("<p>This browser cannot share its location.</p>");
  navigator.geolocation.getCurrentPosition(
    (p) => { map.setView([p.coords.latitude, p.coords.longitude], 14); select(p.coords.latitude, p.coords.longitude, "Your location"); },
    () => showDetail("<h2>Location not shared</h2><p>Allow location access, or search for your village.</p>"),
    { enableHighAccuracy: true, timeout: 10000 },
  );
});

init().catch((e) => { $("built").textContent = "Could not load the data: " + e.message; });
