/**
 * Navigation logic, DOM-free: which way the user faces (compass, or GPS course when the compass is
 * missing or wrong), progress along a route, arrival and off-route detection, and track recording.
 * Positions are { lat, lon }; headings and bearings are degrees clockwise from true north.
 */
import { inverse } from '../geo/measure.js';
import { t } from '../i18n/i18n.js';

/**
 * Magnetic declination across Israel (WMM2025, 2026): 4.9° in the north to 5.6° in Eilat, east.
 * Compasses point to magnetic north; adding this gives true north, which map bearings use.
 */
export const DECLINATION = 5.3;

/** Below this speed (m/s) the GPS course is noise; a slow walk is about 1 m/s. */
export const MOVING_SPEED = 0.8;
/** A compass reading older than this (ms) is gone (the sensor stopped, or the page was hidden). */
const COMPASS_FRESH_MS = 2000;
/** The GPS course is still shown this long (ms) after stopping, marked as old. */
const COURSE_KEEP_MS = 30000;
/** Compass vs. GPS course while moving: median gap above SUSPECT marks the compass wrong, below TRUSTED clears it. */
const SUSPECT_DEG = 35;
const TRUSTED_DEG = 20;
const AGREEMENT_SAMPLES = 8;
const AGREEMENT_MIN = 5;
/** iOS reports compass accuracy in degrees; worse than this is flagged. */
const COMPASS_ACCURACY_DEG = 30;

const DEG = Math.PI / 180;

/** Signed smallest difference a - b, in (-180, 180]. */
export function angleDiff(a, b) {
  const d = (((a - b) % 360) + 540) % 360;
  return d - 180 === -180 ? 180 : d - 180;
}

export const normalize = (deg) => ((deg % 360) + 360) % 360;

/**
 * Compass heading (magnetic) from a deviceorientation event: the way the top of the screen points when
 * the phone lies flat, or the way its back points when held upright, whichever is nearer horizontal.
 * @param {{ alpha?: number|null, beta?: number|null, gamma?: number|null, webkitCompassHeading?: number }} e
 *   alpha must be absolute (deviceorientationabsolute), unless webkitCompassHeading is given (iOS).
 * @param {number} [screenAngle]  screen.orientation.angle
 * @returns {number|null}
 */
export function headingFromOrientation(e, screenAngle = 0) {
  if (Number.isFinite(e.webkitCompassHeading)) return normalize(e.webkitCompassHeading + screenAngle);
  if (!Number.isFinite(e.alpha)) return null;
  const a = e.alpha * DEG;
  const b = (e.beta || 0) * DEG;
  const g = (e.gamma || 0) * DEG;
  const [sA, cA, sB, cB, sG, cG] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b), Math.sin(g), Math.cos(g)];
  // The device's axes in the earth frame (x east, y north): its top (y) and its back (-z).
  const top = [-sA * cB, cA * cB];
  const back = [-cA * sG - sA * sB * cG, -sA * sG + cA * sB * cG];
  if (Math.hypot(...top) >= Math.hypot(...back)) {
    return normalize(Math.atan2(top[0], top[1]) / DEG + screenAngle);
  }
  return normalize(Math.atan2(back[0], back[1]) / DEG);
}

/**
 * Tracks the heading from two sources and picks one:
 * - the compass, smoothed, when it is there and agrees with the way the user actually moves;
 * - the GPS course while moving, when there is no compass, no permission for it, or it is wrong
 *   (consistently far from the GPS course: a magnet, a vehicle, an uncalibrated sensor).
 */
