# Changelog

All notable changes to this project are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/), and this project follows [Semantic Versioning](https://semver.org/).

## [3.9.1]

### Fixed

- In English, the details under each quality and detail level ran right to left: aligned to the wrong side, with
  the numbers next to the wrong words. In both languages a file size no longer breaks between two lines.

## [3.9.0]

### Added

- Map image of a turned map: it comes out as marked on screen, at the same angle, with the north arrow pointing
  to north. "Align to north" ("ליישר לצפון") in the map image sheet makes it north-up, as before.
- Full quality for the map image: the map's deepest detail, also past the size a browser canvas can hold (up to
  600 megapixels, as a JPEG). Before a heavy download the sheet warns about the file size, the number of tiles and
  apps that won't open it.

## [3.8.0]

### Added

- Turn the map: twist with two fingers, drag the new compass button around, or Alt and drag with a mouse (arrow
  keys on the compass turn it by 15°). The compass shows north and the direction at the top; pressing it goes
  back to north. Point numbers, labels and grid values stay upright, and every map tool works on a turned map.
- Navigation can keep the heading at the top of the map ("כיוון ההתקדמות למעלה"); the choice is remembered.

### Changed

- Showing a route from the list frames it in the part of the map that the drawer and the search bar leave free.

## [3.7.0]

### Added

- Offline maps, from the layers menu or the main menu. Download an area: mark it on the map, name it, and pick
  the detail by tile count and estimated size; the base map and the overlays turned on are saved, from zoom 6 to
  the chosen zoom. A chip on the map shows the progress and stops it; a stopped download is finished later, and
  a saved area can be downloaded again to update it.
- Without a connection the map shows saved tiles, enlarging the deepest one kept past an area's detail, and a
  chip says the device is offline. The map image uses saved tiles too.
- Save an area to a ZIP file and load it back, on this device or another (also by "open file" or by dropping it).
- Maps seen on the map are kept on the device, up to 1 GB by default (250 MB to 5 GB, or off), oldest out first.

## [3.6.1]

### Changed

- Track recording starts and stops from its own button among the map tools (beside drawing), not from the
  menu. The button shows when a recording is on.

## [3.6.0]

### Added

- Reorder routes by dragging their handle, as for points. When several routes continue the one being
  navigated, the next one down the list is taken (else the nearest), so the list's order sets the way on.

### Changed

- Track recording runs on its own, with or without navigation: start it from the menu (or the navigation
  panel), and a chip on the map shows the distance and stops it. The way is drawn on the map as it grows.
  Stopping navigation no longer stops a recording.

## [3.5.0]

### Changed

- The app is now called "מפה טקטית" (Tactical Map), in the browser tab, the installed app and the menu.
- A point's details keep only "Show on map" and "Navigate". Rename by tapping the name, remove with the
  row's delete button and reorder by dragging the handle, as for routes. The name field and the move up,
  move down and remove buttons are gone.
- A tap on a point's name edits it right away, also when the point is closed, as for a route.

## [3.4.1]

### Fixed

- The share sheet showed "null" under the name when there were no points to choose (only routes).

## [3.4.0]

### Added

- English interface: "שפה · Language" in the menu switches every label, message, sheet and map text to English,
  and the layout to left-to-right. The choice is kept. Point and route names stay as written. The sample
  message and default names ("Point 1", "Route 1") follow the language, and so does the text in a map image.

### Fixed

- Layout that assumed right-to-left (padding, alignment of coordinates) now follows the page direction.

## [3.3.3]

### Changed

- Map names and notes in the layers panel describe the map, not how it is served: the direct streets map is
  now "מפת רחובות קלה", and notes about the relay server and the 2026/2025 mix moved to the README.

### Fixed

- A press anywhere outside a route's open colours closes them, and still does what it pressed.
- Only a route's name and its pencil start a rename, not the empty row up to the delete button.
- A point's delete button sits beside its copy button again, instead of on a line of its own.

## [3.3.2]

### Changed

- A route's colour mark beside its name is the colour button: tap it to choose the colour. The separate
  "צבע" button is gone.

## [3.3.1]

### Fixed

- Icons added in a release (navigation, colour, segments, continue drawing) could stay blank until the app
  was fully restarted, because the browser kept the old icon sheet in memory. The icon sheet's URL now
  carries the version.
- Five icons (menu, pin, drag handle, up, down) were defined twice, once inside a comment.
- More space between a route or point name and its pencil (the gap never applied before).

## [3.3.0]

### Added

- Navigation chains routes: a route that starts where the current one ends (within 60 m, either end of a
  two-way route) is next, and navigation moves on to it by itself ("ציר 2 מתוך 3").
- Choose the heading source by hand while navigating: auto, compass or GPS. The choice is kept.
- Remove a point straight from its row, and undo it ("בטל" in the message). Deleting a route and clearing the
  screen can be undone too.
- Rename in place: tap a route's name (it shows a pencil); on an open point, tap its name. The separate
  rename button is gone.
- Layers: hide the Bereshit polygons of the points, and go back to the default map in one tap.

### Changed

