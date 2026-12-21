/* Checks for the quiz picker and the four quiz types.
 *
 *   node build/serve.js 8080 &
 *   node test-quiz.js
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

(async () => {
  const browser = await chromium.launch({
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--use-gl=angle',
           '--ignore-gpu-blocklist', '--enable-webgl']
  });
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await ctx.addInitScript(() => localStorage.setItem('hinted', 'true'));
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  const ready = () => page.waitForFunction(() => window.__globe && window.__globe.map.loaded(),
                                           null, { timeout: 60000 });
  await page.goto(URL, { waitUntil: 'load' });
  await ready();
  await wait(1500);

  const G = (fn, arg) => page.evaluate(fn, arg);
  const filt = (id) => G((id) => JSON.stringify(window.__globe.map.getFilter(id)), id);
  const prompt = () => page.textContent('#quiz-target');
  const feedback = () => page.textContent('#quiz-feedback');
  const marks = () => G(() => window.__globe.quiz.marks.map((f) => f.properties.kind));
  const target = () => G(() => window.__globe.quiz.target);
  // tap a lon/lat: put it in the middle of the screen first so it is on the visible face
  async function tapAt(lngLat, zoom) {
    await G(([c, z]) => window.__globe.map.jumpTo({ center: c, zoom: z ?? window.__globe.map.getZoom() }), [lngLat, zoom]);
    await wait(1800);
    const p = await G((c) => { const q = window.__globe.map.project(c); return [q.x, q.y]; }, lngLat);
    await page.mouse.click(p[0], p[1]);
  }
  const waitNext = async (prev) => page.waitForFunction((p) =>
    document.getElementById('quiz-target').textContent !== p && !window.__globe.quiz.locked, prev, { timeout: 8000 });
  async function choose(type) {
    await page.click('#btn-quiz');
    await page.click(`[data-quiz="${type}"]`);
    await page.waitForFunction(() => window.__globe.quiz.target, null, { timeout: 15000 });
  }

  /* ---- scoring curve ---- */
  const sc = await G(() => [22, 1000, 5000, 16250].map(window.__globe.distanceScore));
  check('distance score matches the published anchors (22km→100, 1000km→81, 16250km→0)',
        sc[0] === 100 && sc[1] === 81 && sc[3] === 0, sc.join(', '));

  /* ---- menu ---- */
  await page.click('#btn-quiz');
  const menu = await G(() => ({
    open: !document.getElementById('quiz-menu').hidden,
    items: [...document.querySelectorAll('#quiz-menu [data-quiz]')].map((b) => b.querySelector('b').textContent),
    stop: !document.getElementById('quiz-stop').hidden
  }));
  check('Quiz button opens the picker', menu.open);
  check('picker lists the five quizzes in order',
        menu.items.join(' | ') === 'Countries | Islands | Cities | Provinces (BR/CN/IN/MX) | Russia', menu.items.join(' | '));
  check('no Stop item before a quiz is running', !menu.stop);
  await wait(400);
  await page.screenshot({ path: `${OUT}/q0-menu.png` });
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.width / 2, box.height * 0.8);   // below the picker
  await wait(500);
  const closed = await G(() => ({ menu: document.getElementById('quiz-menu').hidden,
    on: window.__globe.quiz.on, info: !document.getElementById('info').hidden }));
  check('tapping the map closes the picker without starting or selecting anything',
        closed.menu && !closed.on && !closed.info, JSON.stringify(closed));

  /* ---- Countries ---- */
  await choose('countries');
  check('Countries: banner shows type, labels hidden',
        (await page.textContent('#quiz-label')) === 'Countries' &&
        (await G(() => window.__globe.map.getLayoutProperty('country-labels', 'visibility'))) === 'none');
  const cpool = await G(() => window.__globe.quiz.pool.map((p) => p.name));
  check('Countries: pool is the 178 sovereign states, Cuba and Kazakhstan included',
        cpool.length === 178 && cpool.includes('Cuba') && cpool.includes('Kazakhstan'), cpool.length);
  // the old tile-based pool at globe zoom (176) must be a subset of the new one
  const oldPool = await G(() => {
    const seen = new Set();
    for (const f of window.__globe.map.querySourceFeatures('ne', { sourceLayer: 'country_pts' })) {
      const p = f.properties;
      if (p.sov === 1 && (p.pop || 0) >= 200000) seen.add(p.name);
    }
    return [...seen];
  });
  check('Countries: nothing from the previous pool was lost',
        oldPool.length === 176 && oldPool.every((n) => cpool.includes(n)),
        `${oldPool.length} old, missing: ${oldPool.filter((n) => !cpool.includes(n)).join(', ')}`);
  let t = await target(); let p0 = await prompt();
  await tapAt(t.lngLat, 3);
  await wait(300);
  check('Countries: tapping the right country scores Correct', (await feedback()) === 'Correct', t.name);
  await waitNext(p0);
  check('Countries: correct country stays highlighted after the next prompt appears',
        (await filt('sel-country')).includes(t.name), await filt('sel-country'));
  await page.screenshot({ path: `${OUT}/q1-countries-held.png` });
  // now a wrong tap: middle of the Pacific
  const prev = t; t = await target(); p0 = await prompt();
  await tapAt([-140, 0], 2);
  await wait(300);
  check('Countries: next tap clears the previous highlight', !(await filt('sel-country')).includes(prev.name) || prev.name === t.name);
  check('Countries: ocean tap is a miss and the answer is highlighted',
        /ocean/.test(await feedback()) && (await filt('sel-country')).includes(t.name), await feedback());
  await waitNext(p0);
  // wrong country: tap Brazil unless Brazil is the target
  t = await target(); p0 = await prompt();
  const wrongSpot = t.name === 'Brazil' ? [-64, -16] : [-52, -10];   // Bolivia / Brazil
  await tapAt(wrongSpot, 3);
  await wait(300);
  const miss = await filt('quiz-miss-country');
  check('Countries: wrong country shown in red, right one highlighted',
        /That was/.test(await feedback()) && miss !== 'false' && (await filt('sel-country')).includes(t.name),
        `${await feedback()} | miss ${miss}`);
  await waitNext(p0);
  check('Countries: both highlights held after the next prompt', (await filt('quiz-miss-country')) === miss);
  await page.screenshot({ path: `${OUT}/q2-countries-wrong-held.png` });
  check('Countries: streak and right/total shown',
        /^\d+\/\d+$/.test(await page.textContent('#quiz-stats')) &&
        (await page.textContent('#quiz-score-label')) === 'streak');

  // a Countries quiz started zoomed right in still gets every country
  await page.click('#btn-quiz'); await page.click('#quiz-stop');
  await G(() => window.__globe.map.jumpTo({ center: [10, 47], zoom: 6 }));
  await wait(2500);
  await choose('countries');
  const czin = await G(() => window.__globe.quiz.pool.length);
  check('Countries: full pool even when started zoomed in (was 9 at z6)', czin === 178, czin);
  // Cuba is answerable: its shape is tappable
  await G(() => window.__globe.quiz.target = window.__globe.quiz.pool.find((p) => p.name === 'Cuba'));
  p0 = await prompt();
  await tapAt([-79.0, 21.8], 4.5);
  await wait(300);
  check('Countries: Cuba can be asked and answered', (await feedback()) === 'Correct', await feedback());
  await waitNext(p0).catch(() => {});
  await G(() => window.__globe.map.jumpTo({ center: [8, 26], zoom: 1.3 }));
  await wait(1500);

  /* ---- Islands ---- */
  await page.click('#btn-quiz');
  await page.click('[data-quiz="islands"]');
  await page.waitForFunction(() => window.__globe.quiz.type === 'islands' && window.__globe.quiz.target, null, { timeout: 15000 });
  check('Islands: banner and button show the type',
        (await page.textContent('#quiz-label')) === 'Islands' && (await page.textContent('#btn-quiz')) === 'Quiz · Islands');
  check('switching to Islands clears the Countries highlights',
        (await filt('sel-country')) === 'false' && (await filt('quiz-miss-country')) === 'false');
  const isl = await G(() => window.__globe.quiz.pool.map((p) => p.name));
  check('Islands: 47 island countries, no mainland ones',
        isl.length === 47 && !isl.some((n) => ['Australia', 'Malaysia', 'Denmark', 'Equatorial Guinea', 'N. Cyprus'].includes(n)) &&
        ['Japan', 'Cuba', 'Tuvalu', 'Nauru', 'Ireland', 'Haiti', 'Taiwan'].every((n) => isl.includes(n)),
        isl.length + ': ' + isl.slice(0, 8).join(', ') + '…');
  // every island country can actually be tapped (tiny Pacific states included)
  const unhittable = [];
  for (const it of await G(() => window.__globe.quiz.pool)) {
    await G(([c]) => window.__globe.map.jumpTo({ center: c, zoom: 5 }), [it.lngLat]);
    await wait(700);
    // its shape is in the tiles and drawn on screen there (label points can sit
    // offshore, e.g. New Zealand's in Cook Strait, so test the shape, not the point)
    const n = await G((name) => window.__globe.map.queryRenderedFeatures({ layers: ['hit-countries'] })
      .filter((f) => f.properties.name === name).length, it.name);
    if (!n) unhittable.push(it.name);
  }
  check('Islands: every island country shape is drawn and tappable at its location', unhittable.length === 0, unhittable.join(', '));
  t = await target(); p0 = await prompt();
  await tapAt(t.lngLat, 5);
  await wait(300);
  check('Islands: tapping the right island country scores Correct', (await feedback()) === 'Correct', t.name);
  await waitNext(p0);
  check('Islands: answer held after the next prompt', (await filt('sel-country')).includes(t.name));
  t = await target(); p0 = await prompt();
  await tapAt([134, -25], 3);                 // Australia: a continent, not in the pool
  await wait(300);
  check('Islands: tapping a non-island country is a miss, named and shown in red',
        (await feedback()) === 'That was Australia' && (await filt('quiz-miss-country')).includes('Australia') &&
        (await filt('sel-country')).includes(t.name), await feedback());
  check('Islands: streak and right/total', (await page.textContent('#quiz-score-label')) === 'streak' &&
        (await page.textContent('#quiz-stats')) === '1/2');
  await wait(1200);
  await page.screenshot({ path: `${OUT}/q1b-islands.png` });
  await waitNext(p0);
  // started while zoomed in, the pool must still be complete
  await page.click('#btn-quiz'); await page.click('#quiz-stop');
  await G(() => window.__globe.map.jumpTo({ center: [10, 47], zoom: 6 }));
  await wait(2500);
  await choose('islands');
  const zin = await G(() => window.__globe.quiz.pool.length);
  check('Islands: full pool even when started zoomed in', zin === 47, zin);
  await G(() => window.__globe.map.jumpTo({ center: [8, 26], zoom: 1.3 }));
  await wait(1500);

  /* ---- Cities ---- */
  await page.click('#btn-quiz');
  check('picker marks the running quiz and offers Stop',
        await G(() => document.querySelector('[data-quiz="islands"]').getAttribute('aria-checked') === 'true' &&
                      !document.getElementById('quiz-stop').hidden));
  await page.click('[data-quiz="cities"]');
  await page.waitForFunction(() => window.__globe.quiz.type === 'cities' && window.__globe.quiz.target, null, { timeout: 15000 });
  check('switching quiz clears the previous quiz highlights',
        (await filt('sel-country')) === 'false' && (await filt('quiz-miss-country')) === 'false');
  const cityData = await G(async () => (await (await fetch('data/quiz.json')).json()));
  const pr = (n, c) => { const x = cityData.cities.find((q) => q.n === n && q.c === c); return x && [x.n, x.p, x.c].filter(Boolean).join(', '); };
  check('Cities pool size', cityData.cities.length > 500, cityData.cities.length);
  check('Cities prompt: province where it is relevant',
        pr('Toronto', 'Canada') === 'Toronto, Ontario, Canada' && pr('Mumbai', 'India') === 'Mumbai, Maharashtra, India' &&
        pr('Houston', 'United States') === 'Houston, Texas, United States',
        [pr('Toronto', 'Canada'), pr('Mumbai', 'India'), pr('Houston', 'United States')].join(' / '));
  check('Cities prompt: no province where it is not',
        pr('Paris', 'France') === 'Paris, France' && pr('Shanghai', 'China') === 'Shanghai, China',
        [pr('Paris', 'France'), pr('Shanghai', 'China')].join(' / '));
  t = await target(); p0 = await prompt();
  check('Cities: prompt shown', p0.startsWith(t.name), p0);
  await tapAt(t.lngLat, 5);
  await wait(300);
  check('Cities: exact tap scores 100', /· 100 pts$/.test(await feedback()), await feedback());
  check('Cities: guess, answer and line drawn', (await marks()).sort().join() === 'answer,guess,line');
  await waitNext(p0);
  check('Cities: marks held after the next prompt', (await marks()).length === 3);
  t = await target(); p0 = await prompt();
  // ~1,000+ km away: shift 10° of latitude
  const far = [t.lngLat[0], t.lngLat[1] > 0 ? t.lngLat[1] - 10 : t.lngLat[1] + 10];
  await tapAt(far, 3);
  await wait(1200);
  const fb = await feedback();
  const km = +fb.replace(/,/g, '').match(/([\d.]+) km/)[1];
  const pts = +fb.match(/(\d+) pts/)[1];
  check('Cities: far tap reports distance and lower score', km > 1000 && km < 1200 && pts < 81 && pts > 70, fb);
  const line = await G(() => window.__globe.quiz.marks.find((f) => f.properties.kind === 'line').geometry.coordinates.length);
  check('Cities: line follows the great circle', line === 65, line + ' points');
  check('Cities: average points shown', (await page.textContent('#quiz-score-label')) === 'avg pts' &&
        (await page.textContent('#quiz-streak')) !== '—');
  await page.screenshot({ path: `${OUT}/q3-cities-result.png` });
  await waitNext(p0);
  await page.screenshot({ path: `${OUT}/q4-cities-held-next.png` });

  /* ---- Provinces ---- */
  await choose('provinces');
  await wait(1500);
  t = await target();
  check('Provinces: pool only BR/CN/IN/MX',
        await G(() => window.__globe.quiz.pool.every((p) => ['Brazil', 'China', 'India', 'Mexico'].includes(p.admin)) &&
                      window.__globe.quiz.pool.length === 126));
  const framed = await G(() => ({ z: window.__globe.map.getZoom() }));
  check('Provinces: map framed on the named country', framed.z >= 2.6, `${t.admin} z${framed.z.toFixed(2)}`);
  check('Provinces: prompt names the province, feedback the country',
        (await feedback()).includes(t.admin), `${await prompt()} / ${await feedback()}`);
  await page.screenshot({ path: `${OUT}/q5-provinces-prompt.png` });
  p0 = await prompt();
  await tapAt(t.lngLat, 5);
  await wait(300);
  check('Provinces: tapping the right province scores Correct', (await feedback()) === 'Correct', `${t.name}, ${t.admin}`);
  await waitNext(p0);
  check('Provinces: correct province held after next prompt', (await filt('sel-province')).includes(t.name));
  // a wrong province in the same country: find one via the pool
  t = await target(); p0 = await prompt();
  // a large mainland province of the same country, so the tap is unambiguous
  const BIG = { India: ['Rajasthan', 'Madhya Pradesh'], China: ['Sichuan', 'Qinghai'],
                Brazil: ['Bahia', 'Mato Grosso'], Mexico: ['Chihuahua', 'Sonora'] };
  const otherName = BIG[t.admin].find((n) => n !== t.name);
  const other = await G(([tt, n]) => window.__globe.quiz.pool.find((p) => p.admin === tt.admin && p.name === n), [t, otherName]);
  await tapAt(other.lngLat, 5);
  await wait(300);
  const pm = await filt('quiz-miss-province');
  check('Provinces: wrong province named and shown in red',
        /^That was /.test(await feedback()) && pm.includes(other.name) && (await filt('sel-province')).includes(t.name),
        `${await feedback()}`);
  await wait(1200);
  await page.screenshot({ path: `${OUT}/q6-provinces-wrong.png` });
  await waitNext(p0);

  /* ---- Russia ---- */
  await choose('russia');
  const ru = await G(() => window.__globe.quiz.pool.map((p) => p.prompt));
  check('Russia: every prompt is "City, Region, Russia"',
        ru.every((s) => s.split(', ').length >= 3 && s.endsWith(', Russia')), ru.slice(0, 4).join(' / '));
  check('Russia: Crimea and Sevastopol left out', !ru.some((s) => /Crimea|Sevastopol|Simferopol/.test(s)));
  check('Russia: pool size', ru.length > 200, ru.length);
  t = await target(); p0 = await prompt();
  await tapAt([t.lngLat[0] + 0.5, t.lngLat[1]], 6);
  await wait(300);
  check('Russia: near miss scores high', /pts$/.test(await feedback()) && +(await feedback()).match(/(\d+) pts/)[1] >= 90, await feedback());
  await wait(1000);
  await page.screenshot({ path: `${OUT}/q7-russia.png` });

  /* ---- stop ---- */
  await page.click('#btn-quiz');
  await page.click('#quiz-stop');
  await wait(400);
  check('Stop quiz: banner gone, labels back, marks cleared',
        (await G(() => document.getElementById('quiz').hidden &&
                       window.__globe.map.getLayoutProperty('country-labels', 'visibility') === 'visible')) &&
        (await marks()).length === 0 && (await page.textContent('#btn-quiz')) === 'Quiz');

  /* ---- offline ---- */
  await page.click('#btn-offline');
  await page.waitForFunction(() => document.getElementById('btn-offline').dataset.state === 'cached', null, { timeout: 90000 });
  await ctx.setOffline(true);
  await page.reload({ waitUntil: 'load' });
  await ready();
  await choose('cities');
  check('offline: quiz data loads from the cache', (await G(() => window.__globe.quiz.pool.length)) > 500);
  await ctx.setOffline(false);

  check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
