/**
 * Geometry of a rotated map. The map is drawn north-up on a canvas larger than the screen, and the
 * canvas is turned under it. `bearing` is the compass direction at the top of the screen, in degrees.
 * "View" points are pixels on the screen's map area; "canvas" points are pixels on the north-up canvas.
 */
import { angleDiff, normalize } from './nav.js';

/** @typedef {{ x: number, y: number }} Point */

/** Two fingers must turn this far before the map does, so that a pinch doesn't tilt it. */
export const TWIST_THRESHOLD = 10;
/** Within this many degrees of north, a turn by hand stops at north. */
export const NORTH_SNAP = 4;

/** Turns a vector clockwise on the screen (y down). @param {Point} p @param {number} deg @returns {Point} */
export function rotate(p, deg) {
  if (!deg) return { x: p.x, y: p.y };
  const a = (deg * Math.PI) / 180;
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos };
}

/** A point on the screen's map area, on the canvas. */
export function viewToCanvas(p, view, canvas, bearing) {
  const d = rotate({ x: p.x - view.x / 2, y: p.y - view.y / 2 }, bearing);
  return { x: d.x + canvas.x / 2, y: d.y + canvas.y / 2 };
}

/** A point on the canvas, on the screen's map area. */
export function canvasToView(p, view, canvas, bearing) {
  const d = rotate({ x: p.x - canvas.x / 2, y: p.y - canvas.y / 2 }, -bearing);
  return { x: d.x + view.x / 2, y: d.y + view.y / 2 };
}

/**
 * The canvas that covers the view at any bearing. It is larger by an even number of pixels each way,
 * so both have the same middle.
 * @param {Point} view
 */
export function coverSize(view) {
  const diagonal = Math.hypot(view.x, view.y);
  const grow = (side) => side + 2 * Math.ceil((diagonal - side) / 2);
  return { x: grow(view.x), y: grow(view.y) };
}

/** The north-up box around the view: the part of the canvas that needs tiles. */
export function viewExtent(view, bearing) {
  const a = (bearing * Math.PI) / 180;
  const [cos, sin] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
  return { x: view.x * cos + view.y * sin, y: view.x * sin + view.y * cos };
}

/**
 * The middle and the deepest whole zoom that frame points in a space on the screen.
 * @param {Point[]} points  projected at zoom 0
 * @param {Point} space  pixels available
 * @param {number} bearing
 * @returns {{ center: Point, zoom: number }} the middle, at zoom 0; zoom may be Infinity for one point
 */
export function frame(points, space, bearing) {
  const turned = points.map((p) => rotate(p, -bearing));
  const xs = turned.map((p) => p.x);
  const ys = turned.map((p) => p.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(Math.max(space.x, 1) / (maxX - minX), Math.max(space.y, 1) / (maxY - minY));
  return {
    center: rotate({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, bearing),
    zoom: Math.floor(Math.log2(scale)),
  };
}

/** The direction from one screen point to another, clockwise. @param {Point} a @param {Point} b */
export const screenAngle = (a, b) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;

/**
 * Turning the map by hand. Feed it the screen angle of the hand (between two fingers, or around a
 * centre); it gives the bearing that keeps the ground under the hand, or null before the threshold.
 * @param {number} angle
 * @param {number} bearing  when the turn starts
 * @param {number} [threshold]
 */
export function createTwist(angle, bearing, threshold = 0) {
  let last = angle;
  let turned = 0;
  let base = threshold ? null : 0;
  return (next) => {
    turned += angleDiff(next, last);
    last = next;
    // Turning starts from where the threshold was passed, so the map doesn't jump to catch up.
    if (base == null && Math.abs(turned) >= threshold) base = turned;
    if (base == null) return null;
    const result = normalize(bearing - (turned - base));
    return Math.abs(angleDiff(result, 0)) < NORTH_SNAP ? 0 : result;
  };
}
