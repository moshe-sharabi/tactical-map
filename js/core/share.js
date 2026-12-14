/**
 * Encodes points and drawn routes into a URL fragment so a link opens the same map, without any server.
 * Format: #p=<lat>,<lon>,<name>~<lat>,<lon>,<name>...&r=<name>~<encoded polyline>&r=...
 * (names URI-encoded, points with 6 decimals ≈ 10 cm, routes with 5 ≈ 1 m). Either part may be absent.
 */
import { isValidLatLon } from './bounds.js';
import { capVertices, decodeCoords, encodeCoords, newRouteId } from './route.js';

const escapeName = (name) => encodeURIComponent(name).replace(/~/g, '%7E');

function decodeName(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * @param {Array<{ name: string, lat: number, lon: number }>} points
 * @param {Array<{ name: string, coords: Array<[number, number]> }>} [routes]
 */
export function encodeShareHash(points, routes = []) {
  const parts = [];
  if (points.length)
    parts.push('p=' + points.map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)},${escapeName(p.name)}`).join('~'));
  for (const r of routes)
    parts.push(`r=${escapeName(r.name)}~${encodeURIComponent(encodeCoords(capVertices(r.coords)))}`);
  return parts.length ? `#${parts.join('&')}` : '';
}

/**
 * @param {string} hash  location.hash
 * @returns {{ points: Array<{ name: string, lat: number, lon: number }>,
 *   routes: Array<{ id: string, name: string, coords: Array<[number, number]> }> } | null}
 */
export function decodeShareHash(hash) {
  const points = [];
  const routes = [];
  for (const part of hash.replace(/^#/, '').split('&')) {
    if (part.startsWith('p=')) {
      for (const item of part.slice(2).split('~')) {
        const [lat, lon, ...name] = item.split(',');
        const p = { lat: Number(lat), lon: Number(lon), name: decodeName(name.join(',')) };
        if (isValidLatLon(p) && lat !== '' && lon !== '') points.push(p);
      }
    }
    if (part.startsWith('r=')) {
      const cut = part.indexOf('~');
      if (cut < 0) continue;
      const coords = decodeCoords(decodeName(part.slice(cut + 1)));
      if (coords && coords.length >= 2)
        routes.push({ id: newRouteId(routes), name: decodeName(part.slice(2, cut)) || 'ציר', coords });
    }
  }
  return points.length || routes.length ? { points, routes } : null;
}
