/* Flood outlook: reads web/data/outlook_<aoi>.json (written by
 * `python -m brahmaputra_sar.outlook majuli`) and explains it in plain words.
 * Every number in the text comes from that file; nothing is invented. */
"use strict";

const AOI = new URLSearchParams(location.search).get("aoi") || "pilot";
const DATA_URL = `data/outlook_${AOI}.json`;
const SCENARIOS_URL = "data/scenarios.json";
const RIVER = {
  Pasighat: "the Siang at Pasighat",
  Dibrugarh: "the Brahmaputra at Dibrugarh",
  Khowang: "the Burhidihing at Chenimari (Khowang)",
  Sivasagar: "the Dikhow at Sivasagar",
  Badatighat: "the Subansiri at Badatighat",
  Numaligarh: "the Dhansiri at Numaligarh",
  Neamatighat: "the Brahmaputra at Neamatighat",
};
const LEVELS = [ // flood chance -> rating (icon + label, never colour alone)
  { max: 10, key: "low", label: "Low", icon: "✓" },
  { max: 30, key: "moderate", label: "Moderate", icon: "!" },
  { max: 60, key: "high", label: "High", icon: "▲" },
  { max: 101, key: "veryhigh", label: "Very high", icon: "▲▲" },
];
const NO_DATA = 255;
const FLOOD_START = 10000; // m3/s at Neamatighat where SAR flood area takes off (findings.md §2)
// Flooded area as forecast vs as later seen by the satellite, even with the true river flow:
// 5-95% range of the ratio over 2017-22 reforecast passes (findings.md §4c, ensemble reliability)
const AREA_ERR = [0.5, 2.0];
const LAND = { // ESA WorldCover 2021 classes
  10: "Trees", 20: "Shrubland", 30: "Grassland", 40: "Farmland", 50: "Built-up",
  60: "Bare ground / sandbar", 80: "Water", 90: "Wetland",
};
const LOW_PASSES = 2;      // estimates resting on this many passes or fewer are shown faded
const LOW_LYING_M = 1.0;   // height above the nearest stream at or below which water also pools from rain

let D = null;        // the outlook
let G = {};          // decoded grids
let map, overlay, marker, facLayer, selDay = 0, selCell = null;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Math.round(n).toLocaleString("en-IN");
const dayName = (iso, long = false) => new Date(iso + "T00:00:00").toLocaleDateString("en-GB",
  long ? { weekday: "long", day: "numeric", month: "short" } : { weekday: "short", day: "numeric", month: "short" });
const rating = (p) => p === NO_DATA ? { key: "none", label: "No data", icon: "–" } : LEVELS.find((l) => p < l.max);
const chip = (p) => { const r = rating(p); return `<span class="chip ${r.key}">${r.icon} ${r.label}</span>`; };
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// ------------------------------------------------------------------ load
async function init() {
  // Scenarios (web/data/scenarios.json): live forecast plus past floods. Fall back to one file.
  let list = [];
  try { list = await (await fetch(SCENARIOS_URL, { cache: "no-store" })).json(); } catch (e) { list = []; }
  list = list.filter((e) => e.file.startsWith(`scenarios/${AOI}_`));
  if (list.length) {
    const sel = $("scenario");
    sel.innerHTML = list.map((e, i) => `<option value="${i}">${esc(e.label)}</option>`).join("");
    sel.parentElement.classList.remove("hidden");
    const want = new URLSearchParams(location.search).get("s");
    let pick = want ? list.findIndex((e) => e.file.includes(want)) : -1;
    // Live forecast first when it is from today or yesterday; otherwise a past flood (the site is
    // not refreshed automatically, so an old "live" forecast must not be the first thing people see).
    list.forEach((e) => {
      if (e.mode === "live" && SITE.ageDays(e.issued) > 1) e.label = `Last live forecast (issued ${dayName(e.issued, true)} ${e.issued.slice(0, 4)}, not updated since)`;
    });
    sel.innerHTML = list.map((e, i) => `<option value="${i}">${esc(e.label)}</option>`).join("");
    if (pick < 0) pick = list.findIndex((e) => e.mode === "live" && SITE.ageDays(e.issued) <= 1);
    if (pick < 0) pick = Math.max(0, list.findIndex((e) => e.mode === "reforecast" && e.issued.startsWith("2022")));
    sel.value = String(pick);
    sel.addEventListener("change", () => load("data/" + list[+sel.value].file));
    await load("data/" + list[pick].file);
  } else {
    await load(DATA_URL);
  }
  readHash();
}

