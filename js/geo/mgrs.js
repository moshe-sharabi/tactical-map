/**
 * Military Grid Reference System (MGRS), WGS84, UTM area only (80°S - 84°N).
 */
import { bandFor, fromUtm, toUtm } from './utm.js';

const COLUMN_SETS = ['ABCDEFGH', 'JKLMNPQR', 'STUVWXYZ'];
const ROW_LETTERS = 'ABCDEFGHJKLMNPQRSTUV';
const BANDS = 'CDEFGHJKLMNPQRSTUVWX';

function columnLetters(zone) {
  return COLUMN_SETS[(zone - 1) % 3];
}

function rowOffset(zone) {
  return zone % 2 === 0 ? 5 : 0;
}

/**
 * @param {number} lat
 * @param {number} lon
 * @param {number} [digits=5] digits per axis (5 = 1 m, 4 = 10 m, 3 = 100 m)
 * @returns {string} e.g. "36R YA 24021 47439"
 */
export function toMgrs(lat, lon, digits = 5) {
  const { zone, band, easting, northing } = toUtm(lat, lon);
  const col = columnLetters(zone)[Math.floor(easting / 100000) - 1];
  const row = ROW_LETTERS[(Math.floor(northing / 100000) + rowOffset(zone)) % 20];
  const scale = 10 ** (5 - digits);
  const e = String(Math.floor((easting % 100000) / scale)).padStart(digits, '0');
  const n = String(Math.floor((northing % 100000) / scale)).padStart(digits, '0');
  return `${zone}${band} ${col}${row} ${e} ${n}`;
}

/** Lowest northing (m) of a latitude band, used to resolve the 2,000 km row-letter cycle. */
function bandMinNorthing(zone, band) {
  const lat = (BANDS.indexOf(band) - 10) * 8;
  // Evaluate at the zone's central meridian: the band edge has its smallest northing there.
  const lon = (zone - 1) * 6 - 180 + 3;
  return toUtm(lat, lon, zone).northing;
}

const MGRS_RE = /^(\d{1,2})([C-HJ-NP-X])\s*([A-HJ-NP-Z])([A-HJ-NP-V])\s*(\d+)\s*(\d*)$/i;

/**
 * Parses an MGRS string. Returns the center of the referenced square.
 * @param {string} text e.g. "36RYA2402147439" or "36R YA 24021 47439"
 * @returns {{ lat: number, lon: number, precision: number } | null}  precision in meters
 */
export function fromMgrs(text) {
  const m = text.trim().toUpperCase().match(MGRS_RE);
  if (!m) return null;
  const zone = Number(m[1]);
  const [, , band, colLetter, rowLetter] = m;
  let digitsE = m[5];
  let digitsN = m[6];
  if (!digitsN) {
    // "24021 47439" may arrive glued together as one run.
    if (digitsE.length % 2) return null;
    digitsN = digitsE.slice(digitsE.length / 2);
    digitsE = digitsE.slice(0, digitsE.length / 2);
  }
  if (zone < 1 || zone > 60 || digitsE.length !== digitsN.length || digitsE.length > 5) return null;

  const col = columnLetters(zone).indexOf(colLetter);
  const rowIndex = ROW_LETTERS.indexOf(rowLetter);
  if (col < 0 || rowIndex < 0) return null;

  const precision = 10 ** (5 - digitsE.length);
  const easting = (col + 1) * 100000 + Number(digitsE.padEnd(5, '0')) + precision / 2;
  let northing = ((rowIndex - rowOffset(zone) + 20) % 20) * 100000 + Number(digitsN.padEnd(5, '0')) + precision / 2;

  const min = bandMinNorthing(zone, band);
  while (northing < min - 100000) northing += 2000000;

  const { lat, lon } = fromUtm(easting, northing, zone, BANDS.indexOf(band) < 10);
  if (bandFor(lat) !== band && Math.abs(lat - (BANDS.indexOf(band) - 10) * 8) > 9) return null;
  return { lat, lon, precision };
}
