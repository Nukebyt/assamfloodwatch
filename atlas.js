// Majuli flood history atlas. Reads web/data/atlas_<aoi>.json written by
// `python -m brahmaputra_sar.atlas majuli`. Every sentence shown comes from that file.
"use strict";

const AOI = new URLSearchParams(location.search).get("aoi") || "pilot";
const DATA_URL = `data/atlas_${AOI}.json`;
const NO_DATA = 255;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Math.round(n).toLocaleString("en-IN");
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const day = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const CLASSES = [[1, 2, "--c1"], [3, 4, "--c2"], [5, 6, "--c3"], [7, 99, "--c4"]];

let D = null, G = {}, map, overlay, marker, outline;

async function init() {
  D = await (await fetch(DATA_URL, { cache: "no-store" })).json();
  [D.S, D.W, D.N, D.E] = D.bounds_swne;
  [D.h, D.w] = D.shape;
  for (const k of Object.keys(D.grids)) G[k] = b64(D.grids[k]);
  $("built").textContent = `Sentinel-1 passes ${D.years[0]}–${D.years[D.years.length - 1]} · built ${day(D.built)}` +
    (D.provisional_year ? ` · ${D.provisional_year} provisional` : "");
  initMap();
  drawOverlay();
  renderLegend();
  renderOverview();
}

function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function hexRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }

function initMap() {
  map = L.map("map").fitBounds([[D.S, D.W], [D.N, D.E]]);
  const bases = SITE.baseLayers();
  bases["Map"].addTo(map);
  L.control.layers(bases, null, { position: "topright", collapsed: SITE.narrow() }).addTo(map);
  map.on("click", (e) => select(e.latlng.lat, e.latlng.lng));
}

function drawOverlay() {
  const cols = CLASSES.map(([, , v]) => hexRgb(cssVar(v)));
  const cv = document.createElement("canvas");
  cv.width = D.w; cv.height = D.h;
  const ctx = cv.getContext("2d");
  const img = ctx.createImageData(D.w, D.h);
  for (let i = 0; i < D.w * D.h; i++) {
    const y = G.years_flooded[i];
    if (y === NO_DATA || y === 0) continue;
    const c = cols[CLASSES.findIndex(([lo, hi]) => y >= lo && y <= hi)];
    img.data.set([c[0], c[1], c[2], 200], i * 4);
  }
  ctx.putImageData(img, 0, 0);
  overlay = L.imageOverlay(cv.toDataURL(), [[D.S, D.W], [D.N, D.E]], { opacity: 0.85, interactive: false }).addTo(map);
}

function renderLegend() {
  $("legend").innerHTML = `<span>Years with flooding seen (of ${D.years.length}):</span>` +
    CLASSES.map(([lo, hi, v]) => `<span><i class="sw" style="background:var(${v})"></i>${hi > 50 ? `${lo} or more` : `${lo}–${hi}`}</span>`).join("");
}

function cellAt(lat, lon) {
  const r = Math.floor((D.N - lat) / (D.N - D.S) * D.h), c = Math.floor((lon - D.W) / (D.E - D.W) * D.w);
  return r < 0 || c < 0 || r >= D.h || c >= D.w ? -1 : r * D.w + c;
}

function select(lat, lon) {
  const i = cellAt(lat, lon);
  if (marker) marker.remove();
  marker = L.circleMarker([lat, lon], { radius: 7, weight: 2, color: cssVar("--ink"), fillOpacity: 0 }).addTo(map);
  if (i < 0) { showDetail("<h2>Outside the area</h2><p>This place is outside the area covered (Majuli, Lakhimpur and Dhemaji; not Jonai or the foothills).</p>"); return; }
  const z = G.zone[i], yf = G.years_flooded[i], yo = G.years_observed[i];
  let html = "";
  if (yo === NO_DATA || yo === 0) html += `<p class="summary">The satellites could not see this spot clearly enough in the monsoon (river channel, sandbar or radar shadow).</p>`;
  else html += `<p class="summary">This 240 m square: flooding seen in <strong>${yf} of ${yo}</strong> monsoons.</p>`;
  const c = D.circles.find((x) => x.id === z);
  showDetail(`<h2>${c ? esc(c.name) + " revenue circle" : "Selected place"}</h2>` + html + (c ? circleHtml(c) : ""));
}

