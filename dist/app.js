/* Globe Study — a MapLibre v5 globe with independently toggleable
   geography layers, backed by a single offline PMTiles archive. */
(async () => {
'use strict';

const BASE = new URL('.', location.href).href;
const DATA_URL = BASE + 'data/world.pmtiles';
const SAT_URL  = BASE + 'data/basemap.pmtiles';
const TILES    = 'pmtiles://' + DATA_URL;
const SAT_TILES = 'pmtiles://' + SAT_URL;

/* Live high-resolution imagery: EOX Sentinel-2 cloudless, capped at tile
   zoom 11 (~76 m/px at the equator). It streams over the network and is drawn on top
   of the bundled Blue Marble, so offline the Blue Marble still shows through.
   Raise HIRES_MAXZ to 13 for sharper close-ups — EOX serves deeper levels. */
const HIRES_HOST  = 'tiles.maps.eox.at';
const HIRES_TILES = 'https://' + HIRES_HOST +
  '/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg';
const HIRES_MAXZ  = 11;
/* MapLibre requests 256px raster tiles one level above the map zoom, so
   map zoom 10 shows z11 tiles at native size; 11 allows a 2x magnify. */
const SAT_MAX_VIEW_ZOOM   = HIRES_MAXZ;
const STUDY_MAX_VIEW_ZOOM = 9;

/* ------------------------------------------------------------------ *
 * palette
 * ------------------------------------------------------------------ */
const C = {
  ocean:    '#061525',
  land:     '#3b5170',
  landEdge: '#54719a',
  border:   '#bcd2ee',
  province: '#8098ba',
  label:    '#ffffff',
  labelSub: '#c3d2e8',
  city:     '#ffc861',
  cityLbl:  '#ffe2ab',
  halo:     '#08131f',
  pick:     '#6fd3ff',
  miss:     '#ff6b6b',
  hitGood:  '#57d98b'
};

/* ------------------------------------------------------------------ *
 * style
 * ------------------------------------------------------------------ */
const style = {
  version: 8,
  name: 'Globe Study',
  projection: { type: 'globe' },
  glyphs: BASE + 'fonts/{fontstack}/{range}.pbf',
  sources: {
    ne: {
      type: 'vector',
      url: TILES,
      attribution: '<a href="https://www.naturalearthdata.com/">Natural Earth</a>'
    },
    sat: {
      type: 'raster',
      url: SAT_TILES,
      tileSize: 256,
      attribution: '<a href="https://visibleearth.nasa.gov/collection/1484/blue-marble">NASA Blue Marble</a>'
    },
    'quiz-marks': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    hires: {
      type: 'raster',
      tiles: [HIRES_TILES],
      tileSize: 256,
      minzoom: 0,
      maxzoom: HIRES_MAXZ,
      attribution: '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by ' +
        '<a href="https://eox.at">EOX IT Services GmbH</a> ' +
        '(contains modified Copernicus Sentinel data 2024)'
    }
  },
  sky: {
    'sky-color': '#0a1526',
    'sky-horizon-blend': 0.6,
    'horizon-color': '#3d6f9e',
    'horizon-fog-blend': 0.6,
    'fog-color': '#0b1d33',
    'fog-ground-blend': 0.85,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.9, 4, 0.5, 6, 0]
  },
  layers: [
    { id: 'ocean', type: 'background', paint: { 'background-color': C.ocean } },

    { id: 'land', type: 'fill', source: 'ne', 'source-layer': 'land',
      paint: { 'fill-color': C.land, 'fill-outline-color': C.landEdge } },

    { id: 'lakes', type: 'fill', source: 'ne', 'source-layer': 'lakes', minzoom: 2,
      paint: { 'fill-color': C.ocean } },

    /* Imagery sits ON TOP of the flat cartography, not instead of it, so
       fading its opacity at high zoom reveals the clean map underneath.
       Brightness and saturation are pulled down a little so white labels
       stay readable over snow, desert and cloud. */
    { id: 'satellite', type: 'raster', source: 'sat',
      layout: { visibility: 'none' },
      paint: {
        'raster-opacity': 1,
        'raster-brightness-max': 0.93,
        'raster-saturation': -0.06,
        'raster-contrast': 0.04,
        'raster-fade-duration': 250
      } },

    /* Sentinel-2 over the Blue Marble. Where a tile has not arrived (or the
       device is offline and it was never cached) this layer is simply empty
       there, and the bundled imagery / study map underneath shows instead. */
    { id: 'satellite-hires', type: 'raster', source: 'hires',
      layout: { visibility: 'none' },
      paint: {
        'raster-opacity': 1,
        'raster-brightness-max': 0.93,
        'raster-saturation': -0.06,
        'raster-contrast': 0.04,
        'raster-fade-duration': 250
      } },

    /* invisible hit-test surfaces (kept renderable so queryRenderedFeatures sees them) */
    { id: 'hit-countries', type: 'fill', source: 'ne', 'source-layer': 'countries',
      paint: { 'fill-color': '#000', 'fill-opacity': 0 } },
    { id: 'hit-provinces', type: 'fill', source: 'ne', 'source-layer': 'provinces', minzoom: 2,
      paint: { 'fill-color': '#000', 'fill-opacity': 0 } },

    /* selection highlights */
    { id: 'sel-country', type: 'fill', source: 'ne', 'source-layer': 'countries',
      filter: false,
      paint: { 'fill-color': C.pick, 'fill-opacity': 0.28 } },
    { id: 'sel-province', type: 'fill', source: 'ne', 'source-layer': 'provinces', minzoom: 2,
      filter: false,
      paint: { 'fill-color': C.pick, 'fill-opacity': 0.34 } },

    /* quiz: the shape you tapped when it was the wrong one */
    { id: 'quiz-miss-country', type: 'fill', source: 'ne', 'source-layer': 'countries',
      filter: false,
      paint: { 'fill-color': C.miss, 'fill-opacity': 0.30 } },
    { id: 'quiz-miss-province', type: 'fill', source: 'ne', 'source-layer': 'provinces', minzoom: 2,
      filter: false,
      paint: { 'fill-color': C.miss, 'fill-opacity': 0.36 } },

    /* ---- toggle group: province borders ---- */
    { id: 'province-lines', type: 'line', source: 'ne', 'source-layer': 'province_lines', minzoom: 2,
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': C.province,
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 2, 0.45, 4, 0.95],
        'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.5, 5, 1.1, 8, 1.6],
        'line-dasharray': [3, 2]
      } },

    /* ---- toggle group: country borders ---- */
    { id: 'country-lines', type: 'line', source: 'ne', 'source-layer': 'country_lines',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': C.border,
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 0, 0.75, 4, 1],
        'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.5, 3, 1, 6, 1.8, 9, 2.6]
      } },

    /* ---- toggle group: province names (from z2.6) ---- */
    { id: 'province-labels', type: 'symbol', source: 'ne', 'source-layer': 'province_pts', minzoom: 2.6,
      layout: {
        visibility: 'none',
        'text-field': ['get', 'name'],
        'text-font': ['NotoSans-Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 2.6, 9.5, 5, 12, 8, 14],
        'text-max-width': 7,
        'text-padding': 3,
        'symbol-sort-key': ['get', 'rank']
      },
      paint: {
        'text-color': C.labelSub, 'text-halo-color': C.halo,
        'text-halo-width': 1.1, 'text-halo-blur': 0.4
      } },

    /* ---- toggle group: country names ---- */
    { id: 'country-labels', type: 'symbol', source: 'ne', 'source-layer': 'country_pts',
      filter: ['<=', ['get', 'rank'], ['step', ['zoom'], 3, 2, 5, 4, 7, 6, 10]],
      layout: {
        'text-field': ['get', 'name'],
        'text-font': ['NotoSans-Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'],
          0, ['case', ['<=', ['get', 'rank'], 2], 12, 10],
          4, ['case', ['<=', ['get', 'rank'], 2], 17, 14],
          8, 20],
        'text-max-width': 8,
        'text-padding': 4,
        'text-letter-spacing': 0.02,
        'symbol-sort-key': ['get', 'rank']
      },
      paint: {
        'text-color': C.label, 'text-halo-color': C.halo,
        'text-halo-width': 1.4, 'text-halo-blur': 0.5
      } },

    /* ---- toggle group: cities ---- */
    /* density is staged in the tiles themselves (per-feature minzoom), so no
       style filter is needed here — collision detection handles the rest */
    { id: 'city-dots', type: 'circle', source: 'ne', 'source-layer': 'cities',
      layout: { visibility: 'none' },
      paint: {
        'circle-color': C.city,
        'circle-radius': ['interpolate', ['linear'], ['zoom'],
          0, ['case', ['==', ['get', 'cap'], 1], 2.6, 1.8],
          6, ['case', ['==', ['get', 'cap'], 1], 5, 3.6]],
        'circle-stroke-color': C.halo,
        'circle-stroke-width': 1,
        'circle-opacity': 0.95
      } },
    { id: 'city-labels', type: 'symbol', source: 'ne', 'source-layer': 'cities', minzoom: 2.2,
      layout: {
        visibility: 'none',
        'text-field': ['get', 'name'],
        'text-font': ['NotoSans-Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 2.5, 10, 7, 13.5],
        'text-offset': [0, 0.85],
        'text-anchor': 'top',
        'text-padding': 3,
        'symbol-sort-key': ['get', 'rank']
      },
      paint: {
        'text-color': C.cityLbl, 'text-halo-color': C.halo,
        'text-halo-width': 1.2, 'text-halo-blur': 0.4
      } },

    /* ---- quiz marks for the city quizzes: your tap, the answer, and the
       great-circle between them. Held until your next tap. ---- */
    { id: 'quiz-line', type: 'line', source: 'quiz-marks',
      filter: ['==', ['get', 'kind'], 'line'],
      layout: { 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 2, 'line-opacity': 0.85, 'line-dasharray': [1.5, 1.5] } },
    { id: 'quiz-guess', type: 'circle', source: 'quiz-marks',
      filter: ['==', ['get', 'kind'], 'guess'],
      paint: { 'circle-radius': 6, 'circle-color': C.miss,
               'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } },
    { id: 'quiz-answer', type: 'circle', source: 'quiz-marks',
      filter: ['==', ['get', 'kind'], 'answer'],
      paint: { 'circle-radius': 7, 'circle-color': C.hitGood,
               'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } },
    { id: 'quiz-answer-label', type: 'symbol', source: 'quiz-marks',
      filter: ['==', ['get', 'kind'], 'answer'],
      layout: {
        'text-field': ['get', 'name'], 'text-font': ['NotoSans-Bold'], 'text-size': 14,
        'text-offset': [0, 1.0], 'text-anchor': 'top', 'text-allow-overlap': true, 'text-ignore-placement': true
      },
      paint: { 'text-color': '#ffffff', 'text-halo-color': '#000000', 'text-halo-width': 1.8 } }
  ]
};

/* which style layers each toolbar button controls */
const GROUPS = {
  borders:   ['country-lines'],
  countries: ['country-labels'],
  provinceBorders: ['province-lines'],
  provinces: ['province-labels'],
  cities:    ['city-dots', 'city-labels']
};
const DEFAULTS = { borders: true, countries: true, provinceBorders: false, provinces: false, cities: false };

/* ------------------------------------------------------------------ *
 * tiny persistence helper (localStorage may be unavailable/evicted)
 * ------------------------------------------------------------------ */
const store = (() => {
  let ok = true;
  try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); }
  catch (e) { ok = false; }
  const mem = {};
  return {
    get(k, d) {
      try { const v = ok ? localStorage.getItem(k) : mem[k];
            return v == null ? d : JSON.parse(v); } catch (e) { return d; }
    },
    set(k, v) {
      try { const s = JSON.stringify(v); if (ok) localStorage.setItem(k, s); else mem[k] = s; }
      catch (e) { /* ignore */ }
    }
  };
})();

const $ = (id) => document.getElementById(id);

/* ------------------------------------------------------------------ *
 * tile transport
 *
 * PMTiles normally reads the archive with HTTP range requests, which is
 * what makes a 12 MB file behave like a tile server. Some static hosts
 * ignore Range, or transparently compress the response so the byte
 * offsets no longer line up. Rather than fail with a blank globe, probe
 * once and fall back to pulling the archive down whole and serving it
 * from memory — slower to start, but it works anywhere.
 * ------------------------------------------------------------------ */
class BufferSource {
  constructor(url, buf) { this.url = url; this.buf = buf; }
  getKey() { return this.url; }
  async getBytes(offset, length) { return { data: this.buf.slice(offset, offset + length) }; }
}

function bootMessage(text) {
  const p = $('boot-msg');
  if (p) p.textContent = text;
}

async function rangeIsUsable(url) {
  try {
    const res = await fetch(url, { headers: { Range: 'bytes=0-15' } });
    if (res.status !== 206) return false;
    if (res.headers.get('content-encoding')) return false;   // ranges over compressed bytes
    const buf = await res.arrayBuffer();
    if (buf.byteLength !== 16) return false;
    const b = new Uint8Array(buf);
    return String.fromCharCode.apply(null, b.subarray(0, 7)) === 'PMTiles' && b[7] === 3;
  } catch (e) {
    return false;
  }
}

async function downloadWhole(url, label) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status + ' fetching ' + label);
  const total = Number(res.headers.get('content-length')) || 0;
  const mb = (n) => (n / 1048576).toFixed(1);
  if (!res.body || !res.body.getReader) return res.arrayBuffer();

  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    bootMessage(total ? `Loading ${label}… ${mb(got)} / ${mb(total)} MB`
                      : `Loading ${label}… ${mb(got)} MB`);
  }
  const buf = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  return buf.buffer;
}

