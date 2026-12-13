# Tactical Coordinate Converter

[![CI](https://github.com/moshe-sharabi/tactical-map/actions/workflows/ci.yml/badge.svg)](https://github.com/moshe-sharabi/tactical-map/actions/workflows/ci.yml)

**Live:** https://moshe-sharabi.github.io/tactical-map/

Paste a message, a coordinate or a map link, and get every point in it converted to the format you need,
on a map, with the "Bereshit map" polygons that contain it. Built for phones in the field; the UI is in Hebrew (RTL).

Everything runs in the browser, on static GitHub Pages. Nothing you paste leaves the device; the only network
requests are map tiles and, when a point is expanded, its elevation.

## Features

- **Reads** coordinates anywhere in free text, in any of these formats:

  | Format                | Examples                                                                                                 |
  | --------------------- | -------------------------------------------------------------------------------------------------------- |
  | UTM 36N (field form)  | `709643/516887`, `709643/3516887`, `709643 516887`, northing first                                       |
  | ITM (Israeli grid)    | `220333/630626`                                                                                          |
  | MGRS                  | `36R YA 09643 16886`, `36RYA0964316886`                                                                  |
  | Decimal degrees       | `31.7683, 35.2137`, `31.7683N 35.2137E`, lon/lat order                                                   |
  | Degrees-minutes(-sec) | `31°46'05.9"N 35°12'49.3"E`, `N31°46.098' E35°12.822'`                                                   |
  | Map links             | Google Maps (place, search, directions, `@` view), Waze, Apple Maps, OpenStreetMap, Bing, Govmap, `geo:` |

  Grid pairs are ambiguous (UTM or ITM, either order). The parser ranks the readings by whether they fall
  inside Israel, picks the best one and keeps the rest one tap away.

- **Converts** every point, or the whole message in place, to UTM, ITM, WGS84, DMS, MGRS, a Google Maps link
  or a Waze link, either replacing the original coordinates or showing both.
- **Names** each point from the text around it (`נקודת כינוס: 724021/547439` → "נקודת כינוס").
- **Point details:** every representation with one-tap copy, elevation, distance and bearing from the previous
  point and from your location (degrees or mils), links to Google Maps, Waze, Apple Maps and Govmap,
  rename, and remove.
- **Map:** a short list of main maps (Google satellite and hybrid, Bing, Esri, Govmap streets, topographic)
  with more behind "more maps" (Google map and terrain, Bing hybrid and roads, Esri topographic,
  OpenStreetMap) and trail overlays; Bereshit polygons for the points or all of them; drag points to move them;
  long-press to add one; route line; measure tool; your location; full screen. Each map zooms to its deepest
  real tiles and then at most two levels of digital zoom, so the map never turns blank.
- **Map image:** mark a rectangle (drag, or tap two corners), or frame the current view or the points, then
  download or share a JPEG/PNG at a chosen quality, with an estimated file size for each. The image has the
  points with their names and coordinates, optional UTM or ITM grid, Bereshit polygons, route, scale bar,
  north arrow, corner coordinates, source and date.
- **Export** to KML, GPX, GeoJSON, CSV and Evo prescription (`.pr`); **import** the same formats.
- **Share** the converted message together with a link that reopens the same points (encoded in the URL
  fragment, so no server is involved).
- Light, dark and red **night** themes; recent sessions in history; installable as an app (PWA) that works
  offline and receives text shared from other apps on Android.

### Map sources

All sources are in `js/core/layers.js`, each with the deepest zoom that has real tiles across Israel. They load
straight from the providers, which also allow drawing their tiles into the exported image (CORS).
Govmap's newer basemaps (recent aerial photos, 1:25,000 topographic, historic maps) are not included: their
server returns an empty tile unless the request comes from govmap.gov.il, which a web page cannot claim.
Apps such as OruxMaps can, because they set that header themselves. Using them here would need a proxy server.

### Short links

`maps.app.goo.gl` links do not contain the location. Resolving them means following a redirect on Google's
server, which a browser page cannot do across origins (CORS). The app explains this and asks for the full
link instead. Resolving them automatically would need a tiny proxy (for example a free Cloudflare Worker);
it is deliberately not part of this repository.

## Development

Requires Node.js 20+.

```bash
npm install
npx playwright install chromium   # first time only, for e2e tests
npm start                         # http://localhost:8080
npm test                          # unit tests (node:test)
npm run test:e2e                  # browser tests (Playwright, desktop + mobile)
npm run check                     # lint + format check + unit tests
npm run format                    # auto-format (Prettier)
```

To run the browser tests against a Chromium that is already installed (for example one bundled with another
Playwright version), set `PW_CHROMIUM_PATH` to its executable.

The site is plain static files and native ES modules, with no build step; GitHub Pages serves `main` as is.

### Project layout

```
index.html                 page markup
css/app.css                styles and design tokens (see docs/DESIGN.md)
js/app.js                  controller: state, rendering, actions
js/ui/                     DOM code: map, sheets, storage, feedback, DOM helpers
js/core/                   DOM-free logic, unit tested
  parse.js                 finds coordinates in text and names them
  links.js                 reads map links
  formats.js               output formats and message conversion
  layers.js                map sources, tile URLs, zoom limits
  snapshot.js              map image planning: tiles, quality options, grid
  points.js                applies user edits to detected points
  io.js                    import and export (KML, GPX, GeoJSON, CSV, .pr)
  share.js                 share links
js/geo/                    geodesy: transverse Mercator, UTM, ITM, MGRS, DMS, geohash, distances
data/bereshit-polygons.js  Bereshit map polygons
assets/                    fonts (IBM Plex, OFL), icons (Lucide, ISC), app icons
vendor/leaflet-1.9.4/      Leaflet (BSD-2-Clause), self-hosted
sw.js, manifest.webmanifest  offline support and install
tests/unit/                unit tests; tests/fixtures/ holds PROJ reference data
tests/e2e/                 browser tests
scripts/                   dev server, icon renderer
docs/DESIGN.md             design direction, tokens and review checklist
```

## Accuracy

The projections use the Krüger series (Karney 2011) and the EPSG:1074 datum transformation for ITM, the same one
PROJ uses by default. Unit tests compare them with PROJ (`tests/fixtures/generate_proj_reference.py`) on points from
the north of Israel to Eilat: UTM and ITM agree to under 1 mm; MGRS is checked against the `mgrs` package and
distances against PROJ's geodesic.

## Workflow

- Work happens on feature branches and lands in `main` through pull requests.
- CI (GitHub Actions) runs lint, format check, unit tests and browser tests on every PR and push to `main`.
- User-facing changes are recorded in [`CHANGELOG.md`](CHANGELOG.md). The version lives in `package.json`,
  `js/version.js` and the service worker cache name; a test keeps them in sync.

## License

[MIT](LICENSE) © Moshe Sharabi.

Bundled third-party files keep their own licenses: Leaflet (BSD-2-Clause, `vendor/leaflet-1.9.4/`),
IBM Plex fonts (SIL Open Font License 1.1, `assets/fonts/OFL.txt`) and Lucide icons (ISC, `assets/LUCIDE-LICENSE.txt`).
The Bereshit map polygons in `data/` come from the [Bereshit map project](https://yuvalbublil2.github.io/Bereshit-map/).
