# Design direction

This document is the source of truth for how the app looks and behaves. Every screen follows it.
If a change needs to break a rule here, change this document in the same PR and say why.

## Who uses it, and where

- Reservists, soldiers, drone operators and hikers who receive coordinates in WhatsApp messages
  and need them on a map, in another format, or on a drone controller. Usually within seconds.
- On a phone, outdoors. Often in direct sunlight, sometimes at night, sometimes with gloves.
- The UI language is Hebrew (RTL). Coordinates, links and format names are Latin and LTR.

The product is an **instrument**, not a website. It should feel like a good field tool:
precise, legible, quiet, fast. Nothing on screen exists for decoration.

## Principles

1. **The data is the interface.** Coordinates are the largest, highest-contrast thing on screen.
   Chrome (buttons, labels, borders) recedes.
2. **One signal color.** The interface is monochrome. A single high-visibility orange marks _your
   points_: their numbers in the list, their markers on the map, the active selection. Nothing else
   is orange. When you see orange, it is a point you pasted.
3. **Readable in sunlight.** Light theme by default: near-white surfaces, near-black ink, body text
   at 16px or larger, contrast at WCAG AA or better everywhere, AAA for coordinates.
4. **Night is a deliberate mode, not a dark skin.** A red night theme preserves dark adaptation:
   everything, including map tiles, is rendered in dim red on black.
5. **No guessing games.** Every detected coordinate shows what it was detected as (UTM, ITM,
   Google link...) and can be re-interpreted with one tap if the guess was wrong.
6. **Thumb reach.** Primary actions live at the bottom of the screen on mobile. Touch targets are
   at least 44 × 44 px.

## Themes

Three themes, chosen automatically from the system setting and switchable from the header.

| Token          | Light     | Dark      | Night (red) | Role                                        |
| -------------- | --------- | --------- | ----------- | ------------------------------------------- |
| `--bg`         | `#eceef0` | `#0d1013` | `#000000`   | Page background                             |
| `--surface`    | `#ffffff` | `#15191d` | `#0a0000`   | Panels, inputs                              |
| `--ink`        | `#0f1215` | `#e6e9ec` | `#ff4a3d`   | Primary text, coordinates                   |
| `--ink-2`      | `#4f5862` | `#98a1ab` | `#e04034`   | Secondary text, labels                      |
| `--line`       | `#d3d8dd` | `#262c32` | `#3a0d0a`   | Hairlines, input borders                    |
| `--signal`     | `#e2520c` | `#ff6b21` | `#ff4a3d`   | Your points only                            |
| `--on-signal`  | `#ffffff` | `#0d1013` | `#000000`   | Text on a signal fill (point numbers)       |
| `--primary`    | `#0f1215` | `#e6e9ec` | `#4a0f0a`   | Primary button fill: ink, not a brand color |
| `--on-primary` | `#ffffff` | `#0d1013` | `#ff4a3d`   | Primary button text                         |
| `--overlay`    | `#0a7ea8` | `#38bdf8` | `#b3342b`   | Reference overlays (Bereshit polygons)      |
| `--route`      | `#7c3aed` | `#c4b5fd` | `#ff4a3d`   | Default route colour; every route at night  |
| `--danger`     | `#b42318` | `#f97066` | `#ff4a3d`   | Errors, destructive actions                 |

Rules:

- `--signal` is never used for buttons, links, backgrounds or decoration.
- The primary button is ink-colored. It is the strongest element on screen because of contrast, not hue.
  In the night theme it is a dark red fill with bright red text, so it doesn't glare.
- Routes take one of eight user-picked colours (violet by default; orange is not offered, it stays for
  points). In the night theme every route is drawn in `--route`.
- Map tiles are filtered in the night theme (`grayscale → sepia → hue-rotate → dim`) so the map
  doesn't break dark adaptation.

## Typography

- **IBM Plex Sans Hebrew** for UI text. Plex has an engineering heritage and an instrument-like
  rhythm, and it has a real Hebrew design (not a fallback). Weights 400, 500, 600.