async function load(url) {
  try {
    D = await (await fetch(url, { cache: "no-store" })).json();
  } catch (e) {
    $("issued").textContent = `No outlook found. Run: python -m brahmaputra_sar.outlook ${AOI}`;
    return;
  }
  G = {};
  for (const k of Object.keys(D.grids)) G[k] = b64(D.grids[k]);
  const [h, w] = D.shape;
  D.h = h; D.w = w; D.n = h * w;
  const [S, W, N, E] = D.bounds_swne;
  D.S = S; D.W = W; D.N = N; D.E = E;
  selDay = 0;

  const when = `${dayName(D.issued, true)} ${D.issued.slice(0, 4)}`;
  $("issued").textContent = {
    replay: `Replay from ${when}, using the river flows that were later observed (a test, not a forecast)`,
    reforecast: `As forecast on ${when} by GloFAS (${D.members} member${D.members > 1 ? "s" : ""}), replayed to show what this page would have said then`,
    live: `Issued ${dayName(D.issued, true)} · GloFAS ensemble, ${D.members} members · next ${D.days.length} days`,
  }[D.mode] || "";
  const age = SITE.forecastAge(D), stale = $("stale");
  stale.classList.toggle("hidden", age.state === "fresh" || age.state === "past");
  if (age.state === "old" || age.state === "expired") {
    stale.innerHTML = `<strong>Out of date:</strong> this forecast was issued ${age.days} days ago and this site is not updated automatically` +
      (age.state === "expired" ? "; every day it covers has passed" : "") +
      `. For today's situation follow <a href="https://asdma.assam.gov.in" target="_blank" rel="noopener">ASDMA</a> and ` +
      `<a href="https://ffs.india-water.gov.in" target="_blank" rel="noopener">CWC</a>.`;
  }

  if (!map) initMap();
  renderDays();
  renderLegend();
  renderOverview();
  drawOverlay();
  if (selCell) renderDetail(selCell); else $("detail").classList.add("hidden");
}

// ------------------------------------------------------------------ map
function initMap() {
  map = L.map("map", { zoomControl: true }).fitBounds([[D.S, D.W], [D.N, D.E]]);
  // Backgrounds (common.js). The flood squares come from the radar history; the background is only for orientation.
  const bases = SITE.baseLayers({ colour: true });
  bases["Grey map"].addTo(map);
  L.control.layers(bases, null, { position: "topright", collapsed: SITE.narrow() }).addTo(map);
  L.rectangle([[D.S, D.W], [D.N, D.E]], { color: "#898781", weight: 1, fill: false, dashArray: "4 4", interactive: false }).addTo(map);
  map.on("click", (e) => select(e.latlng.lat, e.latlng.lng));
}

function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function hexRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }

function drawOverlay() {
  const cols = ["--c1", "--c2", "--c3", "--c4"].map((v) => hexRgb(cssVar(v)));
  const cv = document.createElement("canvas");
  cv.width = D.w; cv.height = D.h;
  const ctx = cv.getContext("2d");
  const img = ctx.createImageData(D.w, D.h);
  const off = selDay * D.n;
  for (let i = 0; i < D.n; i++) {
    const p = G.chance_pct[off + i];
    if (p === NO_DATA || p < 10) continue;
    const c = cols[p < 30 ? 0 : p < 50 ? 1 : p < 70 ? 2 : 3];
    const n = G.hist_passes[off + i];  // satellite passes behind the estimate at this river level
    img.data.set([c[0], c[1], c[2], n >= LOW_PASSES + 2 ? 215 : n > LOW_PASSES ? 150 : 80], i * 4);
  }
  ctx.putImageData(img, 0, 0);
  if (overlay) overlay.remove();
  overlay = L.imageOverlay(cv.toDataURL(), [[D.S, D.W], [D.N, D.E]], { opacity: 0.85, interactive: false }).addTo(map);
  drawFacilities();
}