const protocol = new pmtiles.Protocol();
maplibregl.addProtocol('pmtiles', protocol.tile);

/* Each archive is probed independently: the imagery basemap is optional, so
   a failure there must not take the whole map down with it. */
async function mount(url, label, required) {
  try {
    if (await rangeIsUsable(url)) return true;
    bootMessage(`Loading ${label}…`);
    protocol.add(new pmtiles.PMTiles(new BufferSource(url, await downloadWhole(url, label))));
    return true;
  } catch (err) {
    if (required) throw err;
    console.warn('[globe] ' + label + ' unavailable:', err.message || err);
    return false;
  }
}

let satelliteAvailable = false;
try {
  await mount(DATA_URL, 'map data', true);
  satelliteAvailable = await mount(SAT_URL, 'satellite imagery', false);
} catch (err) {
  const boot = $('boot');
  if (boot) {
    boot.innerHTML = '<div class="boot-inner boot-fail">' +
      '<p><b>The map data could not be loaded.</b></p>' +
      '<p>' + String(err.message || err) + '</p>' +
      '<p><a href="diag.html">Run diagnostics</a></p></div>';
  }
  return;
}

/* ------------------------------------------------------------------ *
 * map
 * ------------------------------------------------------------------ */
const saved = store.get('view', null);
const map = new maplibregl.Map({
  container: 'map',
  style,
  center: saved ? saved.center : [8, 26],
  zoom: saved ? saved.zoom : 1.3,
  minZoom: 0,
  // the ceiling depends on the basemap; start with the one the saved view needs
  maxZoom: store.get('basemap', 'study') === 'satellite' ? SAT_MAX_VIEW_ZOOM : STUDY_MAX_VIEW_ZOOM,
  pitch: 0,
  attributionControl: { compact: true },
  dragRotate: false,
  pitchWithRotate: false,
  touchPitch: false,
  maxTileCacheSize: 120,
  // keep the GPU honest on phones — a retina globe is a battery furnace
  pixelRatio: Math.min(window.devicePixelRatio || 1, 1.75)
});
map.touchZoomRotate.disableRotation();