function showDetail(html) { $("detail").innerHTML = html; $("detail").classList.remove("hidden"); }

function yearChart(c) {
  const W = 340, H = 120, pad = 22, n = c.years.length;
  if (!n) return "";
  const bw = (W - pad) / n, mx = Math.max(0.05, ...c.years.map((y) => y.peak_share));
  const bars = c.years.map((y, k) => {
    const h = (H - 30) * y.peak_share / mx, x = pad + k * bw;
    return `<rect class="bar${y.provisional ? " prov" : ""}" x="${x + 2}" y="${H - 18 - h}" width="${bw - 4}" height="${h}">` +
      `<title>${y.year}: peak ${Math.round(100 * y.peak_share)}% of the circle (${y.peak_km2} km², ${day(y.peak_date)}); flooded on ${y.flooded_passes} of ${y.passes} passes${y.provisional ? " (provisional)" : ""}</title></rect>` +
      `<text x="${x + bw / 2}" y="${H - 4}" text-anchor="middle">${String(y.year).slice(2)}</text>`;
  }).join("");
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Peak flooded share of the circle by year">` +
    `<line class="base" x1="${pad}" x2="${W}" y1="${H - 18}" y2="${H - 18}"/>` +
    `<text x="0" y="12">${Math.round(100 * mx)}%</text>${bars}</svg></div>`;
}

function circleHtml(c) {
  let html = `<ul class="why">${c.text.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`;
  html += `<h3>Peak share of the circle under water, by year</h3>${yearChart(c)}`;
  if (c.erosion.length) {
    html += `<h3>Land taken and left by the river (winter to winter)</h3><table class="daytab">` +
      c.erosion.map((e) => `<tr><td>${e.from}-${String(e.from + 1).slice(2)} → ${e.to}-${String(e.to + 1).slice(2)}</td>` +
        `<td class="num">−${e.lost_km2.toFixed(1)} / +${e.gained_km2.toFixed(1)} km²</td></tr>`).join("") + "</table>";
  }
  return html;
}

function renderOverview() {
  const list = [...D.circles].filter((c) => c.years_observed > 0)
    .sort((a, b) => b.years_flooded - a.years_flooded || b.worst_share - a.worst_share);
  $("overview").innerHTML = `<h2>Revenue circles</h2><p class="muted">Sorted by how many monsoons flooded. Pick one to see its history.</p>` +
    `<ul class="areas">${list.map((c) => `<li data-id="${c.id}"><span>${esc(c.name)}</span>` +
      `<span class="num">${c.years_flooded} of ${c.years_observed} yrs${c.worst_year ? `<br>worst ${c.worst_year}: ${Math.round(100 * c.worst_share)}%` : ""}</span></li>`).join("")}</ul>`;
  $("overview").querySelectorAll("li[data-id]").forEach((li) => li.addEventListener("click", () =>
    showCircle(D.circles.find((x) => x.id === +li.dataset.id))));
  // ?c=<circle name> opens that circle (shareable links)
  const want = new URLSearchParams(location.search).get("c");
  const c = want && D.circles.find((x) => x.name.toLowerCase() === want.toLowerCase());
  if (c) showCircle(c);
}

function showCircle(c) {
  if (marker) marker.remove();
  showDetail(`<h2>${esc(c.name)} revenue circle</h2>` + circleHtml(c));
  $("panel").scrollTop = 0;
  const q = new URLSearchParams(location.search);
  q.set("c", c.name);
  history.replaceState(null, "", "?" + q.toString());
}

init().catch((e) => { $("built").textContent = "Could not load the atlas data: " + e.message; });
