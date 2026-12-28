/**
 * Planning for the map image export: Web Mercator pixel math, which tiles to fetch at which zoom,
 * image size limits, scale and coordinate grid. DOM-free; js/ui/snapshot.js does the drawing.
 */
import { fromItm, toItm } from '../geo/itm.js';
import { fromUtm, toUtm, ISRAEL_ZONE } from '../geo/utm.js';
import { rotate, viewExtent } from './rotation.js';

export const TILE_SIZE = 256;
const EARTH_RADIUS = 6378137;

/**
 * Canvas limits that hold on every current browser, iOS Safari being the tightest
 * (16,777,216 pixels in total). The footer is part of the canvas, so leave room for it.
 */
export const MAX_SIDE = 8192;
export const MAX_PIXELS = 16_000_000;

/**
 * Limits of a large image, which is written in strips and not held on one canvas: JPEG's side, and a
 * size (some 9,000 tiles) past which it takes too long and hardly anything opens it.
 */
export const MAX_LARGE_SIDE = 65_000;
export const MAX_LARGE_PIXELS = 600_000_000;
/** From this estimated size on, a download comes with a warning. */
export const HEAVY_BYTES = 30e6;

/** Global pixel coordinates at zoom z (Web Mercator, 256-pixel tiles). */
export function project(lat, lon, z) {
  const size = TILE_SIZE * 2 ** z;
  const sin = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180);
  return {
    x: ((lon + 180) / 360) * size,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
  };
}

export function unproject(x, y, z) {
  const size = TILE_SIZE * 2 ** z;
  const n = Math.PI - (2 * Math.PI * y) / size;
  return { lat: (180 / Math.PI) * Math.atan(Math.sinh(n)), lon: (x / size) * 360 - 180 };
}

/** Ground meters per image pixel at a latitude. */
export function metersPerPixel(lat, z) {
  return (2 * Math.PI * EARTH_RADIUS * Math.cos((lat * Math.PI) / 180)) / (TILE_SIZE * 2 ** z);
}

/**
 * @typedef {{ south: number, west: number, north: number, east: number }} Bounds
 * @typedef {{ zoom: number, left: number, top: number, width: number, height: number,
 *   tiles: Array<{ x: number, y: number, dx: number, dy: number }>,
 *   turn?: { bearing: number, x: number, y: number } }} Plan  turn: for a turned image, its middle in the box
 */

/** Normalizes two corners in any order into bounds. */
export function boundsFrom(a, b) {
  return {
    south: Math.min(a.lat, b.lat),
    north: Math.max(a.lat, b.lat),
    west: Math.min(a.lon, b.lon),
    east: Math.max(a.lon, b.lon),
  };
}

/**
 * An area turned with the map: a rectangle around a middle, with `bearing` at its top. The sides are
 * in pixels at zoom 0.
 * @typedef {{ lat: number, lon: number, bearing: number, width: number, height: number }} Frame
 */

/** The image size of an area at a zoom. @param {Bounds | Frame} area @param {number} zoom */
export function imageSize(area, zoom) {
  if ('bearing' in area)
    return {
      width: Math.max(1, Math.round(area.width * 2 ** zoom)),
      height: Math.max(1, Math.round(area.height * 2 ** zoom)),
    };
  const nw = project(area.north, area.west, zoom);
  const se = project(area.south, area.east, zoom);
  return {
    width: Math.max(1, Math.ceil(se.x) - Math.floor(nw.x)),
    height: Math.max(1, Math.ceil(se.y) - Math.floor(nw.y)),
  };
}

/** The tiles over a rectangle of global pixels. */
function tilesOver(left, top, width, height, zoom) {
  const tiles = [];
  const last = 2 ** zoom - 1;
  for (let ty = Math.floor(top / TILE_SIZE); ty <= Math.floor((top + height - 1) / TILE_SIZE); ty++) {
    if (ty < 0 || ty > last) continue;
    for (let tx = Math.floor(left / TILE_SIZE); tx <= Math.floor((left + width - 1) / TILE_SIZE); tx++) {
      tiles.push({
        x: ((tx % (last + 1)) + last + 1) % (last + 1),
        y: ty,
        dx: tx * TILE_SIZE - left,
        dy: ty * TILE_SIZE - top,
      });
    }
  }
  return tiles;
}

/**
 * Image size and tiles for an area at a zoom. For a turned area, `left`, `top` and the tiles' places
 * are those of the north-up box around it, and `turn` says how the image lies in that box.
 * @param {Bounds | Frame} area
 * @param {number} zoom
 * @returns {Plan}
 */
