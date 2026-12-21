/* Globe Study service worker.
   - precaches the app shell so the UI boots with no network
   - stores the PMTiles archive whole, then serves HTTP range requests
     out of it (MapLibre's pmtiles protocol only ever asks for ranges)
   - keeps a capped cache of the Sentinel-2 imagery tiles you have viewed,
     so places you have already looked at stay sharp offline */

const SHELL_CACHE = 'globe-shell-v6';   // bump whenever app.js + quiz.json change together
const DATA_CACHE  = 'globe-data-v1';
const IMAGERY_CACHE = 'globe-imagery-v1';
const IMAGERY_HOST  = 'tiles.maps.eox.at';
/* ~3000 tiles is roughly 40-60 MB of real imagery (ocean tiles are tiny).
   Oldest-first eviction keeps it from growing without bound. */
const IMAGERY_MAX   = 3000;
const SCOPE       = self.registration.scope;
const ARCHIVES    = ['data/world.pmtiles', 'data/basemap.pmtiles'].map((p) => new URL(p, SCOPE).href);

const SHELL = [
  '', 'index.html', 'app.css', 'app.js', 'manifest.webmanifest', 'data/quiz.json',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/pmtiles.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-180.png',
  'fonts/NotoSans-Regular/0-255.pbf',
  'fonts/NotoSans-Regular/256-511.pbf',
  'fonts/NotoSans-Regular/512-767.pbf',
  'fonts/NotoSans-Regular/7680-7935.pbf',
  'fonts/NotoSans-Regular/8192-8447.pbf',
  'fonts/NotoSans-Bold/0-255.pbf',
  'fonts/NotoSans-Bold/256-511.pbf',
  'fonts/NotoSans-Bold/512-767.pbf',
  'fonts/NotoSans-Bold/7680-7935.pbf',
  'fonts/NotoSans-Bold/8192-8447.pbf'
].map((p) => new URL(p, SCOPE).href);

/* keep each archive in memory between range requests; re-read if evicted */
const BUFS = new Map();

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(SHELL_CACHE)
      .then((c) => Promise.allSettled(SHELL.map((u) => c.add(new Request(u, { cache: 'reload' })))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== SHELL_CACHE && k !== DATA_CACHE && k !== IMAGERY_CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  const msg = e.data || {};
  if (msg.type === 'cache-data') e.waitUntil(cacheData(e.source));
  if (msg.type === 'data-status') e.waitUntil(reportStatus(e.source));
});

/* archives this deployment simply does not have — treated as satisfied so a
   build without imagery still reports itself as fully offline-ready */
const ABSENT = new Set();

async function reportStatus(client) {
  const cache = await caches.open(DATA_CACHE);
  const required = await cache.match(ARCHIVES[0]);
  const states = await Promise.all(
    ARCHIVES.map(async (u) => !!(await cache.match(u)) || ABSENT.has(u))
  );
  if (client) {
    client.postMessage({ type: 'data-status', cached: !!required && states.every(Boolean) });
  }
}

async function cacheData(client) {
  const cache = await caches.open(DATA_CACHE);
  for (const url of ARCHIVES) {
    if (await cache.match(url)) continue;
    try {
      const res = await fetch(url, { cache: 'reload' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      await cache.put(url, res.clone());
      BUFS.delete(url);
      ABSENT.delete(url);
    } catch (err) {
      if (url !== ARCHIVES[0]) ABSENT.add(url);   // optional archive, carry on
    }
  }
  await reportStatus(client);
}

async function archive(url) {
  if (BUFS.has(url)) return BUFS.get(url);
  const cache = await caches.open(DATA_CACHE);
  const hit = await cache.match(url);
  if (!hit) return null;
  const buf = await hit.arrayBuffer();
  BUFS.set(url, buf);
  return buf;
}

function rangeResponse(buf, header) {
  const total = buf.byteLength;
  const m = /bytes=(\d*)-(\d*)/.exec(header || '');
  if (!m) {
    return new Response(buf, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes'
      }
    });
  }
  let start = m[1] === '' ? total - Number(m[2]) : Number(m[1]);
  let end = m[1] === '' ? total - 1 : (m[2] === '' ? total - 1 : Number(m[2]));
  start = Math.max(0, start);
  end = Math.min(total - 1, end);
  if (start > end) return new Response(null, { status: 416 });
  const slice = buf.slice(start, end + 1);
  return new Response(slice, {
    status: 206,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(slice.byteLength),
      'Accept-Ranges': 'bytes'
    }
  });
}