- **IBM Plex Mono** for every coordinate, number and format label. Fixed-width digits keep columns
  aligned and make transposed digits easy to spot. Weights 400, 500, 600.
- Self-hosted, Hebrew + Latin subsets only, `font-display: swap`.

Scale (px): `12 / 13.5 / 16 / 20 / 26`. Body text is 16 (also prevents iOS zoom on inputs).
Coordinates in the point list are 16 mono, weight 500.

Format labels (`UTM`, `ITM`, `MGRS`) are mono, 12px, letter-spacing `0.06em`.

## Shape and space

- 4 px spacing grid. Common steps: 4, 8, 12, 16, 24, 32.
- Radius: 3 px for buttons and inputs, 0 for list rows, 4 px for floating map controls. No pills
  except point-number badges (circles, because they echo map markers).
- Hairline borders (1 px `--line`) group things. No drop shadows in the panel; only floating map
  controls cast a small shadow, because they do float over imagery.
- No cards. The point list is a ruled list. Rows expand in place.

## Icons

Lucide icons (ISC), inlined as an SVG sprite, 20 px, stroke 1.75. Line style only. No emoji
anywhere in the UI.

## Motion

- 120 ms, `cubic-bezier(0.2, 0.7, 0.2, 1)` for state changes (row expand, sheet open).
- Nothing animates unless state changes. Respect `prefers-reduced-motion`.

## Layout

The map is the whole screen; everything else floats over it.

1. **Search bar** at the top: menu, the message's first line (tap to open the composer), paste.
2. **Composer** (a sheet): the message, paste, history, and the whole message converted to the target
   format. Results update as you type or paste.
3. **Map tools**, a column on the left: layers, compass, zoom (hidden on touch screens), fit, location, pin, route,
   measure, map image, full screen (only where the browser offers it).
   **Compass:** a needle whose filled half points north, in ink (not orange or red), with the direction at the top
   of the map in figures when it isn't north. Pressing it goes back to north; dragging around it turns the map.
   On a turned map, what is read (numbers, labels, grid values, tooltips) stays upright and what points on the
   ground (route arrows, the heading cone) turns with it. A pinch turns the map only past 10°, and stops at north.
4. **Drawer** at the bottom with three heights: _peek_ (the summary line: point count, Bereshit cells, copy,
   share, export), _half_ and _full_. Drag or tap its head to move it; arrow keys on the grip. Inside:
   the target format (`UTM` and `Google` as buttons, the rest in a list), the points (ruled list,
   with a drag handle to reorder) and the routes.
5. **Navigation:** a panel takes the search bar's place: the target, the distance (large, mono), an arrow on a
   dial (relative to the heading; north-up with a dashed dial when there is no heading), the heading source
   and its warnings in `--danger`, and record / heading-up / follow buttons. The drawer drops to its summary line.
6. **Pin mode:** a crosshair fixed in the middle of the uncovered part of the map, with its coordinate live
   in the readout; the map moves under it and "נעץ כאן" adds a point.

The part of the map left uncovered (below the search bar, beside the tools, above the drawer) is the map's
working area: framing points, centring on one and the crosshair all use it.

**Desktop (≥ 960 px):** the same, with the search bar and the drawer as a 400 px column on the right
(RTL start); the drawer opens to half height.

## Copy

- Short and specific. Sentence case for Latin text. Verbs: הדבק, העתק, שתף, ייצא.
- Numbers are real and specific ("3 נקודות · 2 פוליגונים"), never decorative.
- Errors say what happened and what to do next.

## Review checklist

Run before merging any UI change:

- [ ] Orange appears only on points (list numbers, markers, selection)
- [ ] No emoji, no gradients, no glow, no decorative shadows, no cards
- [ ] Every coordinate is in Plex Mono and LTR-isolated inside RTL text
- [ ] Contrast AA or better in all three themes; coordinates AAA in light and dark
- [ ] Touch targets ≥ 44 px; primary actions reachable by thumb on mobile
- [ ] Focus states visible; everything works with keyboard
- [ ] Looks right in light, dark and night, on a 360 px phone and on desktop
