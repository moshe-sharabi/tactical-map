import { utmToLatLon } from './coords.js';
import { escapeHtml } from './escape.js';

/**
 * Matches UTM coordinates as written in field messages: `EEEEEE/NNNNNN` or `EEEEEE/3NNNNNN`.
 * A 6-digit northing is short-hand for one that starts with "3" (Israel is at 3,2xx,xxx-3,7xx,xxx).
 * Lookarounds prevent matching inside longer digit runs (e.g. `1234567/...`).
 */
const COORD_REGEX = /(?<!\d)(\d{6})\/(3\d{6}|\d{6})(?!\d)/g;

const MAX_NAME_LENGTH = 30;

/**
 * @typedef {object} ParsedPoint
 * @property {string} name      label derived from the surrounding text
 * @property {number} lat       WGS84 latitude
 * @property {number} lon       WGS84 longitude
 * @property {string} original  the coordinate text as it appeared in the message
 * @property {number} start     index of the match in the input
 * @property {number} end       index just past the match
 */

/**
 * Derives a point name from the text that precedes the coordinate:
 * the text earlier on the same line, otherwise the previous line.
 */
function deriveName(textBefore, fallback) {
  const lines = textBefore.split('\n');
  const sameLine = lines[lines.length - 1].trim();
  const prevLine = lines.length > 1 ? lines[lines.length - 2].trim() : '';

  let name = fallback;
  if (sameLine.length > 1) name = sameLine;
  else if (prevLine.length > 0) name = prevLine;

  name = name.replace(/[:-]+$/, '').trim();
  if (name.length > MAX_NAME_LENGTH) name = name.substring(0, MAX_NAME_LENGTH) + '...';
  return name || fallback;
}

/**
 * Finds all coordinates in a free-text message.
 * @param {string} text
 * @returns {ParsedPoint[]}
 */
export function parseCoordinates(text) {
  const normalized = text.replace(/\r\n?/g, '\n');
  const points = [];

  for (const match of normalized.matchAll(COORD_REGEX)) {
    const [original, eastingStr, northingStr] = match;
    const northing = northingStr.length === 7 ? northingStr : '3' + northingStr;
    const { lat, lon } = utmToLatLon(Number(eastingStr), Number(northing));
    const fallback = `נקודה ${points.length + 1}`;

    points.push({
      name: deriveName(normalized.substring(0, match.index), fallback),
      lat,
      lon,
      original,
      start: match.index,
      end: match.index + original.length,
    });
  }
  return points;
}

/** Formats a coordinate the way it is shown and exported (7 decimals, ~1 cm). */
export function formatDeg(value) {
  return value.toFixed(7);
}

export function googleMapsUrl(point) {
  return `https://www.google.com/maps?q=${formatDeg(point.lat)},${formatDeg(point.lon)}`;
}

/**
 * Renders the original message as safe HTML, with a Google Maps link after every coordinate.
 * All user text is escaped.
 * @param {string} text
 * @param {ParsedPoint[]} points  result of parseCoordinates(text)
 * @returns {string}
 */
export function renderAnnotatedHtml(text, points) {
  const normalized = text.replace(/\r\n?/g, '\n');
  let html = '';
  let cursor = 0;

  for (const point of points) {
    const url = googleMapsUrl(point);
    html += escapeHtml(normalized.substring(cursor, point.start));
    html += `${escapeHtml(point.original)} 📍\n<a href="${url}" target="_blank" rel="noopener">${url}</a>`;
    cursor = point.end;
  }
  html += escapeHtml(normalized.substring(cursor));
  return html.replace(/\n/g, '<br>');
}
