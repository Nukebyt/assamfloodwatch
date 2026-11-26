/* River flow and floods: reads data/rivers_<aoi>.json (`python -m brahmaputra_sar.rivers <aoi>`).
 * Every number and sentence is built from that file; nothing is invented. */
"use strict";

const AOI = new URLSearchParams(location.search).get("aoi") || "pilot";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Math.round(n).toLocaleString("en-IN");
const day = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const Q = "m³/s";

let R = null;   // the data
let cur = 0;    // selected gauge index

async function init() {
  try {
    R = await (await fetch(`data/rivers_${AOI}.json`, { cache: "no-store" })).json();
  } catch (e) {
    $("built").textContent = "Could not load the river data.";
    return;
  }
  $("built").textContent = `${R.passes_used} satellite passes, ${R.first_pass.slice(0, 4)}–${R.last_pass.slice(0, 4)}, against the daily river flow`;
  $("flowUntil").textContent = day(R.flow_until);
  const want = decodeURIComponent(location.hash.slice(1));
  const i = R.gauges.findIndex((g) => g.name === want);
  cur = i >= 0 ? i : 0;
  renderAll();
}

function select(i) {
  cur = i;
  history.replaceState(null, "", `${location.search}#${encodeURIComponent(R.gauges[i].name)}`);
  renderAll();
}

function renderAll() {
  const g = R.gauges[cur];
  renderTabs();
  renderHeadline(g);
  renderBands(g);
  renderScatter(g);
  renderGaugeTable();
  renderFloods(g);
  renderCwc(g);
}

function renderTabs() {
  $("gauges").innerHTML = R.gauges.map((g, i) =>
    `<button type="button" role="tab" aria-selected="${i === cur}" data-i="${i}">${esc(g.name)}<small>${esc(g.river)}</small></button>`).join("");
  $("gauges").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => select(+b.dataset.i)));
}

// ------------------------------------------------------------------ headline
function renderHeadline(g) {
  const area = "Majuli, Lakhimpur and Dhemaji";
  if (!g.usual_start) {
    $("headline").innerHTML = `<h2>${esc(cap(g.label))}</h2><p>The satellite record shows no clear link between the flow at this gauge and flooding in ${area}.</p>`;
    return;
  }
  $("headline").innerHTML = `
    <h2>${esc(cap(g.label))}</h2>
    <p class="big">Floods in ${area} generally begin when the river flow here is above about
      <strong>${fmt(g.usual_start)} ${Q}</strong>.</p>
    <ul class="why">
      <li>Below about <strong>${fmt(g.first_signs)} ${Q}</strong> flooding was rare: it was seen on about 1 satellite pass in 10.</li>
      <li>From about <strong>${fmt(g.usual_start)} ${Q}</strong> flooding was seen on about half of the passes.</li>
      <li>Above about <strong>${fmt(g.nearly_always)} ${Q}</strong> flooding was seen on about 9 passes in 10.</li>
      <li>For comparison, the average flow here over these years is about ${fmt(g.mean_q)} ${Q}.</li>
    </ul>
    <p class="muted small">Based on ${R.passes_used} satellite passes from ${day(R.first_pass)} to ${day(R.last_pass)};
      flooding of ${R.flood_km2} km² or more was seen on ${R.passes_flooded} of them. This is a rule of thumb for the whole area
      together, not a warning. For your own village see <a href="./">My place</a>.</p>`;
}

// ------------------------------------------------------------------ bands (one row each, readable on a phone)
function renderBands(g) {
  $("bandsNote").textContent = `The satellite passes were sorted by the river flow on the day and split into ${g.bands.length} equal groups. ` +
    `Each bar is the share of passes in that group that saw flooding.`;
  $("bands").innerHTML = g.bands.map((b) => {
    const pct = Math.round(b.share * 100);
    return `<div class="bandrow${b.share >= 0.5 ? " high" : ""}">
      <div class="lab">${fmt(b.lo)} – ${fmt(b.hi)} ${Q}<small>${b.n} passes · typical ${b.median_km2 >= 1 ? `${fmt(b.median_km2)} km² under water` : "no flooding"}</small></div>
      <div class="track" role="img" aria-label="${pct}% of passes saw flooding"><div class="fill" style="width:${Math.max(pct, b.share > 0 ? 1.5 : 0)}%"></div></div>
      <div class="pct">${pct}%</div></div>`;
  }).join("");
}