export function createHeadingTracker() {
  /** @type {'unknown'|'ok'|'unsupported'|'denied'|'needs-permission'} */
  let compassAccess = 'unknown';
  let compass = null; // smoothed, true north
  let compassAt = -Infinity;
  let compassAccuracy = null;
  let suspect = false;
  const gaps = [];
  /** @type {Array<{ lat: number, lon: number, accuracy: number, t: number }>} */
  const fixes = [];
  let course = null;
  let courseAt = -Infinity;
  let speed = 0;
  let speedAt = -Infinity;
  /** @type {'auto'|'compass'|'gps'} */
  let mode = 'auto';

  return {
    /**
     * 'auto' picks per the rules above; 'compass' and 'gps' use only that source (the user's call, e.g. a
     * compass they know is fine near a car, or one they know is off).
     * @param {'auto'|'compass'|'gps'} next
     */
    setMode(next) {
      mode = next === 'compass' || next === 'gps' ? next : 'auto';
    },

    /** @param {'ok'|'unsupported'|'denied'|'needs-permission'} access */
    setCompassAccess(access) {
      compassAccess = access;
    },

    /**
     * @param {number} magnetic  heading from headingFromOrientation
     * @param {number} t  ms
     * @param {number|null} [accuracy]  degrees (iOS), null when unknown
     */
    compass(magnetic, t, accuracy = null) {
      const value = normalize(magnetic + DECLINATION);
      compassAccess = 'ok';
      // Circular smoothing: steadier arrow without lagging a turn by more than a moment.
      compass =
        compass == null || t - compassAt > COMPASS_FRESH_MS
          ? value
          : normalize(compass + angleDiff(value, compass) * 0.3);
      compassAt = t;
      compassAccuracy = accuracy;
    },

    /**
     * @param {{ lat: number, lon: number, accuracy: number, speed?: number|null, heading?: number|null }} fix
     * @param {number} t  ms
     */
    fix(fix, t) {
      fixes.push({ lat: fix.lat, lon: fix.lon, accuracy: fix.accuracy, t });
      while (fixes.length > 1 && t - fixes[0].t > 20000) fixes.shift();

      // Speed: the device's when it gives one, else from the fixes.
      let v = Number.isFinite(fix.speed) ? /** @type {number} */ (fix.speed) : null;
      const far = farthestBack(fixes, fix);
      if (v == null && far) v = far.distance / ((t - far.t) / 1000);
      speed = v ?? 0;
      speedAt = t;

      let c = null;
      if (speed >= MOVING_SPEED) {
        if (Number.isFinite(fix.heading)) c = normalize(/** @type {number} */ (fix.heading));
        else if (far) c = far.bearing;
      }
      if (c == null) return;
      course = c;
      courseAt = t;

      // Cross-check the compass against the direction actually travelled.
      if (compass != null && t - compassAt < COMPASS_FRESH_MS) {
        gaps.push(Math.abs(angleDiff(compass, c)));
        if (gaps.length > AGREEMENT_SAMPLES) gaps.shift();
        if (gaps.length >= AGREEMENT_MIN) {
          const m = median(gaps);
          if (m > SUSPECT_DEG) suspect = true;
          else if (m < TRUSTED_DEG) suspect = false;
        }
      }
    },

    /**
     * @param {number} t  ms
     * @returns {{
     *   heading: number|null,
     *   source: 'compass'|'gps'|'none',
     *   compass: 'ok'|'none'|'unsupported'|'denied'|'needs-permission'|'suspect'|'inaccurate',
     *   moving: boolean, speed: number, stale: boolean, mode: 'auto'|'compass'|'gps' }}
     */
    current(t) {
      const fresh = compass != null && t - compassAt < COMPASS_FRESH_MS;
      const moving = t - speedAt < 10000 && speed >= MOVING_SPEED;
      const courseFresh = course != null && t - courseAt < 5000;
      const inaccurate = compassAccuracy != null && (compassAccuracy < 0 || compassAccuracy > COMPASS_ACCURACY_DEG);
      let status;
      if (fresh) status = suspect ? 'suspect' : inaccurate ? 'inaccurate' : 'ok';
      else if (compassAccess === 'ok' || compassAccess === 'unknown') status = 'none';
      else status = compassAccess;

      const result = (heading, source, stale = false) => ({
        heading,
        source,
        compass: status,
        moving,
        speed: moving ? speed : 0,
        stale,
        mode,
      });
      const recentCourse = course != null && t - courseAt < COURSE_KEEP_MS;
      if (mode === 'compass') return fresh ? result(compass, 'compass') : result(null, 'none');
      if (mode === 'gps') return recentCourse ? result(course, 'gps', !courseFresh) : result(null, 'none');
      if (moving && courseFresh && status !== 'ok') return result(course, 'gps');
      if (fresh) return result(compass, 'compass');
      if (recentCourse) return result(course, 'gps', !courseFresh);
      return result(null, 'none');
    },
  };
}

/** The oldest recent fix far enough from `fix` (beyond its noise) to give a direction. */
function farthestBack(fixes, fix) {
  const minimum = Math.max(8, 1.5 * (fix.accuracy || 0));
  for (const old of fixes) {
    if (old.lat === fix.lat && old.lon === fix.lon) continue;
    const { distance, bearing } = inverse(old, fix);
    if (distance >= minimum) return { distance, bearing, t: old.t };
  }
  return null;
}

