# Globe Study

A 3D globe for drilling world geography: country borders, country names, state/province borders,
province names and cities as independent toggles, plus quizzes. It installs as a home-screen app
(PWA), works fully offline once its data is saved, and has no backend, no accounts and no tracking.

Everything the browser needs is in `dist/`, which is a plain static site.

Built with [MapLibre GL JS](https://maplibre.org/) (globe projection), [Natural Earth](https://www.naturalearthdata.com/)
data packed into [PMTiles](https://docs.protomaps.com/pmtiles/) archives, and optional
[Sentinel-2 cloudless](https://s2maps.eu) satellite imagery. See [Credits and licences](#credits-and-licences).

---

## Features

Five toggles along the bottom, each independent:

| Toggle | Shows | Notes |
|---|---|---|
| **Borders** | international boundary lines | land boundaries only, so the coastline stays separate |
| **Countries** | country names | density scales with zoom, major countries first |
| **Province Borders** | state/province boundary lines | from zoom 2; no names, so you can drill provinces blind |
| **Provinces** | state/province names | from zoom 2.6; turn both on for the full province view |
| **Cities** | city dots and names | 7,342 places; national capitals drawn larger |

Two basemaps, behind the ⛰ button:

- **Study**: flat slate cartography with the highest label contrast.
- **Satellite**: Sentinel-2 cloudless imagery (EOX, 2024 mosaic) streamed up to tile zoom 11
  (about 76 m/pixel), over a bundled NASA Blue Marble layer that keeps working offline. Borders
  turn white and label halos thicken automatically for contrast over photography.

Also:

- **Tap anything** to identify it: country, province (if that layer is on) or city, with ISO code,
  type, continent and population.
- **Quiz**: every name label is hidden while quizzing; borders and city dots stay as clues.

  | Quiz | You tap | Scoring |
  |---|---|---|
  | **Countries** | the named country (178 sovereign states over 200k people) | streak + right/total |
  | **Islands** | the named island country (all 47) | streak + right/total |
  | **Cities** | where the city is. Prompt is *City, Country*, or *City, State, Country* for the US, Canada, Mexico, Brazil, Argentina, Australia, India, China and Russia | 0–100 by distance, running average |
  | **Provinces (BR/CN/IN/MX)** | the named state/province (126); the map frames the country first | streak + right/total |
  | **Russia** | where the Russian city is; prompt is always *City, Region, Russia* | 0–100 by distance |

  Each result stays on the map until your next tap: the right shape in blue and your tap in red,
  or for cities your tap, the answer and the great-circle line between them.

  Distance scoring is modelled on the anchors published by [MapTap](https://maptap.gg), which
  inspired the city quizzes: 100 within 22 km, 81 at 1,000 km, 0 beyond 16,250 km, with the curve
  between fitted through those points: `100 × (1 − ((d − 22) / 16228)^0.591)`.
- **↓ button**: saves both map archives (~17 MB) for offline use.
- **i button**: about, privacy note and credits.
- View, layer choices and streak are stored in the browser's local storage only.

## Privacy

There is no server-side code, no analytics and no cookies. Settings live in your browser's local
storage. The only third party the app talks to is EOX's tile service, and only in Satellite mode,
to fetch imagery tiles; like any web server it sees the requester's IP address.

## Borders and names

Borders and names are Natural Earth's, which follow its default (de facto) depiction of disputed
areas. Places in Crimea are left out of the city quiz pools, because Natural Earth files them under
Russia while most countries recognise the area as part of Ukraine.
[geoBoundaries](https://www.geoboundaries.org/) offers per-country claim variants if you need them.

---

## Deploying

Any static host that serves HTTPS and honours HTTP `Range` requests works (PMTiles reads byte ranges,
and the service worker needs HTTPS). The whole site is about 20 MB.

### Cloudflare Pages

- **Connected to this Git repo** (recommended): Cloudflare dashboard → Workers & Pages → Create →
  Pages → Connect to Git → pick the repo. Framework preset **None**, build command **empty**,
  build output directory **`dist`**. Every push to `main` then deploys.
- **Direct upload**: `npx wrangler pages deploy dist --project-name globe-study`, or drag the `dist`
  folder onto Create → Pages → Upload assets.

`dist/_headers` sets the cache policy, security headers, and `no-transform` on the archives (a CDN
that re-compresses them breaks range requests). Cloudflare Pages rejects single files over 25 MiB;
`world.pmtiles` is ~12.5 MiB and `basemap.pmtiles` ~4.8 MiB.

### Installing on a phone

iOS: Safari → **Share** → **Add to Home Screen** (the app shows a one-time hint). Android Chrome:
menu → **Add to Home screen**, or accept its prompt. Updates arrive on the next launch.

## Local development

```bash
node build/serve.js 8080      # static server with Range support
# open http://localhost:8080
```

Python's `http.server` will not work: it does not implement `Range`, so no tiles load. The service
worker registers only over HTTPS or on `localhost`.

## Tests

End-to-end checks use [Playwright](https://playwright.dev/) with headless Chromium:

```bash
npm install && npx playwright install chromium
node build/serve.js 8080 &
node test.js              # layers, tap-to-identify, quiz, service worker, offline reload
node test-provinces.js    # province border/name toggles, toolbar fit at 320–390 px
node test-quiz.js         # quiz picker and all five quiz types
sudo python3 build/fake-eox.py &   # stand-in imagery server on 127.0.0.1:443
node test-imagery.js      # Sentinel-2 layer, zoom ceiling, offline imagery fallback
```

## Rebuilding the data

Only needed for different layers, a different zoom ceiling, or newer Natural Earth.

```bash
brew install tippecanoe                                     # provides tile-join too
pip install numpy scipy freetype-py matplotlib Pillow shapely
cd build && ./build.sh
```

- `build.sh` downloads Natural Earth, runs `prep.py` to strip each feature down to the attributes the
  app reads, tiles each layer with tippecanoe, then `tile-join`s them into `world.pmtiles`.
  Point density is staged in the tiles: `prep.py` writes a per-feature `tippecanoe.minzoom` from
  Natural Earth's `SCALERANK`/`labelrank`, so places appear in importance order as you zoom.
- `make_glyphs.py` renders Noto Sans into MapLibre SDF glyph PBFs for just the five Unicode ranges
  the labels use (1.1 MB), so labels render with no font server.
- `make_basemap.py` reprojects an equirectangular Blue Marble image (from the `three-globe` npm
  package) into Web Mercator and cuts a z0–5 JPEG pyramid into `basemap.pmtiles`.
- `make_quiz.py` builds `dist/data/quiz.json`: city pools (Natural Earth scale rank ≤ 3 plus all
  capitals; Russian cities rank ≤ 6), the 126 Brazil/China/India/Mexico provinces, and the
  country and island-country lists. Each city's country and province come from point-in-polygon
  against the same polygons the map uses, so a prompt always matches what the map highlights.
- `make_icons.py` draws the app icon from real Natural Earth coastlines.

## Layout

```
dist/                        the deployable site
  index.html app.js app.css  the app
  sw.js                      service worker: shell cache, PMTiles range slicing, imagery cache
  diag.html                  self-test page for a deployment (see Troubleshooting)
  manifest.webmanifest _headers
  data/world.pmtiles         9 vector layers, z0–z7
  data/basemap.pmtiles       NASA Blue Marble raster, z0–z5
  data/quiz.json             quiz question pools
  fonts/                     Noto Sans SDF glyphs
  vendor/                    MapLibre GL JS 5.24, PMTiles 4.5 (vendored so offline works)
  licenses/                  licence texts for the bundled third-party code
  icons/
build/                       data pipeline and test servers (not deployed)
test*.js                     Playwright checks
```

## How offline works

The service worker precaches the app shell on install. The PMTiles archives are read with `Range`
requests, which the Cache API does not store usefully, so the ↓ button stores each archive whole and
the worker answers range requests by slicing it and synthesising a `206` response.

Sentinel-2 tiles you have viewed are cached (up to 3,000 tiles, oldest evicted first). Offline, a
missing tile is upscaled from the nearest cached ancestor, or left transparent so Blue Marble or the
study map shows through. Nothing is pre-downloaded: the full imagery pyramid to z11 is tens of GB.

## Troubleshooting a blank globe

If the globe renders with no land, borders or labels, the PMTiles archive did not load. Open
`/diag.html` on the deployment: it checks each asset's status, content type, encoding and range
support, gives a plain-language verdict, and has a **Reset app** button that clears the service worker
and caches. Usual causes: the archive was not uploaded (404), the host ignores `Range`, or the host
re-compresses the archive. The app now detects the last two and falls back to downloading the
archive whole (`build/serve-broken.js` reproduces both).

## Known limitations

- iOS can evict PWA storage under pressure, so offline data may occasionally need re-saving.
- Natural Earth has one label point per country, so at high zoom a country's name can be off-screen;
  tap to identify it.
- Max data zoom is 7 (displayed to 9, or 11 in Satellite mode). Not a street map.
- Satellite detail needs the network the first time, and depends on EOX's free tile service,
  which has rate limits and no uptime guarantee. If it fails, the app falls back to Blue Marble.

## Credits and licences

Globe Study's own code is [MIT licensed](LICENSE). Third-party components keep their own licences;
see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [`dist/licenses/`](dist/licenses/).

- Map data: [Natural Earth](https://www.naturalearthdata.com/) (public domain)
- Satellite imagery: [Sentinel-2 cloudless](https://s2maps.eu) by EOX IT Services GmbH (contains
  modified Copernicus Sentinel data 2024), CC BY-NC-SA 4.0, **non-commercial use only**
- Globe-scale imagery: NASA Blue Marble (public domain)
- [MapLibre GL JS](https://maplibre.org/) (BSD-3-Clause), [PMTiles](https://github.com/protomaps/PMTiles)
  (BSD-3-Clause), [Noto Sans](https://notofonts.github.io/) (SIL OFL 1.1)
- City-quiz scoring inspired by [MapTap](https://maptap.gg). Not affiliated with MapTap.
