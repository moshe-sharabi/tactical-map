import { escapeXml } from './escape.js';
import { formatDeg } from './parser.js';

/** Short, stable 4-char hash used to tell exports apart. */
export function shortHash(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash).toString(36).substring(0, 4).toUpperCase();
}

const pad = (n) => String(n).padStart(2, '0');

/**
 * Export file name: Map_YYYYMMDD_HHMM_HASH (local time).
 * @param {Array<{lat: number, lon: number}>} points
 * @param {Date} [now]
 */
export function exportName(points, now = new Date()) {
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}`;
  const hash = shortHash(points.map((p) => formatDeg(p.lat) + formatDeg(p.lon)).join(''));
  return `Map_${date}_${time}_${hash}`;
}

/**
 * Builds a KML document with one Placemark per point.
 * @param {Array<{name: string, lat: number, lon: number}>} points
 * @param {string} documentName
 * @returns {string}
 */
export function buildKml(points, documentName) {
  const placemarks = points
    .map(
      (p) => `
    <Placemark>
      <name>${escapeXml(p.name)}</name>
      <Point><coordinates>${formatDeg(p.lon)},${formatDeg(p.lat)},0</coordinates></Point>
    </Placemark>`,
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(documentName)}</name>${placemarks}
  </Document>
</kml>`;
}

const randomId = (random) => Math.floor(random() * 90000000) + 10000000;

/**
 * Builds a "prescription" (.pr) file for the Evo drone controller.
 * @param {Array<{name: string, lat: number, lon: number}>} points
 * @param {string} name
 * @param {() => number} [random] injectable for tests
 * @returns {object}
 */
export function buildPrescription(points, name, random = Math.random) {
  const prescriptionId = randomId(random);
  return {
    prescription: { id: prescriptionId, name, isHidden: false },
    sketches: points.map((p) => ({
      uid: randomId(random),
      prescriptionId,
      latLngs: [{ lat: Number(formatDeg(p.lat)), lng: Number(formatDeg(p.lon)) }],
      options: {
        color: '#B80000',
        fillColor: '#B80000',
        fillOpacity: 0.3,
        draggable: true,
        text: p.name,
      },
      type: 'marker',
      classification: 0,
      subType: 0,
    })),
  };
}