const el = {
  boot: $('boot'), toolbar: $('toolbar'),
  info: $('info'), infoTitle: $('info-title'), infoSub: $('info-sub'), infoMeta: $('info-meta'),
  quiz: $('quiz'), quizTarget: $('quiz-target'), quizLabel: $('quiz-label'),
  quizFeedback: $('quiz-feedback'), quizStreak: $('quiz-streak'),
  quizSub: document.querySelector('.quiz-sub'),
  btnQuiz: $('btn-quiz'), btnHome: $('btn-home'), btnBasemap: $('btn-basemap'),
  quizMenu: $('quiz-menu'), quizStop: $('quiz-stop'),
  quizScoreLabel: $('quiz-score-label'), quizStats: $('quiz-stats'),
  hint: $('hint'), hintText: $('hint-text'), hintOk: $('hint-ok'),
  about: $('about'), btnAbout: $('btn-about'), aboutClose: $('about-close')
};

/* ------------------------------------------------------------------ *
 * layer toggles
 * ------------------------------------------------------------------ */
const state = store.get('layers', DEFAULTS);
/* before v5 one Provinces toggle drew lines and names together — keep a saved
   'on' looking the same by switching the new borders toggle on with it */
if (!('provinceBorders' in state)) state.provinceBorders = !!state.provinces;
for (const k in DEFAULTS) if (!(k in state)) state[k] = DEFAULTS[k];

