# Changelog

All notable changes to this project are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/), and this project follows [Semantic Versioning](https://semver.org/).

## [2.0.0]

A redesign from scratch: new interface, new coordinate engine, and many more formats. Every v1 feature is kept.

### Added

- Reads ITM, MGRS, decimal degrees, DMS and map links (Google Maps, Waze, Apple Maps, OpenStreetMap, Bing,
  Govmap, `geo:`) in addition to UTM, including reversed order. Ambiguous grid pairs can be re-read as another format.
- Converts to UTM, ITM, WGS84, DMS, MGRS, Google Maps or Waze links, per point or for the whole message
  (replace or side by side).
- Point details: all representations, elevation, distance and bearing (degrees or mils), links to map apps,
  rename and remove.
- Map: more base layers, drag to move, long-press to add, route line, measure tool, my location.
- Export to GPX, GeoJSON and CSV; import KML, GPX, GeoJSON, CSV and `.pr` files.
- Share links that reopen the same points; Android share target.
- Light, dark and night (red) themes; session restore and history; offline support and install (PWA).

### Changed

- New interface designed for phones in the field (see `docs/DESIGN.md`), with self-hosted IBM Plex fonts and
  Lucide icons.
- UTM is computed with the Krüger series and checked against PROJ.
- Conversion happens as you type; there is no Convert button.

### Notes

- `maps.app.goo.gl` short links cannot be resolved by a static site; the app asks for the full link.

## [1.2.0]

### Fixed

- **Security:** pasted text was inserted into the page as unescaped HTML, so a message containing e.g.
  `<img onerror=...>` executed script. All text, including map popups, is now escaped.
- KML export produced invalid XML when a point name contained `&` or `<`.
- Coordinates were matched inside longer digit runs: `1234567/654321` yielded a bogus point `234567/654321` in the sea.
- In full-screen mode the bottom panel covered the "exit full screen" button; it now sits at the top of the screen.
- Google satellite tiles were requested over `http`; they now use `https`.
- Export file names now take both date and time from local time (the date used to be UTC).

### Changed

- Split the single HTML file into modules: logic, map, UI and data.
- Leaflet is self-hosted instead of loaded from unpkg.
- Copy uses `navigator.clipboard` with a legacy fallback.
- Errors are shown in the status line instead of `alert()`.
- Buttons are keyboard-accessible; `Ctrl+Enter` converts.

### Added

- Unit tests (`node:test`) and browser tests (Playwright, desktop and mobile).
- ESLint, Prettier and GitHub Actions CI.
- README, CHANGELOG, Dependabot and a pull request template.

## [1.1.2]

Last single-file version.
