/**
 * Output formats, and rewriting a message with its coordinates converted to one of them.
 */
import { toDms } from '../geo/angles.js';
import { toItm } from '../geo/itm.js';
import { toMgrs } from '../geo/mgrs.js';
import { ISRAEL_ZONE, toUtm } from '../geo/utm.js';

/**
 * @typedef {{ lat: number, lon: number }} LatLon
 * @typedef {object} Format
 * @property {string} id
 * @property {string} label       short label for the format switcher
 * @property {string} title       longer description
 * @property {(p: LatLon) => string} format
 * @property {boolean} [isLink]
 */

const fixed = (n, digits = 6) => n.toFixed(digits);

/** Field short form used in Israel: easting/northing without the leading "3" of the northing. */
export function formatUtmShort(p) {
  const { easting, northing } = toUtm(p.lat, p.lon, ISRAEL_ZONE);
  const e = Math.round(easting);
  const n = Math.round(northing);
  const nText = n >= 3000000 && n < 4000000 ? String(n - 3000000).padStart(6, '0') : String(n);
  return `${e}/${nText}`;
}

/** Full UTM with zone and band, e.g. "36S 724021 3547439". */
export function formatUtmFull(p) {
  const { zone, band, easting, northing } = toUtm(p.lat, p.lon);
  return `${zone}${band} ${Math.round(easting)} ${Math.round(northing)}`;
}

export function formatItm(p) {
  const { easting, northing } = toItm(p.lat, p.lon);
  return `${Math.round(easting)}/${Math.round(northing)}`;
}

export const googleMapsUrl = (p) => `https://www.google.com/maps?q=${fixed(p.lat)},${fixed(p.lon)}`;
export const wazeUrl = (p) => `https://waze.com/ul?ll=${fixed(p.lat)},${fixed(p.lon)}&navigate=yes`;
export const appleMapsUrl = (p) =>
  `https://maps.apple.com/?ll=${fixed(p.lat)},${fixed(p.lon)}&q=${fixed(p.lat)},${fixed(p.lon)}`;
export const govmapUrl = (p) => {
  const { easting, northing } = toItm(p.lat, p.lon);
  return `https://www.govmap.gov.il/?c=${easting.toFixed(2)},${northing.toFixed(2)}&z=10`;
};

/** @type {Format[]} */
export const FORMATS = [
  { id: 'utm', label: 'UTM', title: 'UTM 36N, קיצור שדה', format: formatUtmShort, primary: true },
  { id: 'itm', label: 'ITM', title: 'רשת ישראל החדשה', format: formatItm },
  { id: 'wgs84', label: 'WGS84', title: 'מעלות עשרוניות', format: (p) => `${fixed(p.lat)}, ${fixed(p.lon)}` },
  { id: 'dms', label: 'DMS', title: 'מעלות, דקות, שניות', format: (p) => toDms(p.lat, p.lon) },
  { id: 'mgrs', label: 'MGRS', title: 'רשת MGRS', format: (p) => toMgrs(p.lat, p.lon) },
  { id: 'google', label: 'Google', title: 'קישור Google Maps', format: googleMapsUrl, isLink: true, primary: true },
  { id: 'waze', label: 'Waze', title: 'קישור Waze', format: wazeUrl, isLink: true },
];

export const FORMAT_IDS = FORMATS.map((f) => f.id);

/** @param {string} id */
export function getFormat(id) {
  return FORMATS.find((f) => f.id === id) || FORMATS[0];
}

/**
 * Every representation of a point, for the details view.
 * @param {LatLon} p
 * @returns {Array<{ id: string, label: string, value: string }>}
 */
export function allRepresentations(p) {
  return [
    { id: 'utm', label: 'UTM', value: formatUtmShort(p) },
    { id: 'utm-full', label: 'UTM 36N', value: formatUtmFull(p) },
    { id: 'itm', label: 'ITM', value: formatItm(p) },
    { id: 'wgs84', label: 'WGS84', value: `${fixed(p.lat)}, ${fixed(p.lon)}` },
    { id: 'dms', label: 'DMS', value: toDms(p.lat, p.lon) },
    { id: 'mgrs', label: 'MGRS', value: toMgrs(p.lat, p.lon) },
  ];
}

/**
 * @typedef {object} MessagePoint
 * @property {number} start
 * @property {number} end
 * @property {number} lat
 * @property {number} lon
 *
 * @typedef {{ type: 'text', text: string } | { type: 'coord', original: string, converted: string, isLink: boolean }} Segment
 */

/**
 * Splits a message into text and converted-coordinate segments.
 * Points sharing a span (several stops of one link) are converted together.
 * @param {string} input
 * @param {MessagePoint[]} points  sorted by start
 * @param {string} formatId
 * @returns {Segment[]}
 */
export function convertMessage(input, points, formatId) {
  const text = input.replace(/\r\n?/g, '\n');
  const format = getFormat(formatId);
  /** @type {Segment[]} */
  const segments = [];
  let cursor = 0;
  for (let i = 0; i < points.length;) {
    const { start, end } = points[i];
    const group = [];
    while (i < points.length && points[i].start === start) group.push(points[i++]);
    if (start < cursor) continue;
    if (start > cursor) segments.push({ type: 'text', text: text.slice(cursor, start) });
    segments.push({
      type: 'coord',
      original: text.slice(start, end),
      converted: group.map((p) => format.format(p)).join('\n'),
      isLink: !!format.isLink,
    });
    cursor = end;
  }
  if (cursor < text.length) segments.push({ type: 'text', text: text.slice(cursor) });
  return segments;
}

/**
 * The converted message as plain text.
 * @param {Segment[]} segments
 * @param {'replace' | 'append'} mode  replace each coordinate, or keep it and add the conversion below
 */
export function segmentsToText(segments, mode = 'replace') {
  return segments
    .map((s) => (s.type === 'text' ? s.text : mode === 'append' ? `${s.original}\n${s.converted}` : s.converted))
    .join('');
}