// ------------------------------------------------------------------ scatter: every pass
function niceTicks(lo, hi) {
  const out = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) {
    for (const m of [1, 2, 5]) {
      const v = m * 10 ** e;
      if (v >= lo && v <= hi) out.push(v);
    }
  }
  return out;
}

function renderScatter(g) {
  const W = 440, H = 310, padL = 40, padR = 12, padT = 48, padB = 34;
  const pts = R.passes.map((r) => ({ d: r[0], km2: r[1], q: r[2 + cur] })).filter((p) => p.q > 0);
  const lo = Math.min(...pts.map((p) => p.q)) * 0.92, hi = Math.max(...pts.map((p) => p.q)) * 1.08;
  const x = (q) => padL + (W - padL - padR) * (Math.log(q) - Math.log(lo)) / (Math.log(hi) - Math.log(lo));
  const YMAX = Math.log10(1001);
  const y = (v) => padT + (H - padT - padB) * (1 - Math.log10(1 + v) / YMAX);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Flooded area on each satellite pass against river flow at ${esc(g.name)}">`;
  for (const v of [0, 10, 100, 1000]) {
    s += `<line class="${v ? "grid" : "base"}" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/><text x="${padL - 5}" y="${y(v) + 4}" text-anchor="end">${v ? fmt(v) : "0"}</text>`;
  }
  s += `<text x="4" y="${padT - 10}" text-anchor="start">km² under water</text>`;
  for (const t of niceTicks(lo, hi)) {
    s += `<line class="tick" x1="${x(t)}" x2="${x(t)}" y1="${y(0)}" y2="${y(0) + 4}"/><text x="${x(t)}" y="${H - 14}" text-anchor="middle">${fmt(t)}</text>`;
  }
  s += `<text x="${(padL + W - padR) / 2}" y="${H - 1}" text-anchor="middle">river flow, ${Q} (log scale)</text>`;
  s += `<line class="thr" x1="${padL}" x2="${W - padR}" y1="${y(R.flood_km2)}" y2="${y(R.flood_km2)}"/>`;
  s += `<text class="thrlab" x="${padL + 4}" y="${y(R.flood_km2) - 4}" text-anchor="start">${R.flood_km2} km²: counted as flooding</text>`;
  [["first signs", g.first_signs], ["usual start", g.usual_start], ["nearly always", g.nearly_always]].forEach(([name, v], k) => {
    if (!v) return;
    s += `<line class="vline" x1="${x(v)}" x2="${x(v)}" y1="${padT - 34 + k * 12}" y2="${y(0)}"/>` +
      `<text class="vlab" x="${x(v) + 4}" y="${padT - 25 + k * 12}">${name} · ${fmt(v)}</text>`;
  });
  for (const p of pts) {
    const flooded = p.km2 >= R.flood_km2;
    s += `<circle class="dot${flooded ? " fl" : ""}" cx="${x(p.q).toFixed(1)}" cy="${y(p.km2).toFixed(1)}" r="3.3"/>`;
  }
  s += "</svg>";
  const el = $("scatter");
  el.innerHTML = s + `<div class="tip hidden"></div>`;
  $("scatterNote").textContent = `Each dot is one satellite pass: the river flow that day (across) and how much land was under water (up). ` +
    `Filled dots saw flooding of ${R.flood_km2} km² or more. Dashed lines mark where flooding became likely.`;

  const svg = el.querySelector("svg"), tip = el.querySelector(".tip");
  const show = (ev) => {
    const box = svg.getBoundingClientRect(), k = W / box.width;
    const mx = (ev.clientX - box.left) * k, my = (ev.clientY - box.top) * k;
    let best = null, bd = 12 * 12;
    for (const p of pts) {
      const d = (x(p.q) - mx) ** 2 + (y(p.km2) - my) ** 2;
      if (d < bd) { bd = d; best = p; }
    }
    if (!best) { tip.classList.add("hidden"); return; }
    const eb = el.getBoundingClientRect();
    tip.innerHTML = `${day(best.d)}: <b>${fmt(best.q)} ${Q}</b> · ${best.km2 >= 1 ? `${fmt(best.km2)} km² under water` : "no flooding"}`;
    tip.style.left = `${ev.clientX - eb.left}px`;
    tip.style.top = `${ev.clientY - eb.top}px`;
    tip.classList.remove("hidden");
  };
  svg.addEventListener("pointermove", show);
  svg.addEventListener("pointerdown", show);
  svg.addEventListener("pointerleave", () => tip.classList.add("hidden"));
}

