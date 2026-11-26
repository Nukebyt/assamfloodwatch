/* Shared by the three pages: background maps, how old the river forecast is, place search,
 * and page links that keep ?aoi=. Loaded before each page's own script. */
"use strict";

const SITE = (() => {
  const OSM = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

  // Background maps usable on a small, non-commercial public site without an account:
  // OpenStreetMap's own tiles (tile usage policy: attribution, a referrer, light use; greyed with
  // CSS) and EOX Sentinel-2 cloudless (CC BY-NC-SA 4.0). Only for orientation; the flood squares
  // come from the radar history. If traffic grows, move the map to a keyed provider (Stadia, MapTiler).
  function baseLayers({ colour = false } = {}) {
    const osm = (cls) => L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: OSM, ...(cls ? { className: cls } : {}),
    });
    const layers = { [colour ? "Grey map" : "Map"]: osm("basemap") };
    if (colour) layers["Colour map"] = osm();
    layers["Satellite photo"] = L.tileLayer(
      "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/{z}/{y}/{x}.jpg", {
        maxZoom: 19, maxNativeZoom: 17,
        attribution: '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by EOX IT Services GmbH '
          + "(contains modified Copernicus Sentinel data 2023)",
      });
    return layers;
  }

  const narrow = () => matchMedia("(max-width: 700px)").matches;

  // Whole days from `iso` (YYYY-MM-DD) to today, in the viewer's time zone.
  function ageDays(iso) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((today - new Date(iso + "T00:00:00")) / 864e5);
  }

  // How current a live outlook is: "fresh" (issued today or yesterday), "old" (some forecast days
  // are still ahead) or "expired" (every forecast day has passed). Past floods are "past".
  function forecastAge(o) {
    if (!o || o.mode !== "live") return { state: "past", days: null };
    const days = ageDays(o.issued);
    if (days <= 1) return { state: "fresh", days };
    const last = o.days[o.days.length - 1];
    return { state: ageDays(last) > 0 ? "expired" : "old", days };
  }

  // Place search with OpenStreetMap Nominatim: at most one request a second (their usage policy),
  // only when the visitor submits, and answers are remembered for the visit.
  const cache = new Map();
  let last = 0;
  async function geocode(text, [S, W, N, E]) {
    const key = text.trim().toLowerCase();
    if (cache.has(key)) return cache.get(key);
    const wait = last + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=in"
      + `&q=${encodeURIComponent(text)}&viewbox=${W},${N},${E},${S}`;
    const res = await (await fetch(url, { headers: { "Accept-Language": "en" } })).json();
    cache.set(key, res);
    return res;
  }

  // Evidence tiles may be gzip-compressed (the deployed site) or plain (local build).
  async function maybeGunzip(buf) {
    const b = new Uint8Array(buf);
    if (b.length < 2 || b[0] !== 0x1f || b[1] !== 0x8b) return buf;
    if (typeof DecompressionStream === "undefined") return null; // very old browser: no evidence list
    const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(s).arrayBuffer();
  }

  // Keep ?aoi=… on the links between the three pages.
  document.addEventListener("DOMContentLoaded", () => {
    const aoi = new URLSearchParams(location.search).get("aoi");
    if (!aoi) return;
    document.querySelectorAll("nav.pages a").forEach((a) => {
      const u = new URL(a.getAttribute("href"), location.href);
      u.searchParams.set("aoi", aoi);
      a.href = u.pathname + u.search;
    });
  });

  return { baseLayers, narrow, ageDays, forecastAge, geocode, maybeGunzip };
})();