/* ------------------------------------------------------------------ *
 * basemap: flat study cartography, or NASA imagery
 *
 * Over photography the vector work needs more contrast than it does over
 * a flat fill — brighter lines, heavier halos — so the switch adjusts
 * paint properties rather than just flipping layer visibility.
 * ------------------------------------------------------------------ */
let basemap = store.get('basemap', 'study');

/* imagery is usable if the bundled Blue Marble mounted, or the network is up
   for the Sentinel-2 stream (and anything already cached by the worker) */
const imageryAvailable = () => satelliteAvailable || navigator.onLine;

function applyBasemap() {
  const sat = imageryAvailable() && basemap === 'satellite';

  /* The bundled Blue Marble is a 4096px world texture: crisp on the globe,
     mush past about z5. So it fades out over z5–6.5. Online, the Sentinel-2
     layer above it carries the detail from there to z11; offline, the flat
     cartography — which stays mounted underneath — comes back instead. */
  map.setLayoutProperty('satellite', 'visibility', sat && satelliteAvailable ? 'visible' : 'none');
  map.setLayoutProperty('satellite-hires', 'visibility', sat ? 'visible' : 'none');
  const maxZ = sat ? SAT_MAX_VIEW_ZOOM : STUDY_MAX_VIEW_ZOOM;
  map.setMaxZoom(maxZ);
  // MapLibre 5.24 lowers the ceiling without pulling the current view back under it
  if (map.getZoom() > maxZ) map.easeTo({ zoom: maxZ, duration: 350 });
  map.setLayoutProperty('land', 'visibility', 'visible');
  map.setLayoutProperty('lakes', 'visibility', 'visible');
  map.setPaintProperty('satellite', 'raster-opacity',
    ['interpolate', ['linear'], ['zoom'], 0, 1, 5.5, 1, 6.5, 0]);

  map.setPaintProperty('country-lines', 'line-color', sat ? '#ffffff' : C.border);
  map.setPaintProperty('country-lines', 'line-opacity',
    sat ? ['interpolate', ['linear'], ['zoom'], 0, 0.85, 4, 1]
        : ['interpolate', ['linear'], ['zoom'], 0, 0.75, 4, 1]);
  map.setPaintProperty('country-lines', 'line-width',
    sat ? ['interpolate', ['linear'], ['zoom'], 0, 0.6, 3, 1.2, 6, 2, 9, 2.8]
        : ['interpolate', ['linear'], ['zoom'], 0, 0.5, 3, 1, 6, 1.8, 9, 2.6]);
  map.setPaintProperty('province-lines', 'line-color', sat ? '#eef3fa' : C.province);

  for (const id of ['country-labels', 'province-labels', 'city-labels']) {
    map.setPaintProperty(id, 'text-halo-color', sat ? '#000000' : C.halo);
  }
  map.setPaintProperty('country-labels', 'text-halo-width', sat ? 1.9 : 1.4);
  map.setPaintProperty('province-labels', 'text-halo-width', sat ? 1.6 : 1.1);
  map.setPaintProperty('province-labels', 'text-color', sat ? '#eaf0f9' : C.labelSub);
  map.setPaintProperty('city-labels', 'text-halo-width', sat ? 1.7 : 1.2);
  map.setPaintProperty('city-dots', 'circle-stroke-color', sat ? '#20160a' : C.halo);

  el.btnBasemap.setAttribute('aria-pressed', String(sat));
  el.btnBasemap.title = sat ? 'Switch to the study map' : 'Switch to satellite imagery';
}

/* every place a name is written — suppressed while quizzing so the answer
   cannot be read off the map, while borders and city dots stay as clues */
const QUIZ_HIDE = new Set(['country-labels', 'province-labels', 'city-labels']);

function applyLayer(key) {
  for (const id of GROUPS[key]) {
    const on = state[key] && !(quiz.on && QUIZ_HIDE.has(id));
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  }
  const btn = el.toolbar.querySelector(`[data-layer="${key}"]`);
  if (btn) btn.setAttribute('aria-pressed', String(!!state[key]));
}
function applyAll() { Object.keys(GROUPS).forEach(applyLayer); }

el.toolbar.addEventListener('click', (e) => {
  const btn = e.target.closest('.toggle');
  if (!btn) return;
  const key = btn.dataset.layer;
  state[key] = !state[key];
  store.set('layers', state);
  applyLayer(key);
  if (navigator.vibrate) navigator.vibrate(8);
});

/* ------------------------------------------------------------------ *
 * selection + info card
 * ------------------------------------------------------------------ */
const NONE = false;   // a filter that matches nothing

function clearSelection() {
  map.setFilter('sel-country', NONE);
  map.setFilter('sel-province', NONE);
  el.info.hidden = true;
}
$('info-close').addEventListener('click', clearSelection);

function fmtPop(n) {
  if (!n) return '';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M people';
  if (n >= 1e3) return Math.round(n / 1e3) + 'k people';
  return n + ' people';
}

