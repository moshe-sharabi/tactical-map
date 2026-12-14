/**
 * Encodes points and drawn routes into a URL fragment so a link opens the same map, without any server.
 * Format: #p=<lat>,<lon>,<name>~<lat>,<lon>,<name>...&r=<name>~<encoded polyline>&r=...
 * (names URI-encoded, points with 6 decimals ≈ 10 cm, routes with 5 ≈ 1 m). Either part may be absent.
 */
import { isValidLatLon } from './bounds.js';
import { ROUTE_COLORS, capVertices, decodeCoords, encodeCoords, newRouteId, routeColor } from './route.js';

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
  // A route: name~line!colour, the colour as its index in ROUTE_COLORS ('!' is outside the line's
  // alphabet), then 'd' for a directed route.
  for (const r of routes) {
    const color = ROUTE_COLORS.findIndex((c) => c.hex === routeColor(r));
    const line = encodeURIComponent(encodeCoords(capVertices(r.coords)));
    parts.push(`r=${escapeName(r.name)}~${line}!${color}${r.directed ? 'd' : ''}`);
  }
  return parts.length ? `#${parts.join('&')}` : '';
}

/**
 * @param {string} hash  location.hash
 * @returns {{ points: Array<{ name: string, lat: number, lon: number }>,
 *   routes: Array<{ id: string, name: string, color: string, coords: Array<[number, number]> }> } | null}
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
      let line = part.slice(cut + 1);
      let color = ROUTE_COLORS[0].hex;
      let directed = false;
      const bang = line.lastIndexOf('!');
      if (bang >= 0) {
        const [, index, d] = /^(\d*)(d?)$/.exec(line.slice(bang + 1)) || [];
        color = ROUTE_COLORS[Number(index)]?.hex || color;
        directed = d === 'd';
        line = line.slice(0, bang);
      }
      const coords = decodeCoords(decodeName(line));
      if (coords && coords.length >= 2) {
        const route = { id: newRouteId(routes), name: decodeName(part.slice(2, cut)) || 'ציר', color, coords };
        routes.push(directed ? { ...route, directed } : route);
      }
    }
  }
  return points.length || routes.length ? { points, routes } : null;
}
