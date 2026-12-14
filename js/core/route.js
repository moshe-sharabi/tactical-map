/**
 * Drawn routes ("צירים"): measurements, freehand smoothing and a compact text form for share links.
 * DOM-free. A route is { id, name, color, coords: Array<[lat, lon]> }.
 */
import { isValidLatLon } from './bounds.js';
import { t } from '../i18n/i18n.js';
import { inverse } from '../geo/measure.js';

/**
 * @typedef {object} Route
 * @property {string} id
 * @property {string} name
 * @property {string} [color]  one of ROUTE_COLORS' hex values
 * @property {boolean} [directed]  drawn with arrows from its first vertex to its last
 * @property {Array<[number, number]>} coords  [lat, lon] vertices, at least two
 */

/**
 * Route colours: strong enough to read on aerial photos (drawn over a white casing), and never the
 * points' orange. Their order is part of share links (a route's colour travels as its index).
 */
export const ROUTE_COLORS = [
  { hex: '#7c3aed', name: 'סגול' },
  { hex: '#2563eb', name: 'כחול' },
  { hex: '#dc2626', name: 'אדום' },
  { hex: '#16a34a', name: 'ירוק' },
  { hex: '#eab308', name: 'צהוב' },
  { hex: '#db2777', name: 'ורוד' },
  { hex: '#0891b2', name: 'תכלת' },
  { hex: '#111827', name: 'שחור' },
];

/** The colour a route is drawn in (a route without one, from an older version, is violet). */
export function routeColor(route) {
  return ROUTE_COLORS.some((c) => c.hex === route?.color) ? route.color : ROUTE_COLORS[0].hex;
}

/** The first colour no route uses yet (after all are taken, they repeat in order). */
export function nextRouteColor(routes) {
  const used = new Set(routes.map(routeColor));
  return (ROUTE_COLORS.find((c) => !used.has(c.hex)) || ROUTE_COLORS[routes.length % ROUTE_COLORS.length]).hex;
}

/** Past this many legs (freehand) the drawing readout stops naming the last leg. */
export const MAX_LABELED_LEGS = 12;

/** Most vertices a route keeps; a longer route is simplified until it fits a share link. */
export const MAX_VERTICES = 500;

/**
 * @param {Array<[number, number]>} coords
 * @returns {Array<{ distance: number, bearing: number }>} distance (m) and bearing (deg) of each leg
 */
export function routeLegs(coords) {
  const legs = [];
  for (let i = 1; i < coords.length; i++) {
    const [lat1, lon1] = coords[i - 1];
    const [lat2, lon2] = coords[i];
    const { distance, bearing } = inverse({ lat: lat1, lon: lon1 }, { lat: lat2, lon: lon2 });
    legs.push({ distance, bearing });
  }
  return legs;
}

/** Total length in meters. */
export function routeLength(coords) {
  return routeLegs(coords).reduce((sum, leg) => sum + leg.distance, 0);
}

/**
 * Douglas–Peucker simplification: drops vertices that lie within `tolerance` meters of the line,
 * so a freehand stroke of hundreds of samples becomes a few dozen vertices of the same shape.
 * @param {Array<[number, number]>} coords
 * @param {number} tolerance  meters
 * @returns {Array<[number, number]>}
 */