function showInfo(title, sub, meta) {
  el.infoTitle.textContent = title;
  el.infoSub.textContent = sub || '';
  el.infoSub.style.display = sub ? '' : 'none';
  el.infoMeta.textContent = meta || '';
  el.infoMeta.style.display = meta ? '' : 'none';
  el.info.hidden = false;
}

function pick(pt) {
  const box = [[pt.x - 6, pt.y - 6], [pt.x + 6, pt.y + 6]];
  if (state.cities) {
    const c = map.queryRenderedFeatures(box, { layers: ['city-dots'] })[0];
    if (c) return { kind: 'city', p: c.properties };
  }
  if ((state.provinces || state.provinceBorders) && map.getZoom() >= 2.6) {
    const pr = map.queryRenderedFeatures(pt, { layers: ['hit-provinces'] })[0];
    if (pr) return { kind: 'province', p: pr.properties };
  }
  const co = map.queryRenderedFeatures(pt, { layers: ['hit-countries'] })[0];
  return co ? { kind: 'country', p: co.properties } : null;
}

map.on('click', (e) => {
  /* a tap that dismisses the quiz picker must not also answer or select —
     the document-level close can run just before this handler does */
  if (!el.quizMenu.hidden || performance.now() - menuClosedAt < 500) return closeQuizMenu();
  if (quiz.on) return quiz.answer(e);
  const hit = pick(e.point);
  if (!hit) return clearSelection();
  const p = hit.p;
  if (hit.kind === 'city') {
    map.setFilter('sel-province', NONE); map.setFilter('sel-country', NONE);
    showInfo(p.name, [p.adm1, p.adm0].filter(Boolean).join(', '),
             [p.cap === 1 ? 'Capital' : '', fmtPop(p.pop)].filter(Boolean).join(' · '));
  } else if (hit.kind === 'province') {
    map.setFilter('sel-province', ['all', ['==', ['get', 'name'], p.name], ['==', ['get', 'admin'], p.admin]]);
    map.setFilter('sel-country', NONE);
    showInfo(p.name, p.admin, [p.type, p.code].filter(Boolean).join(' · '));
  } else {
    map.setFilter('sel-country', ['==', ['get', 'name'], p.name]);
    map.setFilter('sel-province', NONE);
    showInfo(p.long || p.name, p.cont, p.iso || '');
  }
});

/* ------------------------------------------------------------------ *
 * quiz mode
 *
 * Four quiz types, picked from the menu under the Quiz button:
 *   countries — tap the named country (178 sovereign states); streak + accuracy
 *   islands   — the same, the 47 island countries only
 *   provinces — tap the named state/province of Brazil, China, India, Mexico
 *   cities    — tap where the city is, scored by distance
 *   russia    — the same, Russian cities only, region always in the prompt
 *
 * Whatever the type, the result of a tap (the correct shape or point, plus
 * what you actually tapped if it was wrong) stays on the map until your next
 * tap, so you can study it while the next prompt is already showing.
 * ------------------------------------------------------------------ */
const QUIZ_TYPES = {
  countries: { title: 'Countries', kind: 'region',
               desc: 'Every country, continuous — no limit' },
  islands:   { title: 'Islands', kind: 'region',
               desc: 'Island countries only, continuous' },
  cities:    { title: 'Cities', kind: 'point',
               desc: 'Tap where the city is, scored by distance' },
  provinces: { title: 'Provinces (BR/CN/IN/MX)', kind: 'region',
               desc: 'States & provinces of Brazil, China, India, Mexico' },
  russia:    { title: 'Russia', kind: 'point',
               desc: 'Russian cities with their region, scored by distance' }
};

/* Distance scoring modelled on MapTap's published anchors (maptap.gg):
   100 within 22 km, 0 beyond 16,250 km, 81 at 1,000 km. The curve between is
   fitted through those three points; MapTap does not publish its formula. */
function distanceScore(km) {
  if (km <= 22) return 100;
  if (km >= 16250) return 0;
  return Math.round(100 * (1 - Math.pow((km - 22) / 16228, 0.591)));
}

const RAD = Math.PI / 180;
function haversineKm(a, b) {
  const dLat = (b[1] - a[1]) * RAD, dLon = (b[0] - a[0]) * RAD;
  const h = Math.sin(dLat / 2) ** 2 +
            Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}
/* points along the great circle, so the guess→answer line follows the globe */
function greatCircle(a, b, n = 64) {
  const toV = ([lon, lat]) => [Math.cos(lat * RAD) * Math.cos(lon * RAD),
                               Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)];
  const A = toV(a), B = toV(b);
  const d = Math.acos(Math.max(-1, Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2])));
  if (d < 1e-6) return [a, b];
  const out = [];
  let prevLon = null;
  for (let i = 0; i <= n; i++) {
    const t = i / n, s1 = Math.sin((1 - t) * d) / Math.sin(d), s2 = Math.sin(t * d) / Math.sin(d);
    const v = [s1 * A[0] + s2 * B[0], s1 * A[1] + s2 * B[1], s1 * A[2] + s2 * B[2]];
    let lon = Math.atan2(v[1], v[0]) / RAD;
    const lat = Math.atan2(v[2], Math.hypot(v[0], v[1])) / RAD;
    if (prevLon !== null) {                       // keep it continuous across the antimeridian
      while (lon - prevLon > 180) lon -= 360;
      while (lon - prevLon < -180) lon += 360;
    }
    prevLon = lon;
    out.push([lon, lat]);
  }
  return out;
}
const fmtKm = (km) => km < 10 ? km.toFixed(1) + ' km' : Math.round(km).toLocaleString('en-US') + ' km';

