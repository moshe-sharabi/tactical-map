/**
 * Distances and bearings on the WGS84 ellipsoid (Vincenty's inverse formula).
 */
import { t } from '../i18n/i18n.js';
import { WGS84 } from './tm.js';

const DEG = Math.PI / 180;

/** NATO mils per full circle. */
export const MILS_PER_CIRCLE = 6400;

/**
 * @param {{lat: number, lon: number}} p1
 * @param {{lat: number, lon: number}} p2
 * @returns {{ distance: number, bearing: number }} meters, initial bearing in degrees (0-360, from north)
 */
export function inverse(p1, p2) {
  const { a, f } = WGS84;
  const b = a * (1 - f);
  const L = (p2.lon - p1.lon) * DEG;
  const U1 = Math.atan((1 - f) * Math.tan(p1.lat * DEG));
  const U2 = Math.atan((1 - f) * Math.tan(p2.lat * DEG));
  const [sinU1, cosU1, sinU2, cosU2] = [Math.sin(U1), Math.cos(U1), Math.sin(U2), Math.cos(U2)];

  let lambda = L;
  let sinSigma = 0;
  let cosSigma = 1;
  let sigma = 0;
  let cos2Alpha = 1;
  let cos2SigmaM = 0;
  for (let i = 0; i < 200; i++) {
    const sinL = Math.sin(lambda);
    const cosL = Math.cos(lambda);
    sinSigma = Math.hypot(cosU2 * sinL, cosU1 * sinU2 - sinU1 * cosU2 * cosL);
    if (sinSigma === 0) return { distance: 0, bearing: 0 };
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosL;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinL) / sinSigma;
    cos2Alpha = 1 - sinAlpha * sinAlpha;
    cos2SigmaM = cos2Alpha ? cosSigma - (2 * sinU1 * sinU2) / cos2Alpha : 0;
    const C = (f / 16) * cos2Alpha * (4 + f * (4 - 3 * cos2Alpha));
    const prev = lambda;
    lambda =
      L +
      (1 - C) *
        f *
        sinAlpha *
        (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
    if (Math.abs(lambda - prev) < 1e-12) break;
  }

  const u2 = (cos2Alpha * (a * a - b * b)) / (b * b);
  const A = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const B = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const dSigma =
    B *
    sinSigma *
    (cos2SigmaM +
      (B / 4) *
        (cosSigma * (-1 + 2 * cos2SigmaM ** 2) -
          (B / 6) * cos2SigmaM * (-3 + 4 * sinSigma ** 2) * (-3 + 4 * cos2SigmaM ** 2)));
  const distance = b * A * (sigma - dSigma);
  const bearing = Math.atan2(cosU2 * Math.sin(lambda), cosU1 * sinU2 - sinU1 * cosU2 * Math.cos(lambda)) / DEG;
  return { distance, bearing: (bearing + 360) % 360 };
}

/** Degrees -> NATO mils (6400 per circle). */
export function toMils(degrees) {
  return (degrees / 360) * MILS_PER_CIRCLE;
}

/** "850 מ׳" / "12.4 ק״מ" */
export function formatDistance(meters) {
  if (meters < 1000) return t('{n} מ׳', { n: Math.round(meters) });
  return t('{n} ק״מ', { n: (meters / 1000).toFixed(meters < 10000 ? 2 : 1) });
}
