# Third-party notices

The MIT licence in [`LICENSE`](LICENSE) covers Globe Study's own code only: `dist/app.js`,
`dist/app.css`, `dist/index.html`, `dist/sw.js`, `dist/diag.html`, the scripts in `build/` and the tests.
Everything below keeps its own licence. Full licence texts are in [`dist/licenses/`](dist/licenses/),
which is deployed with the site so the notices travel with the bundled code.

## Bundled software

| Component | Where | Licence |
|---|---|---|
| [MapLibre GL JS](https://maplibre.org/) 5.24.0 | `dist/vendor/maplibre-gl.js`, `.css` | BSD-3-Clause — [text](dist/licenses/maplibre-gl-LICENSE.txt) |
| [PMTiles](https://github.com/protomaps/PMTiles) 4.5.0, © 2021 Protomaps LLC | `dist/vendor/pmtiles.js` | BSD-3-Clause — [text](dist/licenses/pmtiles-LICENSE.txt) |
| [Noto Sans](https://notofonts.github.io/), © 2022 The Noto Project Authors | `dist/fonts/` (SDF glyphs rendered from the font) | SIL OFL 1.1 — [text](dist/licenses/NotoSans-OFL.txt) |

## Data

| Data | Where | Licence |
|---|---|---|
| [Natural Earth](https://www.naturalearthdata.com/) | `dist/data/world.pmtiles`, `dist/data/quiz.json`, app icon | Public domain |
| [NASA Blue Marble](https://visibleearth.nasa.gov/collection/1484/blue-marble) (via the MIT-licensed [three-globe](https://github.com/vasturiano/three-globe) package) | `dist/data/basemap.pmtiles` | Public domain |
| [Sentinel-2 cloudless 2024](https://s2maps.eu) by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024) | streamed at runtime from `tiles.maps.eox.at`, not stored in this repo | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) — non-commercial use only |

Because of the Sentinel-2 licence, a deployment that streams that imagery must stay non-commercial
(no ads, no paid access). To use Globe Study commercially, remove the `hires` source in `app.js`
or switch to EOX's 2016 mosaic (`s2cloudless_3857`, CC BY 4.0) or a commercial EOX licence.

## Inspiration

The distance-scored city quizzes are inspired by [MapTap](https://maptap.gg). Globe Study is an
independent project and is not affiliated with or endorsed by MapTap.
