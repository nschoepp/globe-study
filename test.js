const { chromium, devices } = require('playwright');
const fs = require('fs');

const URL = 'http://localhost:8080/';
const OUT = require('path').join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({
    // use a preinstalled Chromium if one is there, else Playwright's own
    ...(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {}),
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--use-gl=angle',
           '--ignore-gpu-blocklist', '--enable-webgl']
  });
  const ctx = await browser.newContext({
    ...devices['iPhone 13'],
    isMobile: true, hasTouch: true, deviceScaleFactor: 2
  });
  const page = await ctx.newPage();

  const errors = [], logs = [];
  page.on('console', (m) => {
    logs.push(`[${m.type()}] ${m.text()}`);
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  const failed = [];
  page.on('requestfailed', (r) => failed.push(r.url() + ' :: ' + (r.failure() || {}).errorText));

  await page.goto(URL, { waitUntil: 'load' });

  // wait for MapLibre to finish its first render
  await page.waitForFunction(() => window.__globe && window.__globe.map.loaded(), null, { timeout: 60000 })
    .catch(() => console.log('!! map.loaded() timed out'));
  await wait(3500);

  const diag = await page.evaluate(() => {
    const m = window.__globe.map;
    const layers = m.getStyle().layers.map((l) => ({
      id: l.id, vis: (m.getLayoutProperty(l.id, 'visibility') || 'visible')
    }));
    const counts = {};
    for (const sl of ['land', 'countries', 'country_lines', 'country_pts', 'provinces',
                      'province_lines', 'province_pts', 'cities', 'lakes']) {
      counts[sl] = m.querySourceFeatures('ne', { sourceLayer: sl }).length;
    }
    return {
      projection: m.getProjection && m.getProjection(),
      zoom: +m.getZoom().toFixed(2),
      layers, counts,
      quizPool: window.__globe.quiz.pool.length,
      canvas: [m.getCanvas().width, m.getCanvas().height]
    };
  });
  console.log('DIAG', JSON.stringify(diag, null, 1));

  await page.screenshot({ path: `${OUT}/01-default.png` });

  // toggle provinces + cities on
  await page.click('[data-layer="provinces"]');
  await page.click('[data-layer="provinceBorders"]');
  await page.click('[data-layer="cities"]');
  await wait(1500);
  await page.screenshot({ path: `${OUT}/02-all-layers-globe.png` });

  // zoom into Europe to exercise provinces + city labels
  await page.evaluate(() => window.__globe.map.jumpTo({ center: [10, 47], zoom: 4.4 }));
  await wait(4000);
  await page.screenshot({ path: `${OUT}/03-europe-z4.png` });

  // tap the middle of the screen -> info card
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.width / 2, box.height / 2);
  await wait(900);
  const info = await page.evaluate(() => {
    const i = document.getElementById('info');
    return { hidden: i.hidden, title: document.getElementById('info-title').textContent,
             sub: document.getElementById('info-sub').textContent,
             meta: document.getElementById('info-meta').textContent };
  });
  console.log('INFO', JSON.stringify(info));
  await page.screenshot({ path: `${OUT}/04-tap-info.png` });

  // United States at z3, cities + provinces
  await page.evaluate(() => window.__globe.map.jumpTo({ center: [-98, 39], zoom: 3.4 }));
  await wait(4000);
  await page.screenshot({ path: `${OUT}/05-usa.png` });

  // quiz mode
  await page.evaluate(() => window.__globe.map.jumpTo({ center: [8, 26], zoom: 1.3 }));
  await wait(2500);
  await page.click('#btn-quiz');
  await page.click('[data-quiz="countries"]');
  await wait(1200);
  const q = await page.evaluate(() => ({
    target: document.getElementById('quiz-target').textContent,
    pool: window.__globe.quiz.pool.length,
    labelsHidden: window.__globe.map.getLayoutProperty('country-labels', 'visibility')
  }));
  console.log('QUIZ', JSON.stringify(q));
  await page.screenshot({ path: `${OUT}/06-quiz.png` });

  // answer by clicking somewhere, confirm feedback appears
  await page.mouse.click(box.width / 2, box.height / 2);
  await wait(700);
  const fb = await page.evaluate(() => document.getElementById('quiz-feedback').textContent);
  console.log('QUIZ FEEDBACK:', fb);
  await page.screenshot({ path: `${OUT}/07-quiz-answer.png` });
  await page.click('#btn-quiz');
  await page.click('#quiz-stop');

  // service worker + offline caching
  await wait(1500);
  const sw = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return { registered: !!reg, active: !!(reg && reg.active), scope: reg && reg.scope };
  });
  console.log('SW', JSON.stringify(sw));

  if (sw.active) {
    await page.click('#btn-offline');
    await page.waitForFunction(
      () => document.getElementById('btn-offline').dataset.state === 'cached',
      null, { timeout: 90000 }
    ).catch(() => console.log('!! offline cache did not complete'));
    const keys = await page.evaluate(async () => {
      const names = await caches.keys();
      const out = {};
      for (const n of names) out[n] = (await (await caches.open(n)).keys()).length;
      return out;
    });
    console.log('CACHES', JSON.stringify(keys));

    // now go offline and reload
    await ctx.setOffline(true);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__globe && window.__globe.map.loaded(), null, { timeout: 60000 })
      .catch(() => console.log('!! offline map.loaded() timed out'));
    await wait(4000);
    const offDiag = await page.evaluate(() => ({
      land: window.__globe.map.querySourceFeatures('ne', { sourceLayer: 'land' }).length,
      countries: window.__globe.map.querySourceFeatures('ne', { sourceLayer: 'country_pts' }).length
    }));
    console.log('OFFLINE DIAG', JSON.stringify(offDiag));
    await page.screenshot({ path: `${OUT}/08-offline.png` });
    await ctx.setOffline(false);
  }

  console.log('\n--- console errors ---');
  console.log(errors.length ? errors.slice(0, 25).join('\n') : '(none)');
  console.log('--- failed requests ---');
  console.log(failed.length ? failed.slice(0, 25).join('\n') : '(none)');

  await browser.close();
})();