function median(values) {
  const s = values.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Where the target is relative to the heading: -180..180, negative to the left. */
export function relativeBearing(bearing, heading) {
  return angleDiff(bearing, heading);
}

/**
 * @param {number} remaining  meters
 * @param {number} speed  m/s
 * @returns {number|null} seconds, or null when not moving
 */
export function eta(remaining, speed) {
  return speed >= MOVING_SPEED * 0.5 ? remaining / speed : null;
}

/** "45 שנ׳" / "12 דק׳" / "1:05 שע׳" */
export function formatDuration(seconds) {
  if (seconds < 60) return t('{n} שנ׳', { n: Math.round(seconds) });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t('{n} דק׳', { n: minutes });
  return t('{n} שע׳', { n: `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}` });
}

/** m/s → "4.2 קמ״ש" */
export function formatSpeed(mps) {
  return t('{n} קמ״ש', { n: (mps * 3.6).toFixed(mps < 2.8 ? 1 : 0) });
}

/** How close counts as arrived (m): at least 15, more when the fix is poor. */
export function arrivalRadius(accuracy) {
  return Math.max(15, Math.min(60, accuracy || 0));
}

/**
 * Where a position stands along a route.
 * @param {Array<[number, number]>} coords  [lat, lon] vertices
 * @param {{ lat: number, lon: number }} pos
 * @param {number} [from]  the segment the user was on; earlier ones cost extra, so a route that crosses
 *   itself doesn't send the user back
 * @returns {{ segment: number, crossTrack: number, done: number, remaining: number, toNext: number,
 *   nearest: [number, number] }}
 *   crossTrack is signed (m): positive when the user is right of the route's direction.
 */
export function routeProgress(coords, pos, from = 0) {
  const lat0 = pos.lat * DEG;
  const kx = 111320 * Math.cos(lat0);
  const ky = 110540;
  const xy = coords.map(([lat, lon]) => [(lon - pos.lon) * kx, (lat - pos.lat) * ky]);
  const lengths = [];
  for (let i = 1; i < xy.length; i++) lengths.push(Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));

  let best = null;
  for (let i = 0; i < lengths.length; i++) {
    const [ax, ay] = xy[i];
    const [bx, by] = xy[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, (-ax * dx - ay * dy) / len2)) : 0;
    const px = ax + t * dx;
    const py = ay + t * dy;
    const distance = Math.hypot(px, py);
    const cost = distance + (i < from ? 50 : 0);
    if (!best || cost < best.cost) {
      // The user (at the origin) relative to the segment's direction: cross product sign.
      const side = len2 ? Math.sign(dx * -ay - dy * -ax) : 0;
      best = { i, t, distance, cost, side, nearest: [py / ky + pos.lat, px / kx + pos.lon] };
    }
  }
  const done = lengths.slice(0, best.i).reduce((s, l) => s + l, 0) + best.t * lengths[best.i];
  const total = lengths.reduce((s, l) => s + l, 0);
  return {
    segment: best.i,
    // Cross product > 0: the user is left of the direction; flip so right is positive.
    crossTrack: -best.side * best.distance,
    done,
    remaining: Math.max(0, total - done),
    toNext: inverse(pos, { lat: coords[best.i + 1][0], lon: coords[best.i + 1][1] }).distance,
    nearest: /** @type {[number, number]} */ (best.nearest),
  };
}

/** Off the route beyond this many meters (or twice the fix's error) for a few fixes in a row raises the alarm. */
export const OFF_ROUTE_M = 40;
const OFF_ROUTE_FIXES = 3;

/**
 * Follows a route fix by fix: the next vertex to walk to, off-route alarm (with hysteresis) and arrival.
 * @param {Array<[number, number]>} coords
 */