function drawFacilities() {
  if (facLayer) facLayer.remove();
  facLayer = L.layerGroup().addTo(map);
  for (const f of D.facilities || []) {
    const p = f.chance[selDay];
    if (p === null || p < 30) continue;
    L.circleMarker([f.lat, f.lon], { radius: 6, weight: 2, color: cssVar("--ink"), fillColor: cssVar("--surface"), fillOpacity: 1 })
      .bindTooltip(`${esc(f.name)} (${f.kind === "school" ? "school" : "health centre"}): ${p}% on ${dayName(D.days[selDay])}`)
      .on("click", () => select(f.lat, f.lon, f.name))
      .addTo(facLayer);
  }
}

function km(aLat, aLon, bLat, bLon) {
  const r = Math.PI / 180, x = (bLon - aLon) * r * Math.cos((aLat + bLat) / 2 * r), y = (bLat - aLat) * r;
  return 6371 * Math.hypot(x, y);
}

function renderLegend() {
  const cls = [["--c1", "10–30%"], ["--c2", "30–50%"], ["--c3", "50–70%"], ["--c4", "70% or more"]];
  $("legend").innerHTML = `<span>Chance of flooding:</span>` + cls.map(([v, t]) =>
    `<span><span class="sw" style="background:var(${v})"></span>${t}</span>`).join("") +
    `<span><svg width="14" height="14" style="vertical-align:-2px;margin-right:6px"><circle cx="7" cy="7" r="5" fill="var(--surface)" stroke="var(--ink)" stroke-width="2"/></svg>School or health centre with ≥ 30% chance</span>` +
    `<span class="muted">Faded squares: based on ${LOW_PASSES} or fewer past satellite passes at that river level. ` +
    `Blank: under 10%, river channel, or not modelled. Squares are ${D.cell_m} m.</span>`;
}

function renderDays() {
  $("days").innerHTML = D.days.map((d, i) => {
    const km2 = D.circles.reduce((s, c) => s + c.days[i].km2, 0);
    const lead = i + 1 > 3 ? " · indicative" : "";
    return `<button role="tab" aria-selected="${i === selDay}" data-i="${i}">${dayName(d)}<small>~${fmt(km2)} km² flooded${lead}</small></button>`;
  }).join("");
  $("days").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
    selDay = +b.dataset.i;
    renderDays(); drawOverlay();
    if (selCell) renderDetail(selCell);
  }));
}

// ------------------------------------------------------------------ cells and facts
function cellAt(lat, lon) {
  if (lat < D.S || lat > D.N || lon < D.W || lon > D.E) return null;
  const r = Math.min(D.h - 1, Math.floor((D.N - lat) / (D.N - D.S) * D.h));
  const c = Math.min(D.w - 1, Math.floor((lon - D.W) / (D.E - D.W) * D.w));
  return { r, c, i: r * D.w + c, lat, lon };
}

/** 7-day local rain (mm) ending on day d for the cell's sub-basin, or null. */
function rainAt(i, d) {
  if (!D.rain || !G.basin) return null;
  const b = G.basin[i];
  const v = b ? D.rain.r7_mm[d][b - 1] : null;
  return v === undefined ? null : v;
}