export function simplify(coords, tolerance) {
  if (coords.length < 3) return coords.slice();
  // Local flat projection in meters; exact enough over the length of a drawn route.
  const lat0 = (coords[0][0] * Math.PI) / 180;
  const xy = coords.map(([lat, lon]) => [lon * 111320 * Math.cos(lat0), lat * 110540]);
  const keep = new Uint8Array(coords.length);
  keep[0] = keep[coords.length - 1] = 1;
  const stack = [[0, coords.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let worst = -1;
    let index = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distanceToSegment(xy[i], xy[a], xy[b]);
      if (d > worst) [worst, index] = [d, i];
    }
    if (worst > tolerance) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return coords.filter((_, i) => keep[i]);
}

function distanceToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Simplifies harder and harder until the route has at most `max` vertices. */
export function capVertices(coords, max = MAX_VERTICES) {
  let out = coords;
  for (let tolerance = 1; out.length > max; tolerance *= 2) out = simplify(coords, tolerance);
  return out;
}

/**
 * Google's encoded polyline format (5 decimals, about 1 m): a route of 100 vertices is ~400 characters.
 * @param {Array<[number, number]>} coords
 */
export function encodeCoords(coords) {
  let out = '';
  let prevLat = 0;
  let prevLon = 0;
  for (const [lat, lon] of coords) {
    const ilat = Math.round(lat * 1e5);
    const ilon = Math.round(lon * 1e5);
    out += encodeNumber(ilat - prevLat) + encodeNumber(ilon - prevLon);
    prevLat = ilat;
    prevLon = ilon;
  }
  return out;
}

function encodeNumber(n) {
  let v = n < 0 ? ~(n << 1) : n << 1;
  let out = '';
  while (v >= 0x20) {
    out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
    v >>= 5;
  }
  return out + String.fromCharCode(v + 63);
}

/**
 * @param {string} text
 * @returns {Array<[number, number]>|null}  null when the text isn't a valid encoded polyline
 */
export function decodeCoords(text) {
  const coords = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let byte;
    do {
      if (i >= text.length || shift > 30) return null;
      byte = text.charCodeAt(i++) - 63;
      if (byte < 0 || byte > 63) return null;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < text.length) {
    const dLat = next();
    const dLon = dLat == null ? null : next();
    if (dLon == null) return null;
    lat += dLat;
    lon += dLon;
    const p = [lat / 1e5, lon / 1e5];
    if (!isValidLatLon({ lat: p[0], lon: p[1] })) return null;
    coords.push(p);
  }
  return coords;
}

/** "ציר 3": the first free number. */
export function nextRouteName(routes) {
  const used = new Set(routes.map((r) => r.name));
  let n = routes.length + 1;
  while (used.has(t('ציר {n}', { n }))) n++;
  return t('ציר {n}', { n });
}

/** A fresh id that no current route has. */
export function newRouteId(routes, random = Math.random) {
  const ids = new Set(routes.map((r) => r.id));
  let id;
  do id = 'r' + Math.floor(random() * 36 ** 6).toString(36);
  while (ids.has(id));
  return id;
}

/**
 * Keeps only well-formed routes (from storage, a link or a file).
 * @param {unknown} list
 * @returns {Route[]}
 */
export function sanitizeRoutes(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const r of list) {
    if (!r || !Array.isArray(r.coords)) continue;
    const coords = r.coords.filter(
      (c) => Array.isArray(c) && isValidLatLon({ lat: c[0], lon: c[1] }) && Number.isFinite(c[0]),
    );
    if (coords.length < 2) continue;
    const color = typeof r.color === 'string' ? r.color.toLowerCase() : '';
    out.push({
      id: typeof r.id === 'string' && r.id ? r.id : newRouteId(out),
      name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 80) : nextRouteName(out),
      color: ROUTE_COLORS.some((c) => c.hex === color) ? color : nextRouteColor(out),
      ...(r.directed === true ? { directed: true } : {}),
      coords: coords.map(([lat, lon]) => [lat, lon]),
    });
  }
  return out;
}

/**
 * Where to draw direction arrows along a line on screen or in an image: every `spacing` pixels along
 * its length, starting half a spacing in, each with the direction of travel there.
 * @param {Array<{x: number, y: number}>} points  the line's vertices in pixels
 * @param {number} spacing
 * @returns {Array<{ x: number, y: number, angle: number }>} angle in degrees, clockwise from east
 */
export function arrowsAlong(points, spacing) {
  const out = [];
  let next = spacing / 2;
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!len) continue;
    const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    while (next <= walked + len) {
      const t = (next - walked) / len;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle });
      next += spacing;
    }
    walked += len;
  }
  // A line too short for one arrow still shows its direction, in its middle.
  if (!out.length && walked > 0) return arrowsAlong(points, walked);
  return out;
}
