/**
 * Finds coordinates of any supported format in free text.
 *
 * Supported: UTM 36N grid pairs (field short form `724021/547439` and full `724021/3547439`),
 * ITM grid pairs, MGRS, decimal degrees, degrees-minutes-seconds, and map links (see links.js).
 * Ambiguous grid pairs get several interpretations; the first one that falls inside Israel wins,
 * and the others stay available so the user can switch.
 */
import { dmsToDecimal } from '../geo/angles.js';
import { t } from '../i18n/i18n.js';
import { fromItm } from '../geo/itm.js';
import { fromMgrs } from '../geo/mgrs.js';
import { fromUtm } from '../geo/utm.js';
import { inIsrael, isValidLatLon } from './bounds.js';
import { parseMapLink } from './links.js';

/**
 * @typedef {'utm' | 'itm' | 'mgrs' | 'wgs84' | 'dms' | 'link'} Kind
 *
 * @typedef {object} Interpretation
 * @property {Kind} kind
 * @property {string} label    e.g. "UTM 36N", "ITM", "Google Maps"
 * @property {number} lat
 * @property {number} lon
 * @property {boolean} [swapped]  the two numbers were read in reverse order
 *
 * @typedef {object} Detection
 * @property {string} key      stable id: raw text + occurrence index
 * @property {string} raw      the matched text
 * @property {number} start
 * @property {number} end
 * @property {string} name
 * @property {Interpretation[]} interpretations  best first
 * @property {boolean} outside  no interpretation falls inside Israel
 *
 * @typedef {object} UnresolvedLink
 * @property {string} raw
 * @property {string} provider
 * @property {number} start
 * @property {number} end
 *
 * @typedef {{ detections: Detection[], unresolved: UnresolvedLink[] }} ParseResult
 */

