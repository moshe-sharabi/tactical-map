/**
 * Israeli Transverse Mercator (ITM, EPSG:2039, "רשת ישראל החדשה").
 * Projection on the Israel 1993 datum (GRS80), converted to/from WGS84 with the Survey of Israel's
 * 7-parameter Helmert transformation "Israel 1993 to WGS 84 (2)" (EPSG:1074, coordinate frame
 * convention, 0.5 m accuracy). This is the transformation PROJ selects by default.
 */
import { GRS80, WGS84, tmForward, tmInverse } from './tm.js';

const DEG = Math.PI / 180;
const ARCSEC = DEG / 3600;

const ITM = Object.freeze({
  ellipsoid: GRS80,
  lat0: 31.734393611111,
  lon0: 35.204516944444,
  k0: 1.0000067,
  fe: 219529.584,
  fn: 626907.39,
});

/** Israel 1993 -> WGS84, EPSG:1074 (meters, arcseconds, ppm). */
const HELMERT = Object.freeze({
  tx: 23.772,
  ty: 17.49,
  tz: 17.859,
  rx: 0.3132 * ARCSEC,
  ry: 1.85274 * ARCSEC,
  rz: -1.67299 * ARCSEC,
  s: -5.4262e-6,
});

function toEcef(lat, lon, { a, f }) {
  const e2 = f * (2 - f);
  const phi = lat * DEG;
  const lam = lon * DEG;
  const n = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  return [n * Math.cos(phi) * Math.cos(lam), n * Math.cos(phi) * Math.sin(lam), n * (1 - e2) * Math.sin(phi)];
}

function fromEcef([x, y, z], { a, f }) {
  const e2 = f * (2 - f);
  const p = Math.hypot(x, y);
  let phi = Math.atan2(z, p * (1 - e2));
  for (let i = 0; i < 10; i++) {
    const n = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
    const next = Math.atan2(z + e2 * n * Math.sin(phi), p);
    if (Math.abs(next - phi) < 1e-14) {
      phi = next;
      break;
    }
    phi = next;
  }
  return { lat: phi / DEG, lon: Math.atan2(y, x) / DEG };
}

/** Coordinate-frame Helmert, Israel 1993 -> WGS84. */
function helmertForward([x, y, z]) {
  const { tx, ty, tz, rx, ry, rz, s } = HELMERT;
  const k = 1 + s;
  return [tx + k * (x + rz * y - ry * z), ty + k * (-rz * x + y + rx * z), tz + k * (ry * x - rx * y + z)];
}

/** Inverse of helmertForward. Inverting the rotation by its transpose is accurate to well under
 * a millimeter for rotations of a few arcseconds. */
function helmertInverse([x, y, z]) {
  const { tx, ty, tz, rx, ry, rz, s } = HELMERT;
  const k = 1 + s;
  const [u, v, w] = [(x - tx) / k, (y - ty) / k, (z - tz) / k];
  return [u - rz * v + ry * w, rz * u + v - rx * w, -ry * u + rx * v + w];
}

/**
 * WGS84 -> ITM.
 * @returns {{ easting: number, northing: number }}
 */
export function toItm(lat, lon) {
  const local = fromEcef(helmertInverse(toEcef(lat, lon, WGS84)), GRS80);
  return tmForward(local.lat, local.lon, ITM);
}

/**
 * ITM -> WGS84.
 * @returns {{ lat: number, lon: number }}
 */
export function fromItm(easting, northing) {
  const local = tmInverse(easting, northing, ITM);
  return fromEcef(helmertForward(toEcef(local.lat, local.lon, GRS80)), WGS84);
}