// ------------------------------------------------------------------ tables
function renderGaugeTable() {
  $("gaugeTable").innerHTML = `<thead><tr><th>Gauge</th><th class="num">Average flow</th><th class="num">First signs</th><th class="num">Usual start</th><th class="num">Nearly always</th></tr></thead><tbody>` +
    R.gauges.map((g, i) => `<tr data-i="${i}" class="${i === cur ? "cur" : ""}" tabindex="0">` +
      `<td>${esc(g.name)}<small>${esc(g.river)}</small></td><td class="num">${fmt(g.mean_q)}</td>` +
      `<td class="num">${g.first_signs ? fmt(g.first_signs) : "–"}</td><td class="num strong">${g.usual_start ? fmt(g.usual_start) : "–"}</td>` +
      `<td class="num">${g.nearly_always ? fmt(g.nearly_always) : "–"}</td></tr>`).join("") + `</tbody>`;
  $("gaugeTable").querySelectorAll("tbody tr").forEach((tr) => {
    tr.addEventListener("click", () => select(+tr.dataset.i));
    tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(+tr.dataset.i); } });
  });
}

function renderFloods(g) {
  const gi = R.gauge_order.indexOf(g.name);
  $("floodTable").innerHTML = `<thead><tr><th>Satellite pass</th><th class="num">Land under water</th><th class="num">Flow at ${esc(g.name)}</th><th class="num">Against usual start</th></tr></thead><tbody>` +
    R.floods.map((f) => {
      const q = f.q[R.gauge_order[gi]];
      return `<tr><td>${day(f.date)}</td><td class="num">${fmt(f.km2)} km²</td><td class="num">${fmt(q)} ${Q}</td>` +
        `<td class="num">${g.usual_start ? `${(q / g.usual_start).toFixed(1)}×` : "–"}</td></tr>`;
    }).join("") + `</tbody>`;
}

function renderCwc(g) {
  const c = g.cwc;
  let s = `<h2>CWC levels at ${esc(g.name)}</h2><ul class="why">` +
    `<li>Warning level <strong>${c.warning_m} m</strong>, danger level <strong>${c.danger_m} m</strong> (above sea level, as listed by the Central Water Commission).</li>` +
    `<li>Highest flood level on record: <strong>${c.hfl_m} m</strong>${c.hfl_date ? `, on ${day(c.hfl_date)}` : ""}.</li>`;
  if (c.hfl_model_q) {
    s += `<li>On that day the river model had about <strong>${fmt(c.hfl_model_q)} ${Q}</strong> at this gauge${g.usual_start ? `, ${(c.hfl_model_q / g.usual_start).toFixed(1)} times the usual start of flooding` : ""}.</li>`;
  } else {
    s += `<li>That was before our flow record begins (${R.first_pass.slice(0, 4)}), so it cannot be linked to a flow.</li>`;
  }
  s += `</ul><p class="muted small">Water level and river flow are different measures, and we have no way to turn one into the other, so the warning and
    danger levels are not marked on the charts above. For today's levels use <a href="https://ffs.india-water.gov.in" target="_blank" rel="noopener">CWC</a>.</p>`;
  $("cwc").innerHTML = s;
}

init();
