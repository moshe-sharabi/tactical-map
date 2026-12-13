import { WGS84, tmForward, tmInverse } from './tm.js';

/** UTM zone used across Israel. */
export const ISRAEL_ZONE = 36;

const BANDS = 'CDEFGHJKLMNPQRSTUVWX';

/** @param {number} zone */
function params(zone, south = false) {
  return {
    ellipsoid: WGS84,
    lat0: 0,
    lon0: (zone - 1) * 6 - 180 + 3,
    k0: 0.9996,
    fe: 500000,
    fn: south ? 10000000 : 0,
  };
}

/** UTM zone number for a longitude (ignores the Norway/Svalbard exceptions, irrelevant here). */
export function zoneFor(lon) {
  return Math.min(60, Math.floor((lon + 180) / 6) + 1);
}

/** MGRS latitude band letter. */
export function bandFor(lat) {
  if (lat >= 72) return 'X';
  return BANDS[Math.max(0, Math.floor((lat + 80) / 8))];
}

/**
 * @param {number} lat
 * @param {number} lon
 * @param {number} [zone] force a zone (e.g. 36 for Israel, even at its edges)
 * @returns {{ zone: number, band: string, hemisphere: 'N'|'S', easting: number, northing: number }}
 */
export function toUtm(lat, lon, zone = zoneFor(lon)) {
  const south = lat < 0;
  const { easting, northing } = tmForward(lat, lon, params(zone, south));
  return { zone, band: bandFor(lat), hemisphere: south ? 'S' : 'N', easting, northing };
}

/**
 * @param {number} easting
 * @param {number} northing
 * @param {number} [zone=36]
 * @param {boolean} [south=false]
 * @returns {{ lat: number, lon: number }}
 */
export function fromUtm(easting, northing, zone = ISRAEL_ZONE, south = false) {
  return tmInverse(easting, northing, params(zone, south));
}