function areaRain(d) {
  if (!D.rain) return null;
  const v = D.rain.r7_mm[d].filter((x) => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

const rainVerb = () => (D.mode === "live" ? "is forecast" : "fell");

function station(name) { return D.stations.find((s) => s.name === name); }

function facts(cell) {
  const chances = D.days.map((_, d) => G.chance_pct[d * D.n + cell.i]);
  const ob = G.onset_band[cell.i];
  const circleId = G.circle[cell.i];
  const circle = D.circles.find((c) => c.id === circleId);
  const modelled = chances.some((p) => p !== NO_DATA);
  let peak = 0;
  chances.forEach((p, d) => { if (p !== NO_DATA && p > chances[peak]) peak = d; });
  return {
    chances, peak, modelled, circle,
    onsetQ: ob < D.band_edges.length ? D.band_edges[ob] : null,   // 255 = never reached
    histN: G.hist_passes[peak * D.n + cell.i],
    histWet: G.hist_wet_pct[peak * D.n + cell.i],
    handM: G.hand_dm && G.hand_dm[cell.i] !== NO_DATA ? G.hand_dm[cell.i] / 10 : null,
    land: G.landcover ? G.landcover[cell.i] : 0,
    rainMM: rainAt(cell.i, peak),
  };
}

/** Upstream rivers that rise before the given day, biggest relative rise first. */
function drivers(uptoDay) {
  const out = [];
  for (const s of D.stations) {
    if (s.name === D.gauge) continue;
    const now = s.past[s.past.length - 1];
    const ahead = s.median.slice(0, uptoDay + 1);
    const top = Math.max(...ahead), d = ahead.indexOf(top);
    const rise = (top - now) / now;
    if (rise >= 0.15 && top - now >= 150) out.push({ s, now, top, d, rise, aboveHigh: top >= s.high_q });
  }
  return out.sort((a, b) => (b.top - b.now) - (a.top - a.now)); // most water added first
}

// ------------------------------------------------------------------ plain-language text
function explain(cell) {
  const f = facts(cell);
  if (!f.modelled) {
    return {
      head: "No forecast for this exact spot. It is river channel or permanent water, a sandbar the radar cannot see clearly, or land the satellites never observed. Try a spot a little further from the river.",
      why: [],
    };
  }
  const pk = f.chances[f.peak], r = rating(pk);
  let last = f.peak;
  while (last + 1 < f.chances.length && f.chances[last + 1] === pk) last++;
  const day = last > f.peak ? `${dayName(D.days[f.peak], true)} to ${dayName(D.days[last], true)}`
    : dayName(D.days[f.peak], true);
  const g = station(D.gauge), gNow = g.past[g.past.length - 1], gPeak = g.median[f.peak];
  let head;
  if (r.key === "low") {
    const flat = f.chances.every((p) => p === pk);
    head = `Flooding is unlikely here over the next ${D.days.length} days ` +
      (flat ? `(${pk}% chance every day).` : `(highest chance ${pk}%, on ${day}).`);
  } else {
    const first = f.chances.findIndex((p) => p !== NO_DATA && p >= 30);
    const lead = r.key === "moderate" ? `A moderate chance of flooding here, highest on ${day} (${pk}%).`
      : `${r.label} chance of flooding here ${last > f.peak ? "from" : "on"} ${day}: ${pk}%.`;
    head = first >= 0 && first < f.peak ? `${lead} The chance passes 30% from ${dayName(D.days[first], true)}.` : lead;
  }

  const why = [];
  const ups = drivers(f.peak);
  if (r.key !== "low" && ups.length) {
    const parts = ups.slice(0, 2).map((u) => `${RIVER[u.s.name] || u.s.name} is forecast to rise from ${fmt(u.now)} to ${fmt(u.top)} m³/s by ${dayName(D.days[u.d])}${u.aboveHigh ? ", above its usual monsoon high" : ""}`);
    why.push(`Because ${parts.join(", and ")}.`);
  }
  const range = D.members > 1 ? ` (forecast range ${fmt(g.p25[f.peak])}–${fmt(g.p75[f.peak])})` : "";
  const trend = gPeak > gNow * 1.05 ? `rise from ${fmt(gNow)} to about ${fmt(gPeak)}` : gPeak < gNow * 0.95 ? `fall from ${fmt(gNow)} to about ${fmt(gPeak)}` : `stay near ${fmt(gPeak)}`;
  why.push(`The Brahmaputra at Neamatighat, the gauge this outlook is built on, is expected to ${trend} m³/s by ${dayName(D.days[f.peak])}${range}${gPeak >= g.high_q ? ", above its usual monsoon high of " + fmt(g.high_q) : ""}.`);
  if (f.onsetQ === null) {
    why.push("In 9 years of satellite images this spot was rarely under water, even at the highest river levels recorded.");
  } else if (f.onsetQ === 0) {
    why.push("This spot is often wet even at ordinary river levels (low-lying or waterlogged land).");
  } else {
    why.push(gPeak >= f.onsetQ
      ? `This spot usually starts to flood once Neamatighat passes about ${fmt(f.onsetQ)} m³/s, and the forecast goes beyond that.`
      : `This spot usually floods only above about ${fmt(f.onsetQ)} m³/s, higher than forecast.`);
  }
  if (f.histN >= 2) {
    const k = Math.round(f.histWet / 100 * f.histN);
    why.push(k === 0
      ? `At river levels like this it stayed dry in all ${f.histN} past satellite passes.`
      : `At river levels like this, satellites saw it under water in about ${k} of ${f.histN} past passes.`);
  }
  if (r.key !== "low" && f.histN <= LOW_PASSES) {
    why.push(f.histN === 0
      ? "Treat this with caution: satellites never passed over this spot at a river level this high, so the estimate is carried up from lower levels."
      : `Treat this with caution: at river levels this high, satellites passed over this spot only ${f.histN === 1 ? "once" : "twice"}, so the estimate leans on lower levels.`);
  }
  // per-circle tributary: fitted on past floods (onset tributaries); raises or lowers the chances
  const tc = f.circle && f.circle.tributary ? f.circle : null;
  const tf = tc ? tc.days[f.peak].trib_factor : 1;
  if (r.key !== "low" && tc && (tf >= 1.15 || tf <= 0.87)) {
    const ts = station(tc.tributary), name = RIVER[tc.tributary] || tc.tributary;
    const flow = ts ? ` (about ${fmt(ts.median[f.peak])} m³/s by ${dayName(D.days[f.peak])})` : "";
    why.push(tf >= 1.15
      ? `${cap(name)} is running high compared with the main river${flow}. In past floods that meant more water in ${tc.name} circle, so the chances here are raised by about ${Math.round((tf - 1) * 100)}%.`
      : `${cap(name)} is running low compared with the main river${flow}. In past floods that meant less water in ${tc.name} circle, so the chances here are lowered by about ${Math.round((1 - tf) * 100)}%.`);
  }
  if (f.rainMM !== null) {
    const heavy = f.rainMM >= D.rain.heavy_mm, when = dayName(D.days[f.peak]);
    if (r.key !== "low" && heavy) {
      why.push(`Heavy rain ${rainVerb()} over this local catchment: about ${fmt(f.rainMM)} mm in the ${D.rain.days} days to ${when}. ` +
        "This outlook does not yet use local rain in its numbers; in past wet weeks slightly more land flooded than expected, so it may be a little worse than shown.");
    } else if (r.key !== "low") {
      why.push(`Local rain is moderate (about ${fmt(f.rainMM)} mm in the ${D.rain.days} days to ${when}), so flooding here depends mainly on the river.`);
    } else if (heavy && f.handM !== null && f.handM <= LOW_LYING_M) {
      why.push(`Heavy rain ${rainVerb()} here (about ${fmt(f.rainMM)} mm in the ${D.rain.days} days to ${when}). The river is not expected to reach this spot, but this is low-lying ground where rainwater can pool.`);
    }
  }
  if (r.key !== "low" && f.land === 40) {
    why.push("This is farmland, mostly rice paddy in the monsoon. Around Majuli about 9 in 10 flooded squares are farmland, so flooding here mainly threatens crops and field paths rather than homes.");
  } else if (f.land === 50) {
    why.push(r.key !== "low"
      ? "This is built-up land: homes, shops or roads may be affected. Radar sees water between buildings poorly, so flooding here may be under-shown."
      : "This is built-up land. Radar sees water between buildings poorly, so a low chance here is less certain than in open fields.");
  } else if (r.key !== "low" && (f.land === 60 || f.land === 30)) {
    why.push("This is open grassland or sandbar (char) land near the river, which floods early and often.");
  }
  if (r.key !== "low" && f.handM !== null && f.handM <= LOW_LYING_M) {
    why.push(`This is low-lying ground, within about ${f.handM < 0.5 ? "half a metre" : "a metre"} of the nearest stream's level. Water also collects here after heavy local rain or when streams cannot drain into a high river, so some past flooding here may have been waterlogging rather than the river overflowing.`);
  }
  return { head, why, f };
}

// ------------------------------------------------------------------ panel
function select(lat, lon, label) {
  const cell = cellAt(lat, lon);
  if (marker) marker.remove();
  marker = L.marker([lat, lon]).addTo(map);
  history.replaceState(null, "", `#${lat.toFixed(5)},${lon.toFixed(5)}`);
  if (!cell) {
    selCell = null;
    showDetail(`<h2>${esc(label || "Selected place")}</h2><p>This place is outside the area covered so far (Majuli, Lakhimpur and Dhemaji, outlined on the map; not Jonai or the foothills).</p>`);
    return;
  }
  selCell = { ...cell, label };
  renderDetail(selCell);
}

function showDetail(html) {
  const el = $("detail"); el.innerHTML = html; el.classList.remove("hidden");
  if (matchMedia("(max-width: 860px)").matches) el.scrollIntoView({ block: "nearest" }); else $("panel").scrollTop = 0;
}

function renderDetail(cell) {
  const e = explain(cell);
  const where = e.f && e.f.circle ? e.f.circle.name : "";
  const title = cell.label ? esc(cell.label) : `${cell.lat.toFixed(4)}, ${cell.lon.toFixed(4)}`;
  const land = e.f && LAND[e.f.land] ? `${LAND[e.f.land]} · ` : "";
  let html = `<h2>${title}</h2><p class="muted">${land}${where ? esc(where) + " circle · " : ""}${cell.lat.toFixed(4)}, ${cell.lon.toFixed(4)}</p>`;
  html += `<p class="summary">${esc(e.head)}</p>`;
  if (e.why.length) html += `<h3>Why</h3><ul class="why">${e.why.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>`;
  const near = (D.facilities || []).map((f) => ({ f, d: km(cell.lat, cell.lon, f.lat, f.lon) }))
    .filter((x) => x.d <= 2).sort((a, b) => a.d - b.d).slice(0, 4);
  if (near.length) {
    html += `<h3>Schools and health centres within 2 km</h3><ul class="areas">${near.map(({ f, d }) => {
      const pk = Math.max(...f.chance.filter((v) => v !== null), 0);
      return `<li data-lat="${f.lat}" data-lon="${f.lon}" data-name="${esc(f.name)}"><span>${esc(f.name)} <span class="muted">· ${d.toFixed(1)} km</span></span><span>${chip(pk)} <span class="num">${pk}%</span></span></li>`;
    }).join("")}</ul><p class="muted" style="font-size:12px">Highest chance over the ${D.days.length} days, for the 240 m square the building is in.</p>`;
  }
  if (e.f && e.f.modelled) {
    html += `<h3>Chance of flooding, next ${D.days.length} days</h3><div class="chart" id="chart"></div>`;
    html += `<table class="daytab"><tbody>${D.days.map((d, i) => {
      const p = e.f.chances[i];
      return `<tr><td>${dayName(d)}</td><td>${chip(p)}</td><td class="num">${p === NO_DATA ? "–" : p + "%"}</td></tr>`;
    }).join("")}</tbody></table>`;
  }
  showDetail(html);
  $("detail").querySelectorAll(".areas li[data-lat]").forEach((li) => li.addEventListener("click", () =>
    select(+li.dataset.lat, +li.dataset.lon, li.dataset.name)));
  if (e.f && e.f.modelled) drawChart($("chart"), e.f.chances, e.f.peak);
}

function drawChart(el, vals, peak) {
  const W = 360, H = 130, padL = 26, padB = 20, padT = 16, n = vals.length;
  const bw = (W - padL) / n, inner = H - padB - padT;
  const y = (v) => padT + inner * (1 - v / 100);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily flood chance">`;
  for (const t of [0, 50, 100]) s += `<line class="${t ? "grid" : "base"}" x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text x="${padL - 4}" y="${y(t) + 4}" text-anchor="end">${t}%</text>`;
  vals.forEach((v, i) => {
    const p = v === NO_DATA ? 0 : v, x = padL + i * bw + 3, top = y(p), bh = y(0) - top;
    const r = Math.min(4, bh / 2, (bw - 6) / 2);
    // rounded top, square baseline
    s += `<path class="bar${i === selDay ? " sel" : ""}" data-i="${i}" d="M${x},${y(0)} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - 6 - r} Q${x + bw - 6},${top} ${x + bw - 6},${top + r} V${y(0)} Z"/>`;
    s += `<rect data-i="${i}" x="${padL + i * bw}" y="${padT}" width="${bw}" height="${inner}" fill="transparent"/>`;
    s += `<text x="${x + (bw - 6) / 2}" y="${H - 4}" text-anchor="middle">${dayName(D.days[i]).split(" ")[0]}</text>`;
    if (i === peak && p > 0) s += `<text class="val" x="${x + (bw - 6) / 2}" y="${top - 4}" text-anchor="middle">${p}%</text>`;
  });
  el.innerHTML = s + "</svg>";
  const tip = document.createElement("div"); tip.className = "tip hidden"; el.appendChild(tip);
  el.querySelectorAll("[data-i]").forEach((node) => {
    node.addEventListener("mousemove", (ev) => {
      const i = +node.dataset.i, v = vals[i], box = el.getBoundingClientRect();
      tip.innerHTML = `${dayName(D.days[i])}: <b>${v === NO_DATA ? "no data" : v + "%"}</b> · ${rating(v).label}`;
      tip.style.left = `${ev.clientX - box.left}px`; tip.style.top = `${ev.clientY - box.top}px`;
      tip.classList.remove("hidden");
    });
    node.addEventListener("mouseleave", () => tip.classList.add("hidden"));
    node.addEventListener("click", () => { selDay = +node.dataset.i; renderDays(); drawOverlay(); renderDetail(selCell); });
  });
}

function renderOverview() {
  const totals = D.days.map((_, i) => D.circles.reduce((s, c) => s + c.days[i].km2, 0));
  const pk = totals.indexOf(Math.max(...totals));
  const g = station(D.gauge), gNow = g.past[g.past.length - 1], gPeak = Math.max(...g.median), gd = g.median.indexOf(gPeak);
  let html = `<h2>Majuli · Lakhimpur · Dhemaji, next ${D.days.length} days</h2>`;
  if (totals[pk] < 5) {
    html += `<p class="summary">No significant flooding expected. The Brahmaputra at Neamatighat is at ${fmt(gNow)} m³/s and forecast to peak near ${fmt(gPeak)}${gPeak < FLOOD_START ? `, below the ~${fmt(FLOOD_START)} m³/s at which flooding around Majuli usually begins` : ""}.</p>`;
  } else {
    html += `<p class="summary">About ${fmt(totals[pk])} km² of land is expected under water at the peak, on ${dayName(D.days[pk], true)} (likely between ${fmt(totals[pk] * AREA_ERR[0])} and ${fmt(totals[pk] * AREA_ERR[1])} km²; past forecasts were off by up to about half or double). The Brahmaputra at Neamatighat goes from ${fmt(gNow)} to about ${fmt(gPeak)} m³/s by ${dayName(D.days[gd])}${gPeak >= g.high_q ? ", above its usual monsoon high of " + fmt(g.high_q) : ""}.</p>`;
    const ar = areaRain(pk);
    if (ar !== null && ar >= D.rain.heavy_mm) html += `<p>Heavy local rain ${rainVerb()} as well: about ${fmt(ar)} mm on average over the ${D.rain.days} days to ${dayName(D.days[pk])}. Rain is shown for context; the flood chances are based on river flow.</p>`;
    const ups = drivers(gd);
    if (ups.length) html += `<ul class="why">${ups.slice(0, 3).map((u) => `<li>${esc(cap(RIVER[u.s.name] || u.s.name))}: ${fmt(u.now)} → ${fmt(u.top)} m³/s by ${dayName(D.days[u.d])}${u.aboveHigh ? " (above its usual monsoon high)" : ""}</li>`).join("")}</ul>`;
  }
  const areas = D.circles.map((c) => ({ c, km2: c.days[pk].km2, farm: c.days[pk].farm_km2 || 0, people: c.days[pk].people,
    road: c.days[pk].road_km || 0, main: c.days[pk].main_road_km || 0 }))
    .filter((a) => a.km2 >= 1).sort((a, b) => b.km2 - a.km2).slice(0, 10);
  if (areas.length) {
    html += `<h3>Areas to watch on ${dayName(D.days[pk])}</h3><ul class="areas">${areas.map((a) =>
      `<li data-id="${a.c.id}"><span>${esc(a.c.name)}</span><span class="num">~${fmt(a.km2)} km² (${fmt(a.farm)} farmland)${a.road >= 1 ? `<br>~${fmt(a.road)} km of road${a.main >= 0.5 ? `, ${fmt(a.main)} main road` : ""}` : ""}${a.people ? `<br>${fmt(a.people)} people where chance ≥ ${Math.round(D.at_risk_p * 100)}%` : ""}</span></li>`).join("")}</ul>`;
    html += `<p class="muted" style="font-size:12px">Expected flooded land per revenue circle, and how much of it is farmland (ESA WorldCover). Villages usually sit on slightly higher ground than the land that floods first, so the people count is low even when fields and roads go under.</p>`;
  }
  const fac = (D.facilities || []).filter((f) => f.chance[pk] !== null && f.chance[pk] >= 30)
    .sort((a, b) => b.chance[pk] - a.chance[pk]);
  if (fac.length) {
    html += `<h3>Schools and health centres at risk on ${dayName(D.days[pk])}</h3><ul class="areas">${fac.slice(0, 12).map((f) =>
      `<li data-lat="${f.lat}" data-lon="${f.lon}" data-name="${esc(f.name)}"><span>${esc(f.name)} <span class="muted">· ${f.kind === "school" ? "school" : "health"}</span></span><span>${chip(f.chance[pk])} <span class="num">${f.chance[pk]}%</span></span></li>`).join("")}</ul>`;
    html += `<p class="muted" style="font-size:12px">From OpenStreetMap, which lists only some of the area's schools and clinics.</p>`;
  }
  html += `<p class="muted" style="font-size:13px">Search a place, paste coordinates or a Google Maps link, use ◎ for your location, or tap the map.</p>`;
  $("overview").innerHTML = html;
  $("overview").querySelectorAll(".areas li[data-id]").forEach((li) => li.addEventListener("click", () => zoomCircle(+li.dataset.id)));
  $("overview").querySelectorAll(".areas li[data-lat]").forEach((li) => li.addEventListener("click", () => {
    map.setView([+li.dataset.lat, +li.dataset.lon], 14); select(+li.dataset.lat, +li.dataset.lon, li.dataset.name);
  }));
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function zoomCircle(id) {
  let s = Infinity, n = -Infinity, w = Infinity, e = -Infinity;
  for (let i = 0; i < D.n; i++) {
    if (G.circle[i] !== id) continue;
    const r = Math.floor(i / D.w), c = i % D.w;
    const lat = D.N - (r + 0.5) * (D.N - D.S) / D.h, lon = D.W + (c + 0.5) * (D.E - D.W) / D.w;
    s = Math.min(s, lat); n = Math.max(n, lat); w = Math.min(w, lon); e = Math.max(e, lon);
  }
  if (s < Infinity) map.fitBounds([[s, w], [n, e]], { padding: [20, 20] });
}

// ------------------------------------------------------------------ search
function parseCoords(text) {
  const t = text.trim();
  const pats = [
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,                          // Google place pin
    /[?&](?:q|query|ll|destination|center)=(-?\d+\.?\d*)(?:,|%2C)\s*(-?\d+\.?\d*)/i,
    /@(-?\d+\.\d+),(-?\d+\.\d+)/,                              // Google map centre
    /^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/,         // "26.95, 94.17"
  ];
  for (const p of pats) {
    const m = t.match(p);
    if (m) {
      const lat = parseFloat(m[1]), lon = parseFloat(m[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
    }
  }
  return null;
}

async function search(text) {
  if (!text.trim()) return;
  if (/goo\.gl|maps\.app\.goo/i.test(text)) {
    showDetail(`<h2>Short Google Maps link</h2><p>Short links can't be read here. Open the link, then copy the full address from the browser's address bar (it contains the coordinates) and paste that instead.</p>`);
    return;
  }
  const c = parseCoords(text);
  if (c) { map.setView([c.lat, c.lon], Math.max(map.getZoom(), 12)); select(c.lat, c.lon); return; }
  try {
    const res = await SITE.geocode(text, [D.S, D.W, D.N, D.E]);
    if (!res.length) { showDetail(`<h2>Not found</h2><p>No place called “${esc(text)}” was found. Try a nearby town or paste coordinates.</p>`); return; }
    const inside = res.find((r) => cellAt(+r.lat, +r.lon)) || res[0];
    map.setView([+inside.lat, +inside.lon], 13);
    select(+inside.lat, +inside.lon, inside.display_name.split(",").slice(0, 2).join(","));
  } catch (e) {
    showDetail(`<h2>Search unavailable</h2><p>The place search could not be reached. Paste coordinates instead.</p>`);
  }
}

function readHash() {
  const c = parseCoords(decodeURIComponent(location.hash.slice(1)));
  if (c) { map.setView([c.lat, c.lon], 12); select(c.lat, c.lon); }
}

$("search").addEventListener("submit", (e) => { e.preventDefault(); search($("q").value); });
$("locate").addEventListener("click", () => {
  if (!navigator.geolocation) return showDetail("<p>This browser cannot share its location.</p>");
  navigator.geolocation.getCurrentPosition(
    (p) => { map.setView([p.coords.latitude, p.coords.longitude], 13); select(p.coords.latitude, p.coords.longitude, "Your location"); },
    () => showDetail("<h2>Location not shared</h2><p>Allow location access, or search a place instead.</p>"),
    { enableHighAccuracy: true, timeout: 10000 },
  );
});

init();
