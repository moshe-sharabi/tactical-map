/**
 * Encodes points into a URL fragment so a link opens the same map, without any server.
 * Format: #p=<lat>,<lon>,<name>~<lat>,<lon>,<name>... (names URI-encoded, 6 decimals ≈ 10 cm).
 */
import { isValidLatLon } from './bounds.js';

const PREFIX = 'p=';

/** @param {Array<{ name: string, lat: number, lon: number }>} points */
export function encodeShareHash(points) {
  const body = points
    .map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)},${encodeURIComponent(p.name).replace(/~/g, '%7E')}`)
    .join('~');
  return `#${PREFIX}${body}`;
}

/**
 * @param {string} hash  location.hash
 * @returns {Array<{ name: string, lat: number, lon: number }> | null}
 */
export function decodeShareHash(hash) {
  const body = hash.replace(/^#/, '');
  if (!body.startsWith(PREFIX)) return null;
  const points = [];
  for (const item of body.slice(PREFIX.length).split('~')) {
    const [lat, lon, ...name] = item.split(',');
    const p = { lat: Number(lat), lon: Number(lon), name: '' };
    try {
      p.name = decodeURIComponent(name.join(','));
    } catch {
      p.name = name.join(',');
    }
    if (isValidLatLon(p) && lat !== '' && lon !== '') points.push(p);
  }
  return points.length ? points : null;
}