/* ------------------------------------------------------------- imagery
   Cache-first. A miss goes to the network and is stored on success. With no
   network and no cached copy of that exact tile:
     1. if a coarser tile covering the same spot is cached, crop and upscale
        it — a little soft, but still the real imagery for that place;
     2. otherwise answer with a fully transparent tile, so the bundled Blue
        Marble / study map underneath shows through instead of an error. */
const BLANK_PNG = Uint8Array.from(atob(            // 1x1, RGBA 0,0,0,0
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg=='
), (c) => c.charCodeAt(0));
const TILE_RE = /\/(\d+)\/(\d+)\/(\d+)\.jpg$/;      // .../{z}/{y}/{x}.jpg
const MAX_UPSCALE_LEVELS = 6;                       // 64x is already very soft

async function fromAncestor(cache, url) {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return null;
  const m = TILE_RE.exec(url.pathname);
  if (!m) return null;
  const z = +m[1], y = +m[2], x = +m[3];
  for (let d = 1; d <= Math.min(z, MAX_UPSCALE_LEVELS); d++) {
    const pz = z - d, py = y >> d, px = x >> d;
    const purl = url.origin + url.pathname.replace(TILE_RE, `/${pz}/${py}/${px}.jpg`);
    const hit = await cache.match(purl);
    if (!hit) continue;
    try {
      const bmp = await createImageBitmap(await hit.blob());
      const span = bmp.width / (1 << d);                        // source px per child tile
      const sx = (x - (px << d)) * span, sy = (y - (py << d)) * span;
      const canvas = new OffscreenCanvas(256, 256);
      const g = canvas.getContext('2d');
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      g.drawImage(bmp, sx, sy, span, span, 0, 0, 256, 256);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      return new Response(blob, {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Globe-Offline': 'upscaled-z' + pz }
      });
    } catch (err) { return null; }
  }
  return null;
}

let imageryPuts = 0;
async function trimImagery(cache) {
  const keys = await cache.keys();          // insertion order: oldest first
  const extra = keys.length - IMAGERY_MAX;
  for (let i = 0; i < extra; i++) await cache.delete(keys[i]);
}

async function imagery(e) {
  const cache = await caches.open(IMAGERY_CACHE);
  const hit = await cache.match(e.request);
  if (hit) return hit;
  try {
    const res = await fetch(e.request);
    if (res.ok) {
      const copy = res.clone();
      e.waitUntil(cache.put(e.request, copy)
        .then(() => (++imageryPuts % 100 === 0 ? trimImagery(cache) : null))
        .catch(() => {}));
    }
    return res;
  } catch (err) {
    const up = await fromAncestor(cache, new URL(e.request.url));
    if (up) return up;
    return new Response(BLANK_PNG, {
      status: 200,
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-Globe-Offline': '1' }
    });
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === IMAGERY_HOST) { e.respondWith(imagery(e)); return; }
  if (url.origin !== location.origin) return;
  /* diag.html asks for ?nosw=1 so it measures the host, not this cache;
     the diagnostics page itself must never be served stale either */
  if (url.searchParams.has('nosw')) return;
  if (url.pathname.endsWith('/diag.html')) return;

  if (ARCHIVES.indexOf(url.href.split('?')[0]) !== -1) {
    e.respondWith((async () => {
      const buf = await archive(url.href.split('?')[0]);
      if (buf) return rangeResponse(buf, req.headers.get('range'));
      try { return await fetch(req); }
      catch (err) { return new Response(null, { status: 503 }); }
    })());
    return;
  }

  /* cache-first for everything else in scope, with a background refresh */
  e.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) {
      e.waitUntil(fetch(req).then((r) => r.ok && cache.put(req, r.clone())).catch(() => {}));
      return hit;
    }
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch (err) {
      const fallback = await cache.match(new URL('index.html', SCOPE).href);
      return fallback || new Response(null, { status: 504 });
    }
  })());
});