export function createRouteFollower(coords) {
  let segment = 0;
  let outside = 0;
  let off = false;
  let target = 1;
  return {
    /**
     * @param {{ lat: number, lon: number, accuracy: number }} fix
     */
    update(fix) {
      const p = routeProgress(coords, fix, segment);
      segment = p.segment;
      const limit = Math.max(OFF_ROUTE_M, 2 * (fix.accuracy || 0));
      outside = Math.abs(p.crossTrack) > limit ? outside + 1 : 0;
      const wasOff = off;
      if (!off && outside >= OFF_ROUTE_FIXES) off = true;
      else if (off && Math.abs(p.crossTrack) < limit * 0.7) off = false;

      // Walk to the end of the current segment; once close to that vertex, on to the next one.
      const radius = arrivalRadius(fix.accuracy);
      target = Math.max(target, segment + 1);
      while (target < coords.length - 1 && distanceTo(fix, coords[target]) < radius) target++;
      const last = coords[coords.length - 1];
      const arrived = target === coords.length - 1 && distanceTo(fix, last) < radius;
      return {
        ...p,
        target,
        targetPoint: coords[target],
        offRoute: off,
        leftRoute: off && !wasOff,
        backOnRoute: !off && wasOff,
        arrived,
      };
    },
  };
}

function distanceTo(pos, [lat, lon]) {
  return inverse(pos, { lat, lon }).distance;
}

/**
 * The end of a two-way route to start from: the one nearer the user (a directed route starts at its start).
 * @param {{ coords: Array<[number, number]>, directed?: boolean }} route
 * @param {{ lat: number, lon: number }|null} pos
 * @returns {Array<[number, number]>}
 */
export function orientRoute(route, pos) {
  if (route.directed || !pos) return route.coords;
  const first = distanceTo(pos, route.coords[0]);
  const last = distanceTo(pos, route.coords[route.coords.length - 1]);
  return last < first ? route.coords.slice().reverse() : route.coords;
}

/** How far apart a route's end and the next one's start may be and still count as its continuation (m). */
export const CHAIN_GAP_M = 60;

/**
 * The routes to walk one after another: the first, then each route that starts where the previous one
 * ends (a two-way route may be walked from either end), each route once. When several continue it, the
 * list's order decides: the next one down the list after the current route, else the nearest.
 * So the user orders the list to say which way to go on.
 * @param {{ id: string, coords: Array<[number, number]>, directed?: boolean }} first
 * @param {Array<{ id: string, coords: Array<[number, number]>, directed?: boolean }>} routes
 * @param {{ lat: number, lon: number }|null} pos  where the user is (which end of the first to start from)
 * @returns {Array<{ route: object, coords: Array<[number, number]> }>}
 */
export function chainRoutes(first, routes, pos, gap = CHAIN_GAP_M) {
  const chain = [{ route: first, coords: orientRoute(first, pos) }];
  const used = new Set([first.id]);
  for (;;) {
    const last = chain[chain.length - 1].coords;
    const end = { lat: last[last.length - 1][0], lon: last[last.length - 1][1] };
    const here = routes.findIndex((r) => r.id === chain[chain.length - 1].route.id);
    // Rank: routes further down the list first, by their place; the others after, by distance.
    const rank = (i, d) => (i > here ? i : routes.length + d);
    let best = null;
    routes.forEach((r, i) => {
      if (used.has(r.id) || r.coords.length < 2) return;
      const ends = [[distanceTo(end, r.coords[0]), r.coords]];
      if (!r.directed) ends.push([distanceTo(end, r.coords[r.coords.length - 1]), r.coords.slice().reverse()]);
      for (const [d, coords] of ends)
        if (d <= gap && (!best || rank(i, d) < best.rank || (rank(i, d) === best.rank && d < best.d)))
          best = { d, rank: rank(i, d), route: r, coords };
    });
    if (!best) return chain;
    used.add(best.route.id);
    chain.push({ route: best.route, coords: best.coords });
  }
}

/**
 * Records the path walked: keeps fixes good enough and far enough apart to be real movement.
 */
export function createTrackRecorder(initial = []) {
  /** @type {Array<[number, number]>} */
  const coords = initial.slice();
  let length = 0;
  for (let i = 1; i < coords.length; i++)
    length += distanceTo({ lat: coords[i - 1][0], lon: coords[i - 1][1] }, coords[i]);
  return {
    coords,
    get length() {
      return length;
    },
    /**
     * @param {{ lat: number, lon: number, accuracy: number }} fix
     * @returns {boolean} whether the fix was added
     */
    add(fix) {
      if (!(fix.accuracy <= 50)) return false;
      const prev = coords[coords.length - 1];
      if (prev) {
        const d = distanceTo(fix, prev);
        if (d < Math.max(5, fix.accuracy / 2)) return false;
        length += d;
      }
      coords.push([fix.lat, fix.lon]);
      return true;
    },
  };
}
