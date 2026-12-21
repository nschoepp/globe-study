/* End-to-end check for the high-resolution imagery layer.
 *
 * Needs a stand-in for tiles.maps.eox.at so the run is deterministic and works
 * without network: build/fake-eox.py serves labelled checkerboard tiles on
 * 127.0.0.1:443 and Chromium is told to resolve the EOX host there.
 *
 *   sudo python3 build/fake-eox.py &        # port 443 needs root
 *   node build/serve.js 8080 &
 *   node test-imagery.js
 */
const { chromium, devices } = require('playwright');
const https = require('https');
const fs = require('fs');

const URL = 'http://localhost:8080/';
const OUT = process.env.SHOTS || __dirname + '/shots';
fs.mkdirSync(OUT, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  — ' + detail : ''}`);
};
/* sample the middle of a screenshot (decoded in the page — no extra deps);
   the stand-in tiles are magenta, the study map is slate blue */
async function centerColor(page, png) {
  return page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bin], { type: 'image/png' }));
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(Math.round(bmp.width * 0.3), Math.round(bmp.height * 0.35), 40, 40).data;
    let r = 0, gg = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4;
    return [Math.round(r / n), Math.round(gg / n), Math.round(b / n)];
  }, png.toString('base64'));
}
const isImagery = ([r, g, b]) => r > 110 && b > 110 && g < 110;

const fakeLog = () => new Promise((res, rej) => {
  https.get({ host: '127.0.0.1', port: 443, path: '/__log', rejectUnauthorized: false }, (r) => {
    let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res(JSON.parse(b)));
  }).on('error', rej);
});