const URL_RE = /\b(?:https?:\/\/|geo:)[^\s<>"']+/gi;
const MGRS_RE =
  /(?<![\dA-Za-z])(\d{1,2}\s?[C-HJ-NP-X])\s?([A-HJ-NP-Z][A-HJ-NP-V])\s?(\d{1,5}\s\d{1,5}|\d{2,10})(?![\dA-Za-z])/gi;
const DMS_PART = String.raw`([NSEW]\s*)?(\d{1,3}(?:\.\d+)?)\s*[°º˚]\s*(?:(\d{1,2}(?:\.\d+)?)\s*['′’]\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*(?:["″”]|''|′′)\s*)?([NSEW])?`;
const DMS_RE = new RegExp(`${DMS_PART}\\s*[,;/]?\\s*${DMS_PART}`, 'gi');
const DECIMAL_RE =
  // A hyphen after a letter is a Hebrew prefix (ב-31.77), not a minus sign.
  /(?<![\d.])((?:(?<![\p{L}\d])-)?\d{1,3}\.\d{4,})\s*°?\s*([NS])?\s*(?:[,;/]\s*|\s+)([EW])?\s*(-?\d{1,3}\.\d{4,})\s*°?\s*([EW])?(?![\d.])/giu;
const GRID_RE = /(?<![\d.])(\d{6,7})(?:\.\d+)?\s*(?:[/\\,]\s*|\s+)(\d{6,7})(?:\.\d+)?(?![\d.])/g;

const MAX_NAME = 40;
const COORD_LABEL_RE = /\s*(?:נ\.?\s?צ\.?|נ"צ|נקודת ציון|נקודות ציון|מיקום|coordinates?|coords?|grid)\s*$/i;

function trimUrl(raw) {
  let url = raw.replace(/[.,;:!?]+$/, '');
  // Drop an unbalanced closing parenthesis, e.g. "(see https://...)".
  while (url.endsWith(')') && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length) url = url.slice(0, -1);
  return url;
}

function overlaps(ranges, start, end) {
  return ranges.some((r) => start < r.end && end > r.start);
}

function rank(interpretations) {
  const valid = interpretations.filter((i) => isValidLatLon(i));
  const inside = valid.filter((i) => inIsrael(i));
  const outside = valid.filter((i) => !inIsrael(i));
  return { list: [...inside, ...outside], outside: inside.length === 0 };
}

/** UTM / ITM readings of a pair of 6-7 digit numbers. */
function gridInterpretations(a, b) {
  const out = [];
  const A = Number(a);
  const B = Number(b);
  const utm = (e, n) => ({ kind: 'utm', label: 'UTM 36N', ...fromUtm(e, n) });
  const itm = (e, n) => ({ kind: 'itm', label: 'ITM', ...fromItm(e, n) });

  if (a.length === 6 && b.length === 6) {
    // Most likely first: the field form of UTM, then ITM, then either one written northing first.
    out.push(
      utm(A, 3000000 + B),
      itm(A, B),
      { ...itm(B, A), swapped: true },
      { ...utm(B, 3000000 + A), swapped: true },
    );
  } else if (a.length === 6 && b.length === 7 && b[0] === '3') {
    out.push(utm(A, B));
  } else if (a.length === 7 && a[0] === '3' && b.length === 6) {
    out.push({ ...utm(B, A), swapped: true });
  }
  return out;
}

function latLonInterpretations(first, second, kind, hemispheres) {
  const label = kind === 'dms' ? 'DMS' : 'WGS84';
  const [h1, h2] = hemispheres;
  const firstIsLon = /[EW]/i.test(h1 || '') || /[NS]/i.test(h2 || '');
  const firstIsLat = /[NS]/i.test(h1 || '') || /[EW]/i.test(h2 || '');
  const straight = { kind, label, lat: first, lon: second };
  const swapped = { kind, label, lat: second, lon: first, swapped: true };
  if (firstIsLon) return [swapped];
  if (firstIsLat) return [straight];
  return [straight, swapped];
}

function normalizeName(text) {
  let name = text
    .replace(/[\s:\-–—=,|>]+$/, '')
    .replace(COORD_LABEL_RE, '')
    .replace(/[\s:\-–—=,|>]+$/, '')
    .trim();
  if (name.length > MAX_NAME) name = name.slice(0, MAX_NAME - 1).trimEnd() + '…';
  return name;
}

/**
 * Name for a coordinate: the text before it on the same line (after any earlier coordinate on that
 * line), else the previous line if it holds no coordinate, else the name carried by a link.
 */
function deriveName(text, start, ranges, linkName) {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const segmentStart = ranges
    .filter((r) => r.start >= lineStart && r.end <= start)
    .reduce((max, r) => Math.max(max, r.end), lineStart);
  const sameLine = normalizeName(text.slice(segmentStart, start).replace(/\s+/g, ' '));
  if (sameLine.length > 1) return sameLine;

  if (lineStart > 0 && segmentStart === lineStart) {
    const prevStart = text.lastIndexOf('\n', lineStart - 2) + 1;
    const prevEnd = lineStart - 1;
    const prevHasCoord = ranges.some((r) => r.start >= prevStart && r.end <= prevEnd);
    const prev = normalizeName(text.slice(prevStart, prevEnd));
    if (!prevHasCoord && prev.length > 0) return prev;
  }
  return linkName ? normalizeName(linkName) : '';
}

/**
 * @param {string} input
 * @returns {ParseResult}
 */
export function parseText(input) {
  const text = input.replace(/\r\n?/g, '\n');
  /** @type {Array<{start: number, end: number, raw: string, interpretations: Interpretation[], linkName?: string}>} */
  const found = [];
  /** @type {UnresolvedLink[]} */
  const unresolved = [];
  const taken = [];

  /** Match text without trailing whitespace (some patterns end with optional parts after `\s*`). */
  const span = (m) => {
    const raw = m[0].trimEnd();
    return { raw, start: m.index, end: m.index + raw.length };
  };

  const claim = (start, end) => {
    if (overlaps(taken, start, end)) return false;
    taken.push({ start, end });
    return true;
  };

  for (const m of text.matchAll(URL_RE)) {
    const raw = trimUrl(m[0]);
    const start = m.index;
    const end = start + raw.length;
    const result = parseMapLink(raw);
    if (!result || !claim(start, end)) continue;
    if (result.unresolved) {
      unresolved.push({ raw, provider: result.provider, start, end });
      continue;
    }
    for (const p of result.points) {
      found.push({
        start,
        end,
        raw,
        interpretations: [{ kind: 'link', label: result.provider, lat: p.lat, lon: p.lon }],
        linkName: p.name,
      });
    }
  }

  for (const m of text.matchAll(MGRS_RE)) {
    const { raw, start, end } = span(m);
    const p = fromMgrs(raw);
    if (!p || !claim(start, end)) continue;
    found.push({ start, end, raw, interpretations: [{ kind: 'mgrs', label: 'MGRS', lat: p.lat, lon: p.lon }] });
  }

  for (const m of text.matchAll(DMS_RE)) {
    const [, h1a, d1, m1, s1, h1b, h2a, d2, m2, s2, h2b] = m;
    const hemi1 = (h1a || h1b || '').trim();
    const hemi2 = (h2a || h2b || '').trim();
    const { raw, start, end } = span(m);
    if (!claim(start, end)) continue;
    const first = dmsToDecimal(d1, m1, s1, hemi1);
    const second = dmsToDecimal(d2, m2, s2, hemi2);
    found.push({ start, end, raw, interpretations: latLonInterpretations(first, second, 'dms', [hemi1, hemi2]) });
  }

  for (const m of text.matchAll(DECIMAL_RE)) {
    const [, a, h1, h2pre, b, h2] = m;
    const { raw, start, end } = span(m);
    if (!claim(start, end)) continue;
    const first = Number(a) * (/S/i.test(h1 || '') ? -1 : 1);
    const second = Number(b) * (/W/i.test(h2pre || h2 || '') ? -1 : 1);
    const hemispheres = [h1 || h2pre ? (h1 ? 'N' : 'E') : '', h2 || ''];
    found.push({ start, end, raw, interpretations: latLonInterpretations(first, second, 'wgs84', hemispheres) });
  }

  for (const m of text.matchAll(GRID_RE)) {
    const interpretations = gridInterpretations(m[1], m[2]);
    const { raw, start, end } = span(m);
    if (!interpretations.length || !claim(start, end)) continue;
    found.push({ start, end, raw, interpretations });
  }

  found.sort((x, y) => x.start - y.start);
  const occurrences = new Map();
  const detections = [];
  for (const f of found) {
    const { list, outside } = rank(f.interpretations);
    if (!list.length) continue;
    const n = (occurrences.get(f.raw) || 0) + 1;
    occurrences.set(f.raw, n);
    const name = deriveName(text, f.start, taken, f.linkName);
    detections.push({
      key: `${f.raw}#${n}`,
      raw: f.raw,
      start: f.start,
      end: f.end,
      name,
      interpretations: list,
      outside,
    });
  }

  detections.forEach((d, i) => {
    // Several stops from one link (Google directions) share a span: number them.
    const sameSpan = detections.filter((o) => o.start === d.start);
    if (d.name && sameSpan.length > 1) d.name = `${d.name} ${sameSpan.indexOf(d) + 1}`;
    if (!d.name) d.name = t('נקודה {n}', { n: i + 1 });
  });
  return { detections, unresolved };
}
