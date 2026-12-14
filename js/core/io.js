/**
 * File export (KML, GPX, GeoJSON, CSV, Evo .pr) and import (the same formats). KML, GPX and GeoJSON
 * also carry drawn routes, as lines.
 * Pure functions: no DOM, so they run in tests and in the browser alike.
 */
import { escapeXml } from './escape.js';
import { t } from '../i18n/i18n.js';
import { formatItm, formatUtmShort } from './formats.js';
import { isValidLatLon } from './bounds.js';
import { routeColor, sanitizeRoutes } from './route.js';

/**
 * @typedef {{ name: string, lat: number, lon: number }} NamedPoint
 * @typedef {{ name: string, color?: string, coords: Array<[number, number]> }} NamedRoute
 */

const f7 = (n) => n.toFixed(7);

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
 * Export file base name: Map_YYYYMMDD_HHMM_HASH (local time).
 * @param {NamedPoint[]} points
 * @param {Date} [now]
 */
export function exportName(points, now = new Date()) {
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `Map_${date}_${time}_${shortHash(points.map((p) => f7(p.lat) + f7(p.lon)).join(''))}`;
}

/** KML colours are aabbggrr. @param {string} hex '#rrggbb' */
function kmlColor(hex) {
  return `ff${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`;
}

/**
 * @param {NamedPoint[]} points
 * @param {string} documentName
 * @param {NamedRoute[]} [routes]
 */
