# Tactical Map

[![CI](https://github.com/moshe-sharabi/tactical-map/actions/workflows/ci.yml/badge.svg)](https://github.com/moshe-sharabi/tactical-map/actions/workflows/ci.yml)

**Live:** https://moshe-sharabi.github.io/tactical-map/

Paste a message, a coordinate or a map link, and get every point in it converted to the format you need,
on a map, with the "Bereshit map" polygons that contain it. Built for phones in the field; the UI is in Hebrew (RTL), with an English option (LTR) in the menu.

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

- **Map first:** the map fills the screen. A search bar on top takes the message; a drawer at the bottom
  holds the points, and drags between its summary line, half and full height.
- **Pin points on the map:** move the map under a crosshair (its coordinate shows live, in the chosen format)
  and pin as many points as you like, or long-press anywhere.
- **Reorder points** by dragging their handle (finger or mouse) or with "move up / down" in the details.
  The order carries into the list, the map numbers, the route line, exports and share links.
- **Converts** every point, or the whole message in place, to UTM, ITM, WGS84, DMS, MGRS, a Google Maps link
  or a Waze link, either replacing the original coordinates or showing both. UTM and Google are one tap away;
  the rest are in a list.
- **Names** each point from the text around it (`נקודת כינוס: 724021/547439` → "נקודת כינוס").
- **Point details:** UTM, the chosen format and the source format with one-tap copy (the rest folded away), elevation, distance and bearing from the previous
  point and from your location (degrees or mils), links to Google Maps, Waze, Apple Maps and Govmap,
  rename, and remove.
- **Map:** a short list of main maps (Google satellite and hybrid, Bing, Esri, and from GovMap the latest aerial
  photo, the 2026 streets map and the 1:25,000 topographic map) with more behind "more maps" (GovMap aerials
  from 2003 to 2026, infrared, English streets and the 1935 map; Google map and terrain, Bing hybrid and roads,
  OpenTopoMap, Esri topographic, OpenStreetMap). The latest aerial is GovMap's 2026 photo, and the 2025 one
  where 2026 is missing or blurry (picked tile by tile by the Worker). Overlays: hiking, mountain bike and
  cycling trails, roads and names (Google, GovMap, Esri), boundaries and place names, and hillshade. A UTM or
  ITM coordinate grid with its values; Bereshit polygons for the points or all of them; drag points to move them;
  long-press to add one; route line; measure tool; your location; full screen (where the browser offers it). Each map zooms to its deepest
  real tiles and then at most two levels of digital zoom, so the map never turns blank.
- **Turn the map:** twist with two fingers, drag the compass button around, or Alt and drag with a mouse; press the
  compass to go back to north. Numbers, labels and grid values stay upright, and all the tools (pinning, dragging
  points, drawing, measuring, marking an area) work on a turned map.
- **Routes:** draw a route on the map by tapping its vertices or freehand with a finger or mouse (two fingers
  still pan and zoom), with undo. Name it, pick one of eight colours and mark it directed (arrows along it)
  while drawing. Each route shows its length and every leg's distance and bearing; routes can be renamed,
  recoloured, reversed, continued and deleted, and they go into share links, KML/GPX/GeoJSON files (colour and
  direction included) and the map image.
- **Navigation** to a point or along a route: distance, an arrow to the target, bearing, time and speed; the
  next vertex and an off-route alarm along a route. The heading is the compass (true north), and the GPS course
  while moving when the compass is missing, not permitted or wrong; the panel shows which one is used. Routes that
  continue one another are navigated in a row; when several continue one, the list's order (drag a route's
  handle) picks the next. The heading source can also be chosen by hand, and the map can turn with the heading.
- **Track recording,** apart from navigation (from the record button among the map tools, or the navigation panel): a chip on the map shows
  the distance and stops it, the way is drawn as it grows, and it is kept as a route. A page closed while
  recording leaves the track for the next visit. The screen stays on. Works while the page is open in front (browsers stop location in
  the background).
- **Map image:** mark a rectangle (drag, or tap two corners), or frame the current view or the points, then
  download or share a JPEG/PNG at a chosen quality, with an estimated file size for each. Full
  quality goes to the map's deepest detail, up to 600 megapixels, with a warning when the file is heavy. On a turned
  map the image comes out at the same angle, or aligned to north if chosen. The image has the
  points with their names and coordinates, optional UTM or ITM grid, Bereshit polygons, route, scale bar,
  north arrow, corner coordinates, source and date.
- **Offline maps** (layers menu or main menu, "מפות אופליין"):
  - **Download an area:** mark it on the map as for the map image, name it, and pick the detail (each
    level shows its tile count and estimated size). The base map on screen and the overlays turned on are
    saved, from zoom 6 down to the chosen zoom. A chip on the map shows the progress and stops it; a stopped
    or cut-short download is kept in part and finished later, and a saved area can be downloaded again to update it.
  - **Without a connection** the map shows the saved tiles, and past an area's detail it enlarges the deepest
    one kept. A chip says the device is offline. The map image uses saved tiles too.
  - **Save to a file and load it back** (to move an area to another device, or keep a copy): a ZIP with
    `metadata.json` and a plain `tiles/<map>/<z>/<x>/<y>` tree, so any ZIP tool opens it. Load it from the
    offline maps screen, "open file", or by dropping it on the window.
  - **Maps seen** on the map are kept too (on by default, up to 1 GB, adjustable from 250 MB to 5 GB, oldest
    out first, clearable). Saved areas don't count against this limit and stay until deleted. The site asks the
    browser to keep its storage under pressure.
  - Tiles are stored in IndexedDB. OpenStreetMap, OpenTopoMap and Waymarked Trails are run by volunteers whose
    terms forbid bulk downloads: their tiles seen on the map are kept, but areas aren't downloaded from them.
- **Export** to KML, GPX, GeoJSON, CSV and Evo prescription (`.pr`); **import** the same formats.
- **Share** a named set of the points and routes you choose: as a link that reopens them (encoded in the URL
  fragment, so no server is involved), or as a KML or GPX file to open later in this site or another app.
- **Clear the screen** in one tap, after a confirmation; the message stays in history. The original sample
  message is one tap away in the composer.
- Light, dark and red **night** themes; recent sessions in history; installable as an app (PWA) that works
  offline and receives text shared from other apps on Android.

### Map sources

All sources are in `js/core/layers.js`, each with the zoom range that has real tiles across Israel (measured).
Most load straight from the providers, which also allow drawing their tiles into the exported image (CORS).
GovMap's basemaps return an empty tile unless the request comes from govmap.gov.il, which a web page cannot
claim, so they load through the Worker below, which adds that header (as apps such as OruxMaps do). The light
streets map ("מפת רחובות קלה") is GovMap's public CDN, loaded directly without the Worker, up to zoom 15. A map whose
tiles start at a deeper zoom (the 1:25,000 map starts at 14) shows a stand-in map when zoomed further out.

### Cloudflare Worker

`worker/` is a small Cloudflare Worker (free plan) at `https://tactical-map.tactical-map.workers.dev`:

- `GET /resolve?url=<short link>` follows a `maps.app.goo.gl` (or `goo.gl/maps`, `g.co/maps`, `maps.apple`)
  link to the full map link, which the app then reads. A browser page can't do this itself (CORS).
- `GET /govmap/<tile path>` relays a GovMap tile with the Referer GovMap requires, cached for a week.

It answers only the site and `localhost` (by `Origin`/`Referer`), relays only GovMap tile paths, and follows
redirects only through Google and Apple map hosts. Without it the app still works: short links fall back to
asking for the full link, and the GovMap layers stay blank.

Deploy with an API token that has the "Edit Cloudflare Workers" permission:

```bash
CLOUDFLARE_API_TOKEN=... npm run deploy:worker
```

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

### Interface language

The interface is written in Hebrew, and each Hebrew string is its own key. `js/i18n/en.js` maps it to English.
Fixed strings passed to `h()` (text, title, aria-label, placeholder) and to `toast()` are translated as they are
drawn; strings with values use `t('{n} נקודות', { n })`, `plural()` and `joinAnd()`. The static markup in
`index.html` is translated once at start. Choosing a language in the menu saves it and reloads the page, which
then runs left to right. User data (point and route names, messages) is never translated. A unit test fails
when a Hebrew string in the code or in `index.html` has no English entry, or an entry loses a placeholder.

### Project layout

```
index.html                 page markup
css/app.css                styles and design tokens (see docs/DESIGN.md)
js/app.js                  controller: state, rendering, actions
js/ui/                     DOM code: map, route drawing, navigation, track recording, map image, offline maps
                           (tile-store.js: tiles in IndexedDB; tiles.js: loading a tile; offline.js: downloads and
                           files), sheets, storage, feedback, DOM helpers
                           (rotation.js: turning Leaflet's canvas under the screen)
js/core/                   DOM-free logic, unit tested
  parse.js                 finds coordinates in text and names them
  links.js                 reads map links
  formats.js               output formats and message conversion
  layers.js                map sources, tile URLs, zoom limits
  snapshot.js              map image planning: tiles, quality options, grid
  jpeg.js                  JPEG encoder that takes an image in strips, for images larger than a canvas
  offline.js               offline areas: tiles per zoom, detail choices and sizes, the ZIP file
  points.js                applies user edits to detected points
  io.js                    import and export (KML, GPX, GeoJSON, CSV, .pr)
  share.js                 share links
  route.js                 drawn routes: legs, freehand simplification, link encoding
  nav.js                   navigation: heading from compass and GPS, route progress and chaining, track recorder
  rotation.js              geometry of a turned map: screen to map points, framing, twisting
  worker.js                the Cloudflare Worker's address, short link resolving
js/i18n/                   interface language: i18n.js (t, plural, joinAnd) and en.js, the English dictionary
js/geo/                    geodesy: transverse Mercator, UTM, ITM, MGRS, DMS, geohash, distances
data/bereshit-polygons.js  Bereshit map polygons
assets/                    fonts (IBM Plex, OFL), icons (Lucide, ISC), app icons
vendor/leaflet-1.9.4/      Leaflet (BSD-2-Clause), self-hosted
sw.js, manifest.webmanifest  offline support and install
tests/unit/                unit tests; tests/fixtures/ holds PROJ reference data
tests/e2e/                 browser tests
worker/                    Cloudflare Worker: short links and GovMap tiles
scripts/                   dev server, icon renderer, Worker deploy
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
