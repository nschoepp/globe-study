/* Checks for the split Province Borders / Provinces toggles.
 *
 *   node build/serve.js 8080 &
 *   node test-provinces.js
 */
const { chromium, devices } = require('playwright');
const fs = require('fs');

const URL = 'http://localhost:8080/';
const OUT = process.env.SHOTS || __dirname + '/shots';
fs.mkdirSync(OUT, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  — ' + detail : ''}`);
};

const ARGS = ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--use-gl=angle',
              '--ignore-gpu-blocklist', '--enable-webgl'];

async function open(browser, opts = {}, seed) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], ...opts });
  if (seed) await ctx.addInitScript((s) => { for (const k in s) localStorage.setItem(k, JSON.stringify(s[k])); }, seed);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__globe && window.__globe.map.loaded(), null, { timeout: 60000 });
  await page.evaluate(() => { const h = document.getElementById('hint'); if (h) h.hidden = true; });
  return { ctx, page, errors };
}

const vis = (page) => page.evaluate(() => {
  const m = window.__globe.map, v = (id) => m.getLayoutProperty(id, 'visibility') || 'visible';
  return { lines: v('province-lines'), names: v('province-labels'),
           cLines: v('country-lines'), cNames: v('country-labels') };
});
const pressed = (page, key) => page.getAttribute(`[data-layer="${key}"]`, 'aria-pressed');
// what is actually drawn in view, not just what is switched on
const drawn = (page) => page.evaluate(() => ({
  lines: window.__globe.map.queryRenderedFeatures({ layers: ['province-lines'] }).length,
  names: window.__globe.map.queryRenderedFeatures({ layers: ['province-labels'] }).length
}));

(async () => {
  const browser = await chromium.launch({ args: ARGS });

  /* ---------------- fresh install ---------------- */
  let { ctx, page, errors } = await open(browser);
  const labels = await page.$$eval('.toolbar .toggle', (bs) => bs.map((b) => b.dataset.layer + ':' + b.querySelector('.lbl').textContent.trim()));
  check('toolbar order', labels.join(' | ') ===
    'borders:Borders | countries:Countries | provinceBorders:Province Borders | provinces:Provinces | cities:Cities',
    labels.join(' | '));
  let v = await vis(page);
  check('defaults: both province layers off', v.lines === 'none' && v.names === 'none');

  await page.evaluate(() => window.__globe.map.jumpTo({ center: [10, 47], zoom: 4.4 }));

  // borders only
  await page.click('[data-layer="provinceBorders"]');
  await wait(2500);
  v = await vis(page); let d = await drawn(page);
  check('Province Borders on: lines visible, names hidden', v.lines === 'visible' && v.names === 'none',
        JSON.stringify(v));
  check('Province Borders on: lines drawn, no names drawn', d.lines > 0 && d.names === 0, JSON.stringify(d));
  check('Province Borders button pressed', (await pressed(page, 'provinceBorders')) === 'true');
  await page.screenshot({ path: `${OUT}/p1-borders-only.png` });

  // tap identify still works with names hidden
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.width / 2, box.height / 2);
  await wait(800);
  const info = await page.evaluate(() => [document.getElementById('info-title').textContent,
                                          document.getElementById('info-meta').textContent]);
  check('tap identifies the province with only borders on', /State|Province|Region|·/.test(info[1]), info.join(' / '));
  await page.click('#info-close');

  // both
  await page.click('[data-layer="provinces"]');
  await wait(2000);
  v = await vis(page); d = await drawn(page);
  check('both on: lines and names', v.lines === 'visible' && v.names === 'visible' && d.lines > 0 && d.names > 0,
        JSON.stringify(d));
  await page.screenshot({ path: `${OUT}/p2-both.png` });

  // names only
  await page.click('[data-layer="provinceBorders"]');
  await wait(2000);
  v = await vis(page); d = await drawn(page);
  check('Provinces only: names, no lines', v.lines === 'none' && v.names === 'visible' && d.lines === 0 && d.names > 0,
        JSON.stringify(d));
  await page.screenshot({ path: `${OUT}/p3-names-only.png` });

  // independence from country toggles
  v = await vis(page);
  check('country layers untouched', v.cLines === 'visible' && v.cNames === 'visible');

  // quiz hides names but keeps province lines
  await page.click('[data-layer="provinceBorders"]');
  await page.click('#btn-quiz');
  await page.click('[data-quiz="countries"]');
  await wait(1000);
  v = await vis(page);
  check('quiz: province lines stay, names hidden', v.lines === 'visible' && v.names === 'none', JSON.stringify(v));
  await page.click('#btn-quiz');
  await page.click('#quiz-stop');
  await wait(500);
  v = await vis(page);
  check('after quiz: both restored', v.lines === 'visible' && v.names === 'visible');

  // persistence
  await page.click('[data-layer="provinces"]');   // names off, borders on
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__globe && window.__globe.map.loaded(), null, { timeout: 60000 });
  v = await vis(page);
  check('choices persist across reload', v.lines === 'visible' && v.names === 'none', JSON.stringify(v));
  check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();

  /* ---------------- upgrade from v4 saved state ---------------- */
  ({ ctx, page } = await open(browser, {}, {
    layers: { borders: true, countries: true, provinces: true, cities: false }, hinted: true }));
  v = await vis(page);
  check('upgrade: old "Provinces on" keeps showing lines + names',
        v.lines === 'visible' && v.names === 'visible' && (await pressed(page, 'provinceBorders')) === 'true',
        JSON.stringify(v));
  await ctx.close();
  ({ ctx, page } = await open(browser, {}, {
    layers: { borders: true, countries: true, provinces: false, cities: false }, hinted: true }));
  v = await vis(page);
  check('upgrade: old "Provinces off" stays off', v.lines === 'none' && v.names === 'none');
  await ctx.close();

  /* ---------------- toolbar fits on small phones ---------------- */
  for (const [name, w, h] of [['iPhone SE 1st gen', 320, 568], ['iPhone SE', 375, 667], ['iPhone 13', 390, 844]]) {
    ({ ctx, page } = await open(browser, { viewport: { width: w, height: h }, deviceScaleFactor: 2 }));
    const fit = await page.evaluate(async () => {
      const tb = document.getElementById('toolbar').getBoundingClientRect();
      const bad = [];
      for (const b of document.querySelectorAll('.toolbar .toggle')) {
        const r = b.getBoundingClientRect(), l = b.querySelector('.lbl');
        if (r.right > tb.right + 0.5 || r.left < tb.left - 0.5) bad.push(b.dataset.layer + ' outside bar');
        if (l.scrollWidth > l.clientWidth + 1) bad.push(b.dataset.layer + ' label clipped');
      }
      // the info card and install hint sit above the bar, never on it
      for (const id of ['info', 'hint']) {
        const e = document.getElementById(id); e.hidden = false;
        e.getAnimations().forEach((a) => a.finish());       // measure the settled position
        if (e.getBoundingClientRect().bottom > tb.top) bad.push(id + ' overlaps bar');
        e.hidden = true;
      }
      return { bad, overflow: document.documentElement.scrollWidth > window.innerWidth, h: Math.round(tb.height) };
    });
    check(`toolbar fits at ${w}px (${name})`, !fit.bad.length && !fit.overflow, `bar ${fit.h}px tall ${fit.bad.join(', ')}`);
    await page.screenshot({ path: `${OUT}/p4-toolbar-${w}.png`, clip: { x: 0, y: h - 110, width: w, height: 110 } });
    await ctx.close();
  }

  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
