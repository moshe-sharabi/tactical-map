/**
 * Ray-casting point-in-polygon test.
 * @param {[number, number]} point  [x, y] (here: [lon, lat])
 * @param {Array<[number, number]>} vertices polygon ring in the same order
 * @returns {boolean}
 */
export function isPointInPolygon(point, vertices) {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const [xi, yi] = vertices[i];
    const [xj, yj] = vertices[j];
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Returns the names of all polygons that contain at least one point, sorted.
 * @param {Array<{lat: number, lon: number}>} points
 * @param {Array<{name: string, coordinates: Array<[number, number]>}>} polygons  [lon, lat] rings
 * @returns {string[]}
 */
export function findContainingPolygons(points, polygons) {
  const names = new Set();
  for (const point of points) {
    for (const polygon of polygons) {
      if (isPointInPolygon([point.lon, point.lat], polygon.coordinates)) names.add(polygon.name);
    }
  }
  return [...names].sort();
}