- The navigation panel is about half as tall.
- A route's actions are an even grid of buttons, each with a small icon, and its delete button is an icon by
  its name; other secondary actions (in the
  map's boxes) are framed buttons instead of underlined text.

### Fixed

- Zoomed far out, GovMap maps disappeared; they now keep their shallowest tiles, shrunk.
- Pinching the map while navigating left the line to the target floating away from the position.
- A map image of a marked area could leave out an overlay (such as names) whose tiles stop at a shallower
  zoom than the image; the overlay is now enlarged to fit, as on the map.

## [3.2.0]

### Added

- Navigation to a point ("נווט" in its details) or along a route ("נווט" in the routes list): distance, an arrow
  to the target, bearing, time to arrive and speed, in a panel at the top. Along a route: the next vertex,
  what is left, and an alarm (vibration and a message) after a few fixes off the route, with the side and the
  distance. A two-way route starts from its end nearer to you.
- The heading comes from the compass, corrected to true north. While moving, the GPS course takes over when
  there is no compass, no permission for it (iPhone asks; a button asks again), its accuracy is poor, or it
  keeps disagreeing with the way you actually move (a magnet, a vehicle, no calibration). The panel always
  says which source is used, and warns when the compass is missing, denied or suspect.
- Record the way you walk ("הקלט מסלול" while navigating, or from the menu): saved as a directed route when
  you stop, and kept even if the page was closed while recording.
- The screen stays on while navigating, where the browser allows it.

### Fixed

- Messages (toasts) on phones showed at the top over the search bar instead of above the drawer.

## [3.1.0]

### Added

- Routes: name a route, pick one of eight colours and mark it directed (arrows along it) right in the drawing
  box. In the list: recolour, make directed and reverse. Colour and direction travel in share links, KML and
  GeoJSON, and show in the map image.
- Share a chosen set: name it, tick the points and routes, and send it as a link or as a KML or GPX file that
  opens later through "open file".
- Clear the screen in one tap, after a confirmation (the message stays in history).
- The original sample message (three springs) is back, one tap away in the composer.
- Overlays: mountain bike and cycling trails, roads and names from Google and Esri, boundaries and place names,
  and hillshade, all listed under "layers". A UTM or ITM coordinate grid on the map, with its values.

### Changed

- The main aerial photo is GovMap's latest: 2026, and 2025 tile by tile where 2026 is missing (the far south)
  or blurry. The 2025 photo is under "more maps".
- UTM and Google stay as buttons; the other formats moved to a list. Point details show UTM, the chosen format
  and the source format, with the rest folded away.

## [3.0.0]

### Changed

- The map is now the whole screen. The message moved to a search bar at the top (tap it to open the message
  and the converted text); the points, formats and routes are in a drawer at the bottom that drags between
  its summary line, half and full height. The same on desktop, as a column on the right.
- On touch screens the zoom buttons are hidden (pinch to zoom).
- The theme is chosen in the menu; history also opens from the menu.

### Added

- Pin points on the map: a crosshair with its live coordinate; move the map and pin, as many times as needed.
- Reorder points by dragging their handle, or with "move up / down" in the point details. The order is kept,
  and used by the map numbers, the route line, exports and share links.

### Fixed

- The full screen button did nothing on phones. It now uses the browser's full screen, and is hidden where the
  browser does not offer it (iPhone).

## [2.2.2]

### Fixed

- Moving the map with two fingers while drawing a route freehand added points to the route.

## [2.2.1]

### Fixed

- A new release could take up to 10 minutes to show, because the offline worker read files through the
  browser's cache. It now checks each file with the server (offline still works).

## [2.2.0]

### Added

- Routes: draw on the map by tapping vertices or freehand with a finger or mouse, with undo. Length and every
  leg's distance and bearing on the map and in the list; rename, continue and delete. Routes are kept between
  visits, travel in share links, export to and import from KML, GPX and GeoJSON, and appear in the map image.
- Short links (`maps.app.goo.gl` and the like) open automatically through the site's Cloudflare Worker.
- GovMap maps through the Worker: the 2025 aerial photo, the 2026 streets map and the 1:25,000 topographic map
  in the main menu; aerials from 2003 to 2026, infrared, English streets, the 1935 map and a labels overlay
  under "more maps".

### Fixed

- Marking the map image area by dragging a finger did not work on phones.
- The 1:25,000 map (tiles from zoom 14) shows a stand-in map and a "zoom in" note when zoomed out.

## [2.1.0]

### Added

- Map image: mark an area by dragging or by tapping two corners (or use the view or the points), choose the
  quality with an estimated file size, and download or share a JPEG/PNG with the points, their names and
  coordinates, an optional UTM or ITM grid, polygons, route, scale bar, north arrow and caption.
- More maps behind a "more maps" section: Google map and terrain, Bing hybrid and roads, Esri topographic,
  OpenStreetMap; hiking and mountain-bike trail overlays.
- A "digital zoom" notice when the map enlarges the deepest real tiles.

### Fixed

- Zooming past a map's deepest tiles showed a blank map (Govmap beyond zoom 15, Esri and Bing placeholders
  past 18/19). Each map now enlarges its last real tiles, and zoom stops two levels later.
- A map tile that fails on one server is retried on the provider's other servers.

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