export function toKml(points, documentName, routes = []) {
  const lines = routes
    .map(
      (r) => `
    <Placemark>
      <name>${escapeXml(r.name)}</name>
      <Style><LineStyle><color>${kmlColor(routeColor(r))}</color><width>4</width></LineStyle></Style>${
        r.directed ? '\n      <ExtendedData><Data name="directed"><value>1</value></Data></ExtendedData>' : ''
      }
      <LineString><tessellate>1</tessellate><coordinates>${r.coords.map(([lat, lon]) => `${f7(lon)},${f7(lat)},0`).join(' ')}</coordinates></LineString>
    </Placemark>`,
    )
    .join('');
  const placemarks = points
    .map(
      (p) => `
    <Placemark>
      <name>${escapeXml(p.name)}</name>
      <Point><coordinates>${f7(p.lon)},${f7(p.lat)},0</coordinates></Point>
    </Placemark>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(documentName)}</name>${placemarks}${lines}
  </Document>
</kml>
`;
}

/**
 * @param {NamedPoint[]} points
 * @param {string} documentName
 * @param {NamedRoute[]} [routes]
 */
export function toGpx(points, documentName, routes = []) {
  const tracks = routes
    .map(
      (r) =>
        `\n  <trk><name>${escapeXml(r.name)}</name><trkseg>${r.coords
          .map(([lat, lon]) => `<trkpt lat="${f7(lat)}" lon="${f7(lon)}"/>`)
          .join('')}</trkseg></trk>`,
    )
    .join('');
  const waypoints = points
    .map((p) => `\n  <wpt lat="${f7(p.lat)}" lon="${f7(p.lon)}"><name>${escapeXml(p.name)}</name></wpt>`)
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="tactical-map" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${escapeXml(documentName)}</name></metadata>${waypoints}${tracks}
</gpx>
`;
}

/**
 * @param {NamedPoint[]} points
 * @param {NamedRoute[]} [routes]
 */
export function toGeoJson(points, routes = []) {
  const geojson = {
    type: 'FeatureCollection',
    features: [
      ...points.map((p) => ({
        type: 'Feature',
        properties: { name: p.name },
        geometry: { type: 'Point', coordinates: [Number(f7(p.lon)), Number(f7(p.lat))] },
      })),
      ...routes.map((r) => ({
        type: 'Feature',
        // `stroke` is the simplestyle-spec line colour, read by geojson.io, GitHub and others.
        properties: { name: r.name, stroke: routeColor(r), ...(r.directed ? { directed: true } : {}) },
        geometry: { type: 'LineString', coordinates: r.coords.map(([lat, lon]) => [Number(f7(lon)), Number(f7(lat))]) },
      })),
    ],
  };
  return JSON.stringify(geojson, null, 2) + '\n';
}

function csvField(value) {
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV with a UTF-8 BOM so Excel opens Hebrew correctly. @param {NamedPoint[]} points */
export function toCsv(points) {
  const rows = [['name', 'lat', 'lon', 'utm36', 'itm']];
  for (const p of points) rows.push([p.name, f7(p.lat), f7(p.lon), formatUtmShort(p), formatItm(p)]);
  return '﻿' + rows.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n';
}

const randomId = (random) => Math.floor(random() * 90000000) + 10000000;

/**
 * Prescription file for the Evo drone controller (copy to Downloads/Sketches on the controller).
 * @param {NamedPoint[]} points
 * @param {string} name
 * @param {() => number} [random] injectable for tests
 */
export function toPrescription(points, name, random = Math.random) {
  const prescriptionId = randomId(random);
  const pr = {
    prescription: { id: prescriptionId, name, isHidden: false },
    sketches: points.map((p) => ({
      uid: randomId(random),
      prescriptionId,
      latLngs: [{ lat: Number(f7(p.lat)), lng: Number(f7(p.lon)) }],
      options: { color: '#B80000', fillColor: '#B80000', fillOpacity: 0.3, draggable: true, text: p.name },
      type: 'marker',
      classification: 0,
      subType: 0,
    })),
  };
  return JSON.stringify(pr, null, 2);
}

/**
 * `routes` says whether the format carries drawn routes.
 * @type {Record<string, { label: string, extension: string, mime: string, routes?: boolean,
 *   build: (points: NamedPoint[], name: string, routes?: NamedRoute[]) => string }>}
 */
export const EXPORTERS = {
  kml: { label: 'KML', extension: 'kml', mime: 'application/vnd.google-earth.kml+xml', routes: true, build: toKml },
  gpx: { label: 'GPX', extension: 'gpx', mime: 'application/gpx+xml', routes: true, build: toGpx },
  geojson: {
    label: 'GeoJSON',
    extension: 'geojson',
    mime: 'application/geo+json',
    routes: true,
    build: (pts, _name, routes) => toGeoJson(pts, routes),
  },
  csv: { label: 'CSV', extension: 'csv', mime: 'text/csv;charset=utf-8', build: (pts) => toCsv(pts) },
  pr: {
    label: 'מרשם Evo',
    extension: 'pr',
    mime: 'application/octet-stream',
    build: (pts, name) => toPrescription(pts, name),
  },
};

/* ---------------------------------- import --------------------------------- */

function unescapeXml(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&')
    .trim();
}

const tagText = (xml, tag) => {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'i'));
  return m ? unescapeXml(m[1]) : '';
};

function fromKml(text) {
  const out = [];
  for (const [, body] of text.matchAll(/<(?:\w+:)?Placemark\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Placemark>/gi)) {
    const point = body.match(/<(?:\w+:)?Point\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Point>/i);
    if (!point) continue;
    const [lon, lat] = tagText(point[1], 'coordinates').split(',').map(Number);
    out.push({ name: tagText(body, 'name'), lat, lon });
  }
  return out;
}

function fromGpx(text) {
  const out = [];
  for (const [, attrs, body] of text.matchAll(/<wpt\b([^>]*)>([\s\S]*?)<\/wpt>/gi)) {
    const lat = Number((attrs.match(/lat="([^"]+)"/) || [])[1]);
    const lon = Number((attrs.match(/lon="([^"]+)"/) || [])[1]);
    out.push({ name: tagText(body, 'name'), lat, lon });
  }
  return out;
}

function fromGeoJson(data) {
  const features = data.type === 'FeatureCollection' ? data.features : data.type === 'Feature' ? [data] : [];
  return features
    .filter((f) => f.geometry && f.geometry.type === 'Point')
    .map((f) => ({
      name: (f.properties && (f.properties.name || f.properties.title)) || '',
      lon: f.geometry.coordinates[0],
      lat: f.geometry.coordinates[1],
    }));
}

function fromPrescription(data) {
  return (data.sketches || [])
    .filter((s) => s.type === 'marker' && s.latLngs && s.latLngs[0])
    .map((s) => ({ name: (s.options && s.options.text) || '', lat: s.latLngs[0].lat, lon: s.latLngs[0].lng }));
}

function fromCsv(text) {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter(Boolean);
  const header = lines
    .shift()
    .split(',')
    .map((h) => h.trim().toLowerCase());
  const iName = header.indexOf('name');
  const iLat = header.findIndex((h) => h === 'lat' || h === 'latitude');
  const iLon = header.findIndex((h) => h === 'lon' || h === 'lng' || h === 'longitude');
  if (iLat < 0 || iLon < 0) return [];
  return lines.map((line) => {
    const cells = [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) =>
      m[1].replace(/^"|"$/g, '').replace(/""/g, '"'),
    );
    return { name: iName >= 0 ? cells[iName] : '', lat: Number(cells[iLat]), lon: Number(cells[iLon]) };
  });
}

/**
 * Reads points from an exported/third-party file.
 * @param {string} filename
 * @param {string} text
 * @returns {NamedPoint[]}
 * @throws {Error} on unsupported or unreadable files
 */
export function importFile(filename, text) {
  const ext = filename.toLowerCase().split('.').pop();
  let points;
  if (ext === 'kml' || /<kml\b/i.test(text)) points = fromKml(text);
  else if (ext === 'gpx' || /<gpx\b/i.test(text)) points = fromGpx(text);
  else if (ext === 'csv') points = fromCsv(text);
  else {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('הקובץ לא נקרא: פורמט לא נתמך');
    }
    points = data.sketches ? fromPrescription(data) : fromGeoJson(data);
  }
  return points.filter(isValidLatLon).map((p, i) => ({ ...p, name: p.name || t('נקודה {n}', { n: i + 1 }) }));
}

/* ------------------------------ route import ------------------------------ */

const latLonAttrs = (attrs) => [
  Number((attrs.match(/\blat="([^"]+)"/) || [])[1]),
  Number((attrs.match(/\blon="([^"]+)"/) || [])[1]),
];

function routesFromKml(text) {
  const out = [];
  for (const [, body] of text.matchAll(/<(?:\w+:)?Placemark\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Placemark>/gi)) {
    const line = body.match(/<(?:\w+:)?LineString\b[^>]*>([\s\S]*?)<\/(?:\w+:)?LineString>/i);
    if (!line) continue;
    const coords = tagText(line[1], 'coordinates')
      .split(/\s+/)
      .filter(Boolean)
      .map((c) => {
        const [lon, lat] = c.split(',').map(Number);
        return [lat, lon];
      });
    // An inline LineStyle colour (aabbggrr), as this app writes it.
    const abgr = (body.match(/<(?:\w+:)?LineStyle\b[\s\S]*?<(?:\w+:)?color>\s*([0-9a-f]{8})\s*</i) || [])[1];
    const color = abgr ? `#${abgr.slice(6, 8)}${abgr.slice(4, 6)}${abgr.slice(2, 4)}`.toLowerCase() : undefined;
    const directed = /<Data\s+name="directed"\s*>\s*<value>\s*1\s*<\/value>/i.test(body);
    out.push({ name: tagText(body, 'name'), color, directed, coords });
  }
  return out;
}