/* question pools for cities / russia / provinces (built by build/make_quiz.py) */
let quizData = null;
async function loadQuizData() {
  if (quizData) return quizData;
  const res = await fetch(BASE + 'data/quiz.json');
  if (!res.ok) throw new Error('HTTP ' + res.status);
  quizData = await res.json();
  return quizData;
}
function provinceDisplay(name, admin) {
  if (!quizData) return name;
  if (admin === 'Mexico' && quizData.mexicoAliases[name]) return quizData.mexicoAliases[name];
  return quizData.provinceAliases[name] || name;
}

function setMarks(features) {
  quiz.marks = features;
  const src = map.getSource('quiz-marks');
  if (src) src.setData({ type: 'FeatureCollection', features });
}
function clearQuizMarks() {
  map.setFilter('sel-country', NONE);
  map.setFilter('sel-province', NONE);
  map.setFilter('quiz-miss-country', NONE);
  map.setFilter('quiz-miss-province', NONE);
  setMarks([]);
}
const provinceFilter = (name, admin) =>
  ['all', ['==', ['get', 'name'], name], ['==', ['get', 'admin'], admin]];

const quiz = {
  on: false, type: null, pool: [], bag: [], target: null, locked: false,
  right: 0, total: 0, points: 0, lastCountry: null, marks: [],

  /* per-type streaks survive restarts; countries keeps the old keys */
  key(k) { return this.type === 'countries' ? k : `quiz.${this.type}.${k}`; },
  get streak() { return store.get(this.key('streak'), 0); },
  set streak(v) { store.set(this.key('streak'), v); },
  get best() { return store.get(this.key('best'), 0); },
  set best(v) { store.set(this.key('best'), v); },

  async buildPool() {
    if (this.type === 'islands') {
      // the 47 island countries come from quiz.json (see build/make_quiz.py),
      // so the pool is complete wherever the map happens to be looking
      const d = await loadQuizData();
      this.pool = d.islands.map((c) => ({ name: c.m, prompt: c.n, cont: c.o, lngLat: [c.x, c.y] }));
      return;
    }
    if (this.type === 'countries') {
      // from quiz.json rather than the map tiles: the tiles only hold what is
      // currently loaded, so a quiz started zoomed in used to get a fraction
      // of the countries (34 at z4, 9 at z6)
      const d = await loadQuizData();
      this.pool = d.countries.map((c) => ({ name: c.m, prompt: c.n, cont: c.o, lngLat: [c.x, c.y] }));
      return;
    }
    const d = await loadQuizData();
    if (this.type === 'provinces') {
      this.pool = d.provinces.map((p) => ({ name: p.m, admin: p.a, prompt: p.n, sub: p.a,
                                            lngLat: [p.x, p.y] }));
    } else {
      const list = this.type === 'russia' ? d.russia : d.cities;
      this.pool = list.map((c) => ({
        name: c.n, lngLat: [c.x, c.y],
        prompt: [c.n, c.p, c.c].filter(Boolean).join(', ')
      }));
    }
  },

  /* shuffle-bag draw: every item once before any repeats */
  draw() {
    if (!this.bag.length) {
      this.bag = this.pool.slice();
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
      }
    }
    return this.bag.pop() || null;
  },

  async start(type) {
    closeQuizMenu();
    this.on = true;
    this.type = type;
    this.right = 0; this.total = 0; this.points = 0;
    this.bag = []; this.pool = []; this.target = null; this.lastCountry = null;
    el.btnQuiz.setAttribute('aria-pressed', 'true');
    el.btnQuiz.textContent = 'Quiz · ' + (type === 'provinces' ? 'Provinces' : QUIZ_TYPES[type].title);
    el.quiz.hidden = false;
    el.quiz.dataset.kind = QUIZ_TYPES[type].kind;
    el.quizLabel.textContent = QUIZ_TYPES[type].title;
    el.quizScoreLabel.textContent = QUIZ_TYPES[type].kind === 'point' ? 'avg pts' : 'streak';
    el.info.hidden = true;
    clearQuizMarks();
    applyAll();                                   // hides every name label while quizzing
    try {
      await this.buildPool();
    } catch (err) {
      el.quizTarget.textContent = '—';
      el.quizFeedback.textContent = 'Quiz data could not be loaded';
      return;
    }
    if (this.type !== type) return;               // switched again while loading
    this.next();
  },

  stop() {
    this.on = false;
    this.type = null;
    closeQuizMenu();
    el.btnQuiz.setAttribute('aria-pressed', 'false');
    el.btnQuiz.textContent = 'Quiz';
    el.quiz.hidden = true;
    clearQuizMarks();
    clearSelection();
    applyAll();
  },

  next() {
    if (!this.on) return;
    this.target = this.draw();
    this.locked = false;
    el.quizTarget.textContent = this.target ? this.target.prompt : '—';
    el.quizFeedback.textContent = this.type === 'provinces' && this.target
      ? `Somewhere in ${this.target.admin}` : 'Tap the globe';
    el.quizSub.className = 'quiz-row quiz-sub';
    if (this.type === 'provinces' && this.target) this.frameCountry(this.target.admin);
    this.render();
  },

  /* province quiz: provinces only exist in the tiles from z2, so bring the
     named country into view (the prompt already names it, so no clue given) */
  frameCountry(admin) {
    const b = quizData && quizData.countryBounds[admin];
    if (!b) return;
    const view = map.getBounds();
    const centre = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    if (admin === this.lastCountry && map.getZoom() >= 2.6 && view.contains(centre)) return;
    this.lastCountry = admin;
    const cam = map.cameraForBounds([[b[0], b[1]], [b[2], b[3]]],
      { padding: { top: 150, bottom: 110, left: 20, right: 20 }, maxZoom: 5.5 });
    if (!cam) return;
    // never below z2.7: on a narrow phone China/Brazil would otherwise frame
    // at ~z1.9, where the province shapes are not in the tiles yet
    map.easeTo({ center: cam.center, zoom: Math.max(2.7, cam.zoom), duration: 900 });
  },

  render() {
    if (QUIZ_TYPES[this.type] && QUIZ_TYPES[this.type].kind === 'point') {
      el.quizStreak.textContent = this.total ? Math.round(this.points / this.total) : '—';
      el.quizStats.textContent = this.total ? `${this.points.toLocaleString('en-US')} pts · ${this.total}` : '';
    } else {
      el.quizStreak.textContent = this.streak;
      el.quizStats.textContent = `${this.right}/${this.total}`;
    }
  },

  /* what was tapped, for the region quizzes */
  hitAt(pt) {
    const q = (where, layer) => map.queryRenderedFeatures(where, { layers: [layer] })[0];
    // a tap just off a small island (Maldives, Lakshadweep…) still counts:
    // if the exact point is sea, look within a finger-width box around it
    const near = [[pt.x - 9, pt.y - 9], [pt.x + 9, pt.y + 9]];
    const prov = q(pt, 'hit-provinces') || q(near, 'hit-provinces');
    const co = q(pt, 'hit-countries') || q(near, 'hit-countries');
    return { prov: prov && prov.properties, country: co && co.properties };
  },

  answer(e) {
    if (this.locked || !this.target) return;
    // the previous result stays up until this tap — now it goes
    clearQuizMarks();
    this.locked = true;
    this.total++;
    const kind = QUIZ_TYPES[this.type].kind;
    let delay;
    if (kind === 'point') delay = this.answerPoint(e.lngLat);
    else delay = this.type === 'provinces' ? this.answerProvince(e.point) : this.answerCountry(e.point);
    this.render();
    setTimeout(() => this.next(), delay);
  },

  answerCountry(pt) {
    const { country } = this.hitAt(pt);
    const guess = country && country.name;
    const ok = guess === this.target.name;
    map.setFilter('sel-country', ['==', ['get', 'name'], this.target.name]);
    if (ok) return this.markRight();
    if (guess) map.setFilter('quiz-miss-country', ['==', ['get', 'name'], guess]);
    this.markWrong(guess ? `That was ${country.long || guess}` : 'Missed — that is ocean');
    map.easeTo({ center: this.target.lngLat, duration: 900 });
    return 1900;
  },

  answerProvince(pt) {
    const { prov, country } = this.hitAt(pt);
    const t = this.target;
    map.setFilter('sel-province', provinceFilter(t.name, t.admin));
    if (prov && prov.name === t.name && prov.admin === t.admin) return this.markRight();
    let msg;
    if (prov) {
      map.setFilter('quiz-miss-province', provinceFilter(prov.name, prov.admin));
      const shown = provinceDisplay(prov.name, prov.admin);
      msg = prov.admin === t.admin ? `That was ${shown}` : `That was ${shown} (${prov.admin})`;
    } else if (country) {
      map.setFilter('quiz-miss-country', ['==', ['get', 'name'], country.name]);
      msg = `That was ${country.long || country.name}`;
    } else {
      msg = 'Missed — that is ocean';
    }
    this.markWrong(msg);
    map.easeTo({ center: t.lngLat, zoom: Math.max(map.getZoom(), 3.2), duration: 900 });
    return 1900;
  },

  answerPoint(lngLat) {
    const t = this.target;
    const guess = [lngLat.lng, lngLat.lat];
    const km = haversineKm(guess, t.lngLat);
    const pts = distanceScore(km);
    this.points += pts;
    if (pts >= 90) this.right++;
    setMarks([
      { type: 'Feature', properties: { kind: 'line' },
        geometry: { type: 'LineString', coordinates: greatCircle(guess, t.lngLat) } },
      { type: 'Feature', properties: { kind: 'guess' }, geometry: { type: 'Point', coordinates: guess } },
      { type: 'Feature', properties: { kind: 'answer', name: t.name },
        geometry: { type: 'Point', coordinates: t.lngLat } }
    ]);
    el.quizFeedback.textContent = `${fmtKm(km)} away · ${pts} pts`;
    el.quizSub.className = 'quiz-row quiz-sub ' + (pts >= 90 ? 'right' : pts >= 60 ? 'close' : 'wrong');
    this.showBoth(guess, t.lngLat, km);
    return 1500;
  },

  /* frame the guess and the answer together, never zooming in further */
  showBoth(a, b, km) {
    const c = map.getCanvas().getBoundingClientRect();
    const usable = Math.max(120, Math.min(c.width - 60, c.height - 300));
    // km across the screen at zoom z ≈ 40075 * width / (512 * 2^z)
    const fitZ = Math.log2((40075 * usable) / (512 * Math.max(km, 1) * 1.6));
    const z = Math.max(0.8, Math.min(map.getZoom(), fitZ));
    const line = greatCircle(a, b, 2);
    map.easeTo({ center: line[1], zoom: z, duration: 900 });
  },

  markRight() {
    this.right++;
    const s = this.streak + 1;
    this.streak = s;
    this.best = Math.max(this.best, s);
    el.quizFeedback.textContent = 'Correct';
    el.quizSub.className = 'quiz-row quiz-sub right';
    return 800;
  },
  markWrong(msg) {
    this.streak = 0;
    el.quizFeedback.textContent = msg;
    el.quizSub.className = 'quiz-row quiz-sub wrong';
  }
};

