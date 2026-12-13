/** Rough bounding box of Israel and the surrounding area where field coordinates are expected. */
export const ISRAEL_BOUNDS = Object.freeze({ south: 29.3, north: 33.5, west: 34.0, east: 36.0 });

/** @param {{lat: number, lon: number}} p */
export function inIsrael(p) {
  const b = ISRAEL_BOUNDS;
  return p.lat >= b.south && p.lat <= b.north && p.lon >= b.west && p.lon <= b.east;
}

/** @param {{lat: number, lon: number}} p */
export function isValidLatLon(p) {
  return Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
}
