/**
 * Degree/minute/second parsing and formatting, and geohash decoding.
 */

/**
 * @param {number} lat
 * @param {number} lon
 * @returns {string} e.g. `32°02'27.5"N 35°22'20.9"E` (the form Google Maps accepts)
 */
export function toDms(lat, lon) {
  return `${dms(lat, 'N', 'S')} ${dms(lon, 'E', 'W')}`;
}

function dms(value, pos, neg) {
  const hemi = value < 0 ? neg : pos;
  let total = Math.round(Math.abs(value) * 36000); // tenths of a second
  const tenths = total % 600;
  total = (total - tenths) / 600;
  const minutes = total % 60;
  const degrees = (total - minutes) / 60;
  return `${degrees}°${String(minutes).padStart(2, '0')}'${(tenths / 10).toFixed(1).padStart(4, '0')}"${hemi}`;
}

/**
 * Converts degrees + optional minutes + optional seconds to decimal degrees.
 * @param {string|number} d
 * @param {string|number} [m]
 * @param {string|number} [s]
 * @param {string} [hemisphere] N/S/E/W
 */
export function dmsToDecimal(d, m = 0, s = 0, hemisphere = '') {
  const value = Number(d) + Number(m || 0) / 60 + Number(s || 0) / 3600;
  return /[SW]/i.test(hemisphere) ? -value : value;
}

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

/**
 * Decodes a geohash to the center of its cell.
 * @param {string} hash
 * @returns {{ lat: number, lon: number } | null}
 */
export function decodeGeohash(hash) {
  let even = true;
  const lat = [-90, 90];
  const lon = [-180, 180];
  for (const ch of hash.toLowerCase()) {
    const idx = BASE32.indexOf(ch);
    if (idx < 0) return null;
    for (let bit = 4; bit >= 0; bit--) {
      const range = even ? lon : lat;
      const mid = (range[0] + range[1]) / 2;
      if ((idx >> bit) & 1) range[0] = mid;
      else range[1] = mid;
      even = !even;
    }
  }
  return { lat: (lat[0] + lat[1]) / 2, lon: (lon[0] + lon[1]) / 2 };
}