/* ---- the menu under the Quiz button ---- */
function openQuizMenu() {
  for (const b of el.quizMenu.querySelectorAll('[data-quiz]')) {
    b.setAttribute('aria-checked', String(quiz.on && quiz.type === b.dataset.quiz));
  }
  el.quizStop.hidden = !quiz.on;
  el.quizMenu.hidden = false;
  el.btnQuiz.setAttribute('aria-expanded', 'true');
}
let menuClosedAt = -1e9;
function closeQuizMenu() {
  if (!el.quizMenu.hidden) menuClosedAt = performance.now();
  el.quizMenu.hidden = true;
  el.btnQuiz.setAttribute('aria-expanded', 'false');
}
el.btnQuiz.addEventListener('click', (e) => {
  e.stopPropagation();
  el.quizMenu.hidden ? openQuizMenu() : closeQuizMenu();
});
el.quizMenu.addEventListener('click', (e) => {
  e.stopPropagation();
  const b = e.target.closest('[data-quiz]');
  if (b) { quiz.start(b.dataset.quiz); return; }
  if (e.target.closest('#quiz-stop')) quiz.stop();
});
document.addEventListener('click', () => { if (!el.quizMenu.hidden) closeQuizMenu(); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  closeQuizMenu();
  if (!el.about.hidden) closeAbout();
});

