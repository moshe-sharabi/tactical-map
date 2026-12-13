/**
 * Transverse Mercator projection using Krüger's series to order n^6 (Karney 2011).
 * Accurate to well under a millimeter within a few thousand km of the central meridian.
 *
 * @typedef {{ a: number, f: number }} Ellipsoid
 * @typedef {object} TmParams
 * @property {Ellipsoid} ellipsoid
 * @property {number} lat0  latitude of origin, degrees
 * @property {number} lon0  central meridian, degrees
 * @property {number} k0    scale factor on the central meridian
 * @property {number} fe    false easting, meters
 * @property {number} fn    false northing, meters
 */

const DEG = Math.PI / 180;

export const WGS84 = Object.freeze({ a: 6378137, f: 1 / 298.257223563 });
export const GRS80 = Object.freeze({ a: 6378137, f: 1 / 298.257222101 });

const seriesCache = new WeakMap();

function series(ellipsoid) {
  let s = seriesCache.get(ellipsoid);
  if (s) return s;
  const { a, f } = ellipsoid;
  const n = f / (2 - f);
  const n2 = n * n;
  const n3 = n2 * n;
  const n4 = n3 * n;
  const n5 = n4 * n;
  const n6 = n5 * n;
  s = {
    e: Math.sqrt(f * (2 - f)),
    A: (a / (1 + n)) * (1 + n2 / 4 + n4 / 64 + n6 / 256),
    alpha: [
      n / 2 - (2 * n2) / 3 + (5 * n3) / 16 + (41 * n4) / 180 - (127 * n5) / 288 + (7891 * n6) / 37800,
      (13 * n2) / 48 - (3 * n3) / 5 + (557 * n4) / 1440 + (281 * n5) / 630 - (1983433 * n6) / 1935360,
      (61 * n3) / 240 - (103 * n4) / 140 + (15061 * n5) / 26880 + (167603 * n6) / 181440,
      (49561 * n4) / 161280 - (179 * n5) / 168 + (6601661 * n6) / 7257600,
      (34729 * n5) / 80640 - (3418889 * n6) / 1995840,
      (212378941 * n6) / 319334400,
    ],
    beta: [
      n / 2 - (2 * n2) / 3 + (37 * n3) / 96 - n4 / 360 - (81 * n5) / 512 + (96199 * n6) / 604800,
      n2 / 48 + n3 / 15 - (437 * n4) / 1440 + (46 * n5) / 105 - (1118711 * n6) / 3870720,
      (17 * n3) / 480 - (37 * n4) / 840 - (209 * n5) / 4480 + (5569 * n6) / 90720,
      (4397 * n4) / 161280 - (11 * n5) / 504 - (830251 * n6) / 7257600,
      (4583 * n5) / 161280 - (108847 * n6) / 3991680,
      (20648693 * n6) / 638668800,
    ],
  };
  seriesCache.set(ellipsoid, s);
  return s;
}

/** Conformal latitude helper: tan(φ) -> tan(χ). */
function tauPrime(tau, e) {
  const sigma = Math.sinh(e * Math.atanh((e * tau) / Math.sqrt(1 + tau * tau)));
  return tau * Math.sqrt(1 + sigma * sigma) - sigma * Math.sqrt(1 + tau * tau);
}

/** Projects relative to the central meridian, with no false origin. Returns meters. */
function forwardRaw(lat, dLon, ellipsoid) {
  const { e, A, alpha } = series(ellipsoid);
  const tau = Math.tan(lat * DEG);
  const tp = tauPrime(tau, e);
  const lam = dLon * DEG;
  const xiP = Math.atan2(tp, Math.cos(lam));
  const etaP = Math.asinh(Math.sin(lam) / Math.sqrt(tp * tp + Math.cos(lam) ** 2));

  let xi = xiP;
  let eta = etaP;
  for (let j = 1; j <= 6; j++) {
    xi += alpha[j - 1] * Math.sin(2 * j * xiP) * Math.cosh(2 * j * etaP);
    eta += alpha[j - 1] * Math.cos(2 * j * xiP) * Math.sinh(2 * j * etaP);
  }
  return { x: A * eta, y: A * xi };
}

function inverseRaw(x, y, ellipsoid) {
  const { e, A, beta } = series(ellipsoid);
  const xi = y / A;
  const eta = x / A;
  let xiP = xi;
  let etaP = eta;
  for (let j = 1; j <= 6; j++) {
    xiP -= beta[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    etaP -= beta[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const tp = Math.sin(xiP) / Math.sqrt(Math.sinh(etaP) ** 2 + Math.cos(xiP) ** 2);
  const lam = Math.atan2(Math.sinh(etaP), Math.cos(xiP));

  // Newton iteration for tan(φ) from tan(χ).
  const e2 = e * e;
  let tau = tp;
  for (let i = 0; i < 10; i++) {
    const tpi = tauPrime(tau, e);
    const dTau =
      ((tp - tpi) / Math.sqrt(1 + tpi * tpi)) * ((1 + (1 - e2) * tau * tau) / ((1 - e2) * Math.sqrt(1 + tau * tau)));
    tau += dTau;
    if (Math.abs(dTau) < 1e-13) break;
  }
  return { lat: Math.atan(tau) / DEG, dLon: lam / DEG };
}

/**
 * Geographic -> projected.
 * @param {number} lat degrees
 * @param {number} lon degrees
 * @param {TmParams} p
 * @returns {{ easting: number, northing: number }}
 */
export function tmForward(lat, lon, p) {
  const { x, y } = forwardRaw(lat, lon - p.lon0, p.ellipsoid);
  const y0 = p.lat0 ? forwardRaw(p.lat0, 0, p.ellipsoid).y : 0;
  return { easting: p.fe + p.k0 * x, northing: p.fn + p.k0 * (y - y0) };
}

/**
 * Projected -> geographic.
 * @param {number} easting
 * @param {number} northing
 * @param {TmParams} p
 * @returns {{ lat: number, lon: number }}
 */
export function tmInverse(easting, northing, p) {
  const y0 = p.lat0 ? forwardRaw(p.lat0, 0, p.ellipsoid).y : 0;
  const x = (easting - p.fe) / p.k0;
  const y = (northing - p.fn) / p.k0 + y0;
  const { lat, dLon } = inverseRaw(x, y, p.ellipsoid);
  return { lat, lon: p.lon0 + dLon };
}
