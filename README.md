# Tactical Coordinate Converter

[![CI](https://github.com/moshe-sharabi/tactical-map/actions/workflows/ci.yml/badge.svg)](https://github.com/moshe-sharabi/tactical-map/actions/workflows/ci.yml)

**Live:** https://moshe-sharabi.github.io/tactical-map/

A web tool that finds UTM coordinates (zone 36N) in free-text messages and converts them to Google Maps links.
It shows the points on a map, detects which "Bereshit map" polygons contain them, and exports them to KML
and to a prescription file (`.pr`) for Evo drone controllers.

Everything runs in the browser. No data is sent anywhere except map tile requests.
The UI is in Hebrew (RTL).

## Usage

1. Paste a message containing coordinates such as `724021/547439` or `724021/3547439`.
2. Press **Convert**, or **Paste & Go** to read straight from the clipboard (`Ctrl+Enter` also converts).
3. Show the points on the map, copy the annotated text, or export to KML / `.pr`.

A point is named after the text preceding it on the same line, or the previous line if there is none.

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

The site is plain static files with no build step; GitHub Pages serves the `main` branch as is.

### Project layout

```
index.html                 page markup
css/style.css              styles
js/app.js                  UI: buttons, view state, downloads
js/map.js                  Leaflet map and base layers
js/lib/                    DOM-free logic, covered by unit tests
  coords.js                UTM -> WGS84 conversion
  parser.js                coordinate detection, point naming, safe HTML rendering
  geometry.js              point-in-polygon
  export.js                KML and .pr builders
  escape.js                HTML/XML escaping
data/bereshit-polygons.js  Bereshit map polygons
vendor/leaflet-1.9.4/      Leaflet (BSD-2-Clause), self-hosted
tests/unit/                unit tests
tests/e2e/                 browser tests
scripts/serve.js           static server for development and tests
```

## Workflow

- Work happens on feature branches and lands in `main` through pull requests.
- CI (GitHub Actions) runs lint, format check, unit tests and browser tests on every PR and push to `main`.
- User-facing changes are recorded in [`CHANGELOG.md`](CHANGELOG.md), and the version is bumped in both
  `package.json` and the `index.html` footer (a test keeps them in sync).

## Accuracy

The UTM conversion is tested against PROJ on points from the north of Israel to Eilat; the maximum error is under 10 cm.