/* about / credits */
function openAbout() {
  closeQuizMenu();
  el.about.hidden = false;
  el.aboutClose.focus();
}
function closeAbout() {
  el.about.hidden = true;
  el.btnAbout.focus();
}
el.btnAbout.addEventListener('click', (e) => { e.stopPropagation(); openAbout(); });
el.aboutClose.addEventListener('click', closeAbout);
/* a tap on the dimmed backdrop (outside the card) closes it */
el.about.addEventListener('click', (e) => { e.stopPropagation(); if (e.target === el.about) closeAbout(); });
el.btnHome.addEventListener('click', () => {
  clearSelection();
  map.easeTo({ center: [8, 26], zoom: 1.3, duration: 700 });
});
el.btnBasemap.addEventListener('click', () => {
  basemap = basemap === 'satellite' ? 'study' : 'satellite';
  store.set('basemap', basemap);
  applyBasemap();
  if (navigator.vibrate) navigator.vibrate(8);
});

/* ------------------------------------------------------------------ *
 * lifecycle
 * ------------------------------------------------------------------ */
let mapReady = false;
map.on('load', () => {
  mapReady = true;
  el.btnBasemap.hidden = !imageryAvailable();
  applyBasemap();
  applyAll();
  el.boot.classList.add('gone');
  setTimeout(() => el.boot.remove(), 400);
  maybeHint();
});

map.on('moveend', () => {
  const c = map.getCenter();
  store.set('view', { center: [+c.lng.toFixed(3), +c.lat.toFixed(3)], zoom: +map.getZoom().toFixed(2) });
});

/* A missing Sentinel-2 tile is expected offline (or if EOX rate-limits) and
   is covered by the layers underneath, so it is a warning, not an error. */
let hiresWarned = false;
map.on('error', (e) => {
  if (!e || !e.error) return;
  if (e.sourceId === 'hires') {
    if (!hiresWarned) console.warn('[globe] high-res imagery tile unavailable:', e.error.message || e.error);
    hiresWarned = true;
    return;
  }
  console.error('[globe]', e.error.message || e.error);
});

/* Tiles that came back empty while offline stay empty in MapLibre's memory
   cache; on reconnect, re-request them so the detail fills back in. */
window.addEventListener('online', () => {
  hiresWarned = false;
  if (!mapReady) return;
  el.btnBasemap.hidden = false;
  applyBasemap();
  const src = map.getSource('hires');
  if (src && src.setTiles) src.setTiles([HIRES_TILES]);
});

/* first-run install nudge — iOS gives no automatic prompt */
function maybeHint() {
  if (store.get('hinted', false)) return;
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) { store.set('hinted', true); return; }
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
  el.hintText.innerHTML = ios
    ? 'Add this to your Home Screen: tap <b>Share</b>, then <b>Add to Home Screen</b>. It then works offline.'
    : 'Install this from your browser menu (<b>Add to Home screen</b>) to use it offline.';
  el.hint.hidden = false;
}
el.hintOk.addEventListener('click', () => { el.hint.hidden = true; store.set('hinted', true); });

/* ------------------------------------------------------------------ *
 * service worker + offline data
 * ------------------------------------------------------------------ */
const btnOffline = $('btn-offline');

function setOfflineState(s) {
  btnOffline.hidden = false;
  btnOffline.dataset.state = s;
  btnOffline.textContent = s === 'cached' ? '✓' : s === 'busy' ? '…' : '↓';
  btnOffline.title = s === 'cached' ? 'Map data saved for offline use'
    : s === 'busy' ? 'Saving map data…' : 'Save map data for offline use (17 MB)';
  btnOffline.setAttribute('aria-pressed', String(s === 'cached'));
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'data-status') setOfflineState(e.data.cached ? 'cached' : 'idle');
  });
  navigator.serviceWorker.register(BASE + 'sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then((reg) => {
      const post = (type) => reg.active && reg.active.postMessage({ type });
      post('data-status');
      btnOffline.addEventListener('click', () => {
        if (btnOffline.dataset.state === 'cached' || btnOffline.dataset.state === 'busy') return;
        setOfflineState('busy');
        post('cache-data');
      });
    })
    .catch(() => {});
}

/* expose a little for debugging */
window.__globe = { map, quiz, state, distanceScore };
})();
