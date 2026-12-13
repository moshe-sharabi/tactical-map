/** UTM zone covering Israel. */
export const ISRAEL_UTM_ZONE = 36;

/**
 * Converts UTM (WGS84, northern hemisphere) to geographic coordinates.
 * Accuracy is better than 10 cm across Israel (verified against PROJ in tests).
 *
 * @param {number} easting  meters
 * @param {number} northing meters
 * @param {number} [zone=36] UTM zone number
 * @returns {{ lat: number, lon: number }} decimal degrees
 */
export function utmToLatLon(easting, northing, zone = ISRAEL_UTM_ZONE) {
  const K0 = 0.9996;
  const E = 0.00669438; // eccentricity squared
  const E2 = E * E;
  const E3 = E2 * E;
  const R = 6378137; // equatorial radius

  const x = easting - 500000;
  const m = northing / K0;
  const mu = m / (R * (1 - E / 4 - (3 * E2) / 64 - (5 * E3) / 256));

  const e1 = (1 - Math.sqrt(1 - E)) / (1 + Math.sqrt(1 - E));
  const e1p2 = e1 * e1;
  const e1p3 = e1p2 * e1;
  const e1p4 = e1p3 * e1;

  const phi =
    mu +
    ((3 * e1) / 2 - (27 * e1p3) / 32) * Math.sin(2 * mu) +
    ((21 * e1p2) / 16 - (55 * e1p4) / 32) * Math.sin(4 * mu) +
    ((151 * e1p3) / 96) * Math.sin(6 * mu);

  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const t = Math.tan(phi);
  const t2 = t * t;
  const c = (E / (1 - E)) * cosPhi * cosPhi;
  const n = R / Math.sqrt(1 - E * sinPhi * sinPhi);
  const r = (R * (1 - E)) / Math.pow(1 - E * sinPhi * sinPhi, 1.5);
  const d = x / (n * K0);
  const d2 = d * d;

  const lat = phi - ((n * t) / r) * (d2 / 2 - ((d2 * d2) / 24) * (5 + 3 * t2 + 10 * c));
  const lon = (d - ((d * d2) / 6) * (1 + 2 * t2 + c)) / cosPhi;

  const centralMeridian = (zone - 1) * 6 - 180 + 3;
  return {
    lat: lat * (180 / Math.PI),
    lon: lon * (180 / Math.PI) + centralMeridian,
  };
}