export function planSnapshot(area, zoom) {
  const { width, height } = imageSize(area, zoom);
  if (!('bearing' in area)) {
    const nw = project(area.north, area.west, zoom);
    const left = Math.floor(nw.x);
    const top = Math.floor(nw.y);
    return { zoom, left, top, width, height, tiles: tilesOver(left, top, width, height, zoom) };
  }
  const c = project(area.lat, area.lon, zoom);
  const box = viewExtent({ x: width, y: height }, area.bearing);
  const left = Math.floor(c.x - box.x / 2);
  const top = Math.floor(c.y - box.y / 2);
  const turn = { bearing: area.bearing, x: c.x - left, y: c.y - top };
  const plan = { zoom, left, top, width, height, turn, tiles: [] };
  plan.tiles = tilesOver(left, top, Math.ceil(box.x) + 1, Math.ceil(box.y) + 1, zoom).filter((tile) => {
    const r = tileExtent(plan, tile);
    return r.x1 > 0 && r.x0 < width && r.y1 > 0 && r.y0 < height;
  });
  return plan;
}

/**
 * The image rectangle around a tile.
 * @param {Plan} plan
 * @param {{ dx: number, dy: number }} tile
 */
export function tileExtent(plan, tile) {
  const half = TILE_SIZE / 2;
  const c = boxToImage(plan, tile.dx + half, tile.dy + half);
  const r = viewExtent({ x: half, y: half }, plan.turn?.bearing ?? 0);
  return { x0: c.x - r.x, x1: c.x + r.x, y0: c.y - r.y, y1: c.y + r.y };
}

/** From a place in the north-up box to the image. */
function boxToImage({ turn, width, height }, x, y) {
  if (!turn) return { x, y };
  const d = rotate({ x: x - turn.x, y: y - turn.y }, -turn.bearing);
  return { x: d.x + width / 2, y: d.y + height / 2 };
}

/** Pixel position of a point inside a plan's image. */
export function toImage(plan, lat, lon) {
  const p = project(lat, lon, plan.zoom);
  return boxToImage(plan, p.x - plan.left, p.y - plan.top);
}

/** The place at a pixel of a plan's image. */
export function fromImage(plan, x, y) {
  const { turn, width, height } = plan;
  if (turn) {
    const d = rotate({ x: x - width / 2, y: y - height / 2 }, turn.bearing);
    [x, y] = [d.x + turn.x, d.y + turn.y];
  }
  return unproject(x + plan.left, y + plan.top, plan.zoom);
}

/** The north-up bounds around a turned area. @param {Frame} frame @returns {Bounds} */
export function frameBounds(frame) {
  const c = project(frame.lat, frame.lon, 0);
  const box = viewExtent({ x: frame.width, y: frame.height }, frame.bearing);
  return boundsFrom(unproject(c.x - box.x / 2, c.y - box.y / 2, 0), unproject(c.x + box.x / 2, c.y + box.y / 2, 0));
}

export function fitsLimits(width, height) {
  return width <= MAX_SIDE && height <= MAX_SIDE && width * height <= MAX_PIXELS;
}

const QUALITY_NAMES = ['רגילה', 'גבוהה', 'גבוהה מאוד', 'מקסימלית'];
const LARGE_QUALITY = 'גדולה';
const FULL_QUALITY = 'מלאה';

/**
 * Up to four quality choices for an area: zoom levels whose image fits the canvas limits,
 * ending at the source's deepest real zoom (zooming further only enlarges pixels). When that zoom
 * doesn't fit, it follows as a `large` choice, written in strips; and when it is too big even so
 * (`tooBig`), the deepest zoom that can be written comes before it.
 * @param {Bounds | Frame} bounds
 * @param {{ maxNativeZoom: number, minNativeZoom?: number }} source
 * @param {number} viewZoom  zoom of the map on screen
 * @param {number} [footer=0] extra image height for the caption
 */
export function qualityOptions(bounds, source, viewZoom, footer = 0) {
  const lat = 'bearing' in bounds ? bounds.lat : (bounds.north + bounds.south) / 2;
  const option = (zoom) => ({ zoom, ...imageSize(bounds, zoom), mpp: metersPerPixel(lat, zoom) });
  const fitting = (o) => fitsLimits(o.width, o.height + footer);
  const fits = [];
  for (let z = Math.max(1, source.minNativeZoom ?? 1, Math.round(viewZoom) - 1); z <= source.maxNativeZoom; z++) {
    const o = option(z);
    if (!fitting(o)) break;
    fits.push(o);
  }
  // A huge area may not fit even at the screen zoom: step out until it does.
  for (let z = Math.min(source.maxNativeZoom, Math.round(viewZoom)) - 2; !fits.length && z >= 1; z--) {
    const o = option(z);
    if (fitting(o)) fits.push(o);
  }
  const chosen = fits.slice(-4);
  const names = QUALITY_NAMES.slice(QUALITY_NAMES.length - chosen.length);
  const options = chosen.map((o, i) => ({ ...o, name: names[i] }));

  const full = source.maxNativeZoom;
  const deepest = chosen.at(-1)?.zoom ?? 0;
  if (deepest === full) {
    options[options.length - 1].name = FULL_QUALITY;
    return options;
  }
  // The caption strip under a wide image is about a thirtieth of its width.
  const writable = (o) =>
    o.width <= MAX_LARGE_SIDE &&
    o.height + o.width / 30 + 200 <= MAX_LARGE_SIDE &&
    o.width * o.height <= MAX_LARGE_PIXELS;
  const last = option(full);
  if (!writable(last)) {
    let z = full - 1;
    while (z > deepest && !writable(option(z))) z--;
    if (z > deepest) options.push({ ...option(z), name: LARGE_QUALITY, large: true });
  }
  options.push({ ...last, name: FULL_QUALITY, large: true, tooBig: !writable(last) });
  return options;
}

