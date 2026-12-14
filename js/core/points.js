/**
 * Builds the working point list from parsed text plus the user's edits:
 * chosen interpretation, rename, drag on the map, delete, order, and points added from the map or files.
 */
import { findContainingPolygons } from './geometry.js';

/**
 * @typedef {import('./parse.js').Detection} Detection
 * @typedef {import('./parse.js').Interpretation} Interpretation
 *
 * @typedef {object} Edits
 * @property {Record<string, number>} choices    detection key -> interpretation index
 * @property {Record<string, {name?: string, lat?: number, lon?: number}>} overrides
 * @property {string[]} hidden                   deleted detection keys
 * @property {ExtraPoint[]} extra                points not from the text
 * @property {string[]} [order]                  point keys in the order the user set; points not in it
 *   (new ones) follow in their natural order: text first, then added points
 *
 * @typedef {object} ExtraPoint
 * @property {string} key
 * @property {string} name
 * @property {number} lat
 * @property {number} lon
 * @property {'map' | 'file' | 'link'} origin
 *
 * @typedef {object} WorkingPoint
 * @property {string} key
 * @property {number} index         1-based position in the list
 * @property {string} name
 * @property {number} lat
 * @property {number} lon
 * @property {string} label         what it was read as ("UTM 36N", "Google Maps", "נוסף במפה")
 * @property {boolean} fromText
 * @property {number} [start]
 * @property {number} [end]
 * @property {string} [raw]
 * @property {Interpretation[]} interpretations
 * @property {number} choice
 * @property {boolean} swapped
 * @property {boolean} outside
 * @property {boolean} moved        dragged on the map
 * @property {string[]} polygons    containing Bereshit polygons
 */

export const emptyEdits = () => ({ choices: {}, overrides: {}, hidden: [], extra: [], order: [] });

const ORIGIN_LABEL = { map: 'נוסף במפה', file: 'מקובץ', link: 'מקישור משותף' };

/**
 * @param {Detection[]} detections
 * @param {Edits} edits
 * @param {Array<{name: string, coordinates: Array<[number, number]>}>} [polygons]
 * @returns {WorkingPoint[]}
 */
export function buildPoints(detections, edits, polygons = []) {
  const hidden = new Set(edits.hidden);
  /** @type {WorkingPoint[]} */
  const points = [];

  for (const d of detections) {
    if (hidden.has(d.key)) continue;
    const choice = Math.min(edits.choices[d.key] || 0, d.interpretations.length - 1);
    const chosen = d.interpretations[choice];
    const o = edits.overrides[d.key] || {};
    const moved = o.lat != null && o.lon != null;
    points.push({
      key: d.key,
      index: 0,
      name: o.name ?? d.name,
      lat: moved ? o.lat : chosen.lat,
      lon: moved ? o.lon : chosen.lon,
      label: chosen.label,
      fromText: true,
      start: d.start,
      end: d.end,
      raw: d.raw,
      interpretations: d.interpretations,
      choice,
      swapped: !!chosen.swapped,
      outside: d.outside,
      moved,
      polygons: [],
    });
  }

  for (const x of edits.extra) {
    if (hidden.has(x.key)) continue;
    const o = edits.overrides[x.key] || {};
    points.push({
      key: x.key,
      index: 0,
      name: o.name ?? x.name,
      lat: o.lat ?? x.lat,
      lon: o.lon ?? x.lon,
      label: ORIGIN_LABEL[x.origin] || '',
      fromText: false,
      interpretations: [],
      choice: 0,
      swapped: false,
      outside: false,
      moved: o.lat != null,
      polygons: [],
    });
  }

  const rank = new Map((edits.order || []).map((k, i) => [k, i]));
  if (rank.size) {
    // Stable: ordered points first by their rank, then the rest as they came.
    const natural = new Map(points.map((p, i) => [p.key, i]));
    const key = (p) => (rank.has(p.key) ? rank.get(p.key) : rank.size + natural.get(p.key));
    points.sort((a, b) => key(a) - key(b));
  }

  points.forEach((p, i) => {
    p.index = i + 1;
    p.polygons = findContainingPolygons([p], polygons);
  });
  return points;
}

/** Removes edits that refer to detections no longer in the text. */
export function pruneEdits(edits, detections) {
  const keys = new Set([...detections.map((d) => d.key), ...edits.extra.map((x) => x.key)]);
  const keep = (obj) => Object.fromEntries(Object.entries(obj).filter(([k]) => keys.has(k)));
  return {
    choices: keep(edits.choices),
    overrides: keep(edits.overrides),
    hidden: edits.hidden.filter((k) => keys.has(k)),
    extra: edits.extra,
    order: (edits.order || []).filter((k) => keys.has(k)),
  };
}

let counter = 0;
/** Unique key for a point added outside the text. */
export function newExtraKey(origin) {
  counter += 1;
  return `${origin}:${Date.now().toString(36)}${counter}`;
}

/**
 * The key order after moving the point at `from` to `to` (0-based positions in the current list).
 * @param {string[]} keys  the current order
 * @returns {string[]}
 */
export function moveKey(keys, from, to) {
  const out = keys.slice();
  if (from < 0 || from >= out.length) return out;
  const [k] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, k);
  return out;
}