function routesFromGpx(text) {
  const out = [];
  for (const [, tag, body] of text.matchAll(/<(trk|rte)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const pointTag = tag.toLowerCase() === 'trk' ? 'trkpt' : 'rtept';
    const coords = [...body.matchAll(new RegExp(`<${pointTag}\\b([^>]*?)\\/?>`, 'gi'))].map((m) => latLonAttrs(m[1]));
    out.push({ name: tagText(body.replace(/<(trkseg|rtept|trkpt)\b[\s\S]*$/i, ''), 'name'), coords });
  }
  return out;
}

function routesFromGeoJson(data) {
  const features = data.type === 'FeatureCollection' ? data.features : data.type === 'Feature' ? [data] : [];
  const out = [];
  for (const f of features) {
    const g = f && f.geometry;
    const lines = g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : [];
    for (const line of lines)
      out.push({
        name: (f.properties && (f.properties.name || f.properties.title)) || '',
        color: f.properties?.stroke,
        directed: f.properties?.directed === true,
        coords: (line || []).map(([lon, lat]) => [lat, lon]),
      });
  }
  return out;
}

/**
 * Reads drawn routes (lines) from a KML, GPX or GeoJSON file; other formats have none.
 * @param {string} filename
 * @param {string} text
 * @returns {Array<{ id: string, name: string, coords: Array<[number, number]> }>}
 */
export function importRoutes(filename, text) {
  const ext = filename.toLowerCase().split('.').pop();
  let routes = [];
  if (ext === 'kml' || /<kml\b/i.test(text)) routes = routesFromKml(text);
  else if (ext === 'gpx' || /<gpx\b/i.test(text)) routes = routesFromGpx(text);
  else if (ext !== 'csv') {
    try {
      routes = routesFromGeoJson(JSON.parse(text));
    } catch {
      routes = [];
    }
  }
  return sanitizeRoutes(routes);
}