/** The option nearest one level above the screen zoom: sharp, but not the slowest. */
export function defaultQuality(options, viewZoom) {
  const usual = options.filter((o) => !o.large);
  if (!usual.length) return null;
  const target = Math.round(viewZoom) + 1;
  return usual.reduce((best, o) => (Math.abs(o.zoom - target) < Math.abs(best.zoom - target) ? o : best));
}

/** A round scale-bar length near a target ground length. */
export function niceLength(meters) {
  const p = 10 ** Math.floor(Math.log10(meters));
  for (const m of [5, 2, 1]) if (m * p <= meters) return m * p;
  return p;
}

const GRID_STEPS = [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];

/**
 * Coordinate grid lines over an area: lines of constant easting and northing of UTM zone 36 or ITM,
 * sampled into polylines of lat/lon points (they are slightly curved in Web Mercator). About 4 to 10
 * lines each way, at a round step.
 * @param {Bounds} bounds
 * @param {'utm'|'itm'} system
 * @returns {{ step: number, lines: Array<{ axis: 'e'|'n', value: number, label: string, points: Array<{lat: number, lon: number}> }> }}
 */
export function gridGeo(bounds, system = 'utm') {
  const forward = system === 'itm' ? (lat, lon) => toItm(lat, lon) : (lat, lon) => toUtm(lat, lon, ISRAEL_ZONE);
  const inverse = system === 'itm' ? (e, n) => fromItm(e, n) : (e, n) => fromUtm(e, n, ISRAEL_ZONE);
  const corners = [];
  for (const lat of [bounds.south, (bounds.south + bounds.north) / 2, bounds.north])
    for (const lon of [bounds.west, (bounds.west + bounds.east) / 2, bounds.east]) corners.push(forward(lat, lon));
  const minE = Math.min(...corners.map((c) => c.easting));
  const maxE = Math.max(...corners.map((c) => c.easting));
  const minN = Math.min(...corners.map((c) => c.northing));
  const maxN = Math.max(...corners.map((c) => c.northing));

  const span = Math.max(maxE - minE, maxN - minN);
  const step = GRID_STEPS.find((s) => span / s <= 10) || GRID_STEPS[GRID_STEPS.length - 1];
  const label = (axis, v) => {
    const shown = system === 'utm' && axis === 'n' ? v - 3_000_000 : v;
    // Grid squares of 1 km and up are named in km, as on printed maps; finer ones in full meters.
    return step >= 1000 ? String(Math.round(shown / 1000)) : String(Math.round(shown)).padStart(6, '0');
  };

  const lines = [];
  const SAMPLES = 16;
  for (let e = Math.ceil(minE / step) * step; e <= maxE; e += step) {
    const points = [];
    for (let i = 0; i <= SAMPLES; i++) points.push(inverse(e, minN + ((maxN - minN) * i) / SAMPLES));
    lines.push({ axis: 'e', value: e, label: label('e', e), points });
  }
  for (let n = Math.ceil(minN / step) * step; n <= maxN; n += step) {
    const points = [];
    for (let i = 0; i <= SAMPLES; i++) points.push(inverse(minE + ((maxE - minE) * i) / SAMPLES, n));
    lines.push({ axis: 'n', value: n, label: label('n', n), points });
  }
  return { step, lines };
}

/**
 * The grid of {@link gridGeo} in image pixels of a plan.
 * @param {Plan} plan
 * @param {Bounds} bounds  the north-up bounds
 * @param {'utm'|'itm'} system
 * @returns {{ step: number, lines: Array<{ axis: 'e'|'n', value: number, label: string, points: Array<{x: number, y: number}> }> }}
 */
export function gridLines(plan, bounds, system = 'utm') {
  const { step, lines } = gridGeo(bounds, system);
  return {
    step,
    lines: lines.map((l) => ({ ...l, points: l.points.map((p) => toImage(plan, p.lat, p.lon)) })),
  };
}
