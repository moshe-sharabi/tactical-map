/**
 * Planning for the map image export: Web Mercator pixel math, which tiles to fetch at which zoom,
 * image size limits, scale and coordinate grid. DOM-free; js/ui/snapshot.js does the drawing.
 */
import { fromItm, toItm } from '../geo/itm.js';
import { fromUtm, toUtm, ISRAEL_ZONE } from '../geo/utm.js';

export const TILE_SIZE = 256;
const EARTH_RADIUS = 6378137;

/**
 * Canvas limits that hold on every current browser, iOS Safari being the tightest
 * (16,777,216 pixels in total). The footer is part of the canvas, so leave room for it.
 */
export const MAX_SIDE = 8192;
export const MAX_PIXELS = 16_000_000;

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
 *   tiles: Array<{ x: number, y: number, dx: number, dy: number }> }} Plan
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
 * Image size and tiles for bounds at a zoom.
 * @param {Bounds} bounds
 * @param {number} zoom
 * @returns {Plan}
 */
export function planSnapshot(bounds, zoom) {
  const nw = project(bounds.north, bounds.west, zoom);
  const se = project(bounds.south, bounds.east, zoom);
  const left = Math.floor(nw.x);
  const top = Math.floor(nw.y);
  const width = Math.max(1, Math.ceil(se.x) - left);
  const height = Math.max(1, Math.ceil(se.y) - top);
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
  return { zoom, left, top, width, height, tiles };
}

/** Pixel position of a point inside a plan's image. */
export function toImage(plan, lat, lon) {
  const p = project(lat, lon, plan.zoom);
  return { x: p.x - plan.left, y: p.y - plan.top };
}

export function fitsLimits(width, height) {
  return width <= MAX_SIDE && height <= MAX_SIDE && width * height <= MAX_PIXELS;
}

const QUALITY_NAMES = ['רגילה', 'גבוהה', 'גבוהה מאוד', 'מקסימלית'];

/**
 * Up to four quality choices for an area: zoom levels whose image fits the canvas limits,
 * ending at the source's deepest real zoom (zooming further only enlarges pixels).
 * @param {Bounds} bounds
 * @param {{ maxNativeZoom: number, minNativeZoom?: number }} source
 * @param {number} viewZoom  zoom of the map on screen
 * @param {number} [footer=0] extra image height for the caption
 */
export function qualityOptions(bounds, source, viewZoom, footer = 0) {
  const lat = (bounds.north + bounds.south) / 2;
  const fits = [];
  for (let z = Math.max(1, source.minNativeZoom ?? 1, Math.round(viewZoom) - 1); z <= source.maxNativeZoom; z++) {
    const plan = planSnapshot(bounds, z);
    if (!fitsLimits(plan.width, plan.height + footer)) break;
    fits.push({
      zoom: z,
      width: plan.width,
      height: plan.height,
      tiles: plan.tiles.length,
      mpp: metersPerPixel(lat, z),
    });
  }
  // A huge area may not fit even at the screen zoom: step out until it does.
  for (let z = Math.round(viewZoom) - 2; !fits.length && z >= 1; z--) {
    const plan = planSnapshot(bounds, z);
    if (fitsLimits(plan.width, plan.height + footer))
      fits.push({
        zoom: z,
        width: plan.width,
        height: plan.height,
        tiles: plan.tiles.length,
        mpp: metersPerPixel(lat, z),
      });
  }
  const chosen = fits.slice(-4);
  const names = QUALITY_NAMES.slice(QUALITY_NAMES.length - chosen.length);
  return chosen.map((o, i) => ({ ...o, name: names[i] }));
}

/** The option nearest one level above the screen zoom: sharp, but not the slowest. */
export function defaultQuality(options, viewZoom) {
  if (!options.length) return null;
  const target = Math.round(viewZoom) + 1;
  return options.reduce((best, o) => (Math.abs(o.zoom - target) < Math.abs(best.zoom - target) ? o : best));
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
 * @param {Bounds} bounds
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