(async () => {
  const browser = await chromium.launch({
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--use-gl=angle',
           '--ignore-gpu-blocklist', '--enable-webgl',
           '--host-resolver-rules=MAP tiles.maps.eox.at 127.0.0.1',
           '--ignore-certificate-errors', '--no-proxy-server']
  });
  const ctx = await browser.newContext({
    ...devices['iPhone 13'], isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    ignoreHTTPSErrors: true
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));

  const ready = () => page.waitForFunction(() => window.__globe && window.__globe.map.loaded(),
                                           null, { timeout: 60000 });

  const base = (await fakeLog()).length;   // the stand-in server may have served earlier runs
  await page.goto(URL, { waitUntil: 'load' });
  await ready();
  // first visit installs the worker; reload so it controls the page
  await page.waitForFunction(() => navigator.serviceWorker.controller || null, null, { timeout: 20000 })
    .catch(async () => { await page.reload(); });
  await ready();
  await wait(1500);

  /* ---- 1. default stays the study map, no imagery traffic ---- */
  const before = (await fakeLog()).length - base;
  check('study map does not request imagery', before === 0, `${before} requests`);

  /* ---- 2. switch to satellite ---- */
  await page.click('#btn-basemap');
  await wait(2500);
  const s = await page.evaluate(() => {
    const m = window.__globe.map;
    return { bm: m.getLayoutProperty('satellite', 'visibility'),
             hi: m.getLayoutProperty('satellite-hires', 'visibility'),
             maxZoom: m.getMaxZoom(),
             srcMax: m.getSource('hires').maxzoom,
             attrib: document.querySelector('.maplibregl-ctrl-attrib-inner').textContent };
  });
  check('Blue Marble layer visible', s.bm === 'visible');
  check('Sentinel-2 layer visible', s.hi === 'visible');
  check('view zoom ceiling raised to 11 in satellite mode', s.maxZoom === 11, s.maxZoom);
  check('imagery tile ceiling is z11 ', s.srcMax === 11, s.srcMax);
  check('EOX attribution shown', /Sentinel-2 cloudless/.test(s.attrib) && /EOX/.test(s.attrib));
  await page.screenshot({ path: `${OUT}/i1-globe-satellite.png` });

  /* ---- 3. zoom in close over Paris: z11 tiles requested ---- */
  await page.evaluate(() => window.__globe.map.jumpTo({ center: [2.35, 48.85], zoom: 10.5 }));
  await wait(5000);
  let log = (await fakeLog()).slice(base);
  const zs = [...new Set(log.map((t) => t[0]))].sort((a, b) => a - b);
  check('z11 imagery tiles requested at close zoom', zs.includes(11), 'zooms seen: ' + zs.join(','));
  check('nothing above z11 requested', Math.max(...zs) <= 11);
  await page.screenshot({ path: `${OUT}/i2-paris-z10.5.png` });

  /* try to push past the ceiling */
  await page.evaluate(() => window.__globe.map.jumpTo({ zoom: 14 }));
  await wait(400);
  const zNow = await page.evaluate(() => window.__globe.map.getZoom());
  check('cannot zoom past 11', zNow <= 11.0001, zNow.toFixed(2));

  /* ---- 4. the worker cached what we looked at ---- */
  const cached = await page.evaluate(async () => (await (await caches.open('globe-imagery-v1')).keys()).length);
  check('viewed imagery tiles cached by service worker', cached > 10, cached + ' tiles');

  /* ---- 5. switching back to study restores the old ceiling ---- */
  await page.click('#btn-basemap');
  await wait(900);
  const back = await page.evaluate(() => ({ z: window.__globe.map.getZoom(),
    hi: window.__globe.map.getLayoutProperty('satellite-hires', 'visibility') }));
  check('study mode hides imagery and clamps zoom to 9', back.hi === 'none' && back.z <= 9.0001, back.z.toFixed(2));
  await page.click('#btn-basemap');

  /* ---- 6. offline: save archives, then cut the network ---- */
  // a mid-zoom look at northern France, so a coarser tile exists to upscale later
  await page.evaluate(() => window.__globe.map.jumpTo({ center: [2.35, 48.85], zoom: 7 }));
  await wait(3000);
  await page.evaluate(() => window.__globe.map.jumpTo({ center: [2.35, 48.85], zoom: 10.5 }));
  await wait(3000);
  await page.click('#btn-offline');
  await page.waitForFunction(() => document.getElementById('btn-offline').dataset.state === 'cached',
                             null, { timeout: 90000 });
  const nBefore = (await fakeLog()).length - base;
  await ctx.setOffline(true);
  await page.reload({ waitUntil: 'load' });
  await ready();
  await wait(5000);
  const nAfter = (await fakeLog()).length - base;
  const off = await page.evaluate(() => ({
    hi: window.__globe.map.getLayoutProperty('satellite-hires', 'visibility'),
    land: window.__globe.map.querySourceFeatures('ne', { sourceLayer: 'land' }).length
  }));
  check('offline reload still in satellite mode with map data', off.hi === 'visible' && off.land > 0, JSON.stringify(off));
  check('offline: no imagery reached the network', nAfter === nBefore, `${nAfter - nBefore} new requests`);
  const zRestored = await page.evaluate(() => window.__globe.map.getZoom());
  check('saved close-up zoom survives reload in satellite mode', zRestored > 10.4, zRestored.toFixed(2));
  let shot = await page.screenshot({ path: `${OUT}/i3-offline-paris-cached.png` });
  let col = await centerColor(page, shot);
  check('offline: previously viewed close-up drawn from cache', isImagery(col), 'rgb ' + col);

  /* close-up of a spot only seen from further out: upscaled from the coarser tile */
  await page.evaluate(() => window.__globe.map.jumpTo({ center: [3.6, 49.3], zoom: 10.3 }));
  await wait(4000);
  shot = await page.screenshot({ path: `${OUT}/i3b-offline-upscaled.png` });
  col = await centerColor(page, shot);
  const up = await page.evaluate(async () => {
    const r = await fetch('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/11/707/1044.jpg');
    return r.headers.get('x-globe-offline');
  });
  check('offline: uncached close-up upscaled from a cached coarser tile', isImagery(col) && /^upscaled-z/.test(up || ''), `rgb ${col}, ${up}`);

  /* an area never viewed: falls back to the study map, no errors */
  await page.evaluate(() => window.__globe.map.jumpTo({ center: [139.7, 35.7], zoom: 9 }));
  await wait(4000);
  shot = await page.screenshot({ path: `${OUT}/i4-offline-tokyo-uncached.png` });
  col = await centerColor(page, shot);
  check('offline: never-viewed area falls back to the study map (not a coloured placeholder)', !isImagery(col) && col[2] < 140, 'rgb ' + col);
  await page.evaluate(() => window.__globe.map.jumpTo({ center: [8, 26], zoom: 1.3 }));
  await wait(4000);
  await page.screenshot({ path: `${OUT}/i5-offline-globe.png` });

  /* ---- 7. back online: detail returns ---- */
  await ctx.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.evaluate(() => window.__globe.map.jumpTo({ center: [139.7, 35.7], zoom: 9 }));
  await wait(5000);
  log = (await fakeLog()).slice(base);
  const tokyo = log.slice(nAfter).filter((t) => t[0] === 10).length;
  check('back online: uncached area streams again', tokyo > 0, tokyo + ' z10 tiles');
  await page.screenshot({ path: `${OUT}/i6-online-tokyo.png` });

  check('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
