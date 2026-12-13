import BERESHIT_POLYGONS from '../data/bereshit-polygons.js';
import { buildKml, buildPrescription, exportName } from './lib/export.js';
import { findContainingPolygons } from './lib/geometry.js';
import { parseCoordinates, renderAnnotatedHtml } from './lib/parser.js';
import { TacticalMap } from './map.js';

const DEMO_TEXT = `1 - עין רשאש
724021/547439

2 - עין סיילון
716912/549590

3 - עין בובין
702385/3533182`;

const $ = (id) => document.getElementById(id);

const state = {
  points: [],
  polygonNames: [],
};

const tacticalMap = new TacticalMap('map');

function setStatus(message, kind = 'info') {
  const status = $('status');
  status.textContent = message;
  status.dataset.kind = kind;
}

/** Switches between the "edit" (input) and "result" views. */
function setView(view) {
  document.body.dataset.view = view;
  if (view === 'edit') {
    setMapOpen(false);
    setStatus('');
  }
}

function setMapOpen(open) {
  document.body.dataset.map = open ? 'open' : 'closed';
  if (!open && $('map-container').classList.contains('map-fullscreen')) toggleFullScreen();
}

function convert() {
  const input = $('inputText').value;
  if (!input.trim()) {
    setStatus('אנא הזן טקסט', 'error');
    return;
  }

  state.points = parseCoordinates(input);
  state.polygonNames = findContainingPolygons(state.points, BERESHIT_POLYGONS);

  $('outputText').innerHTML = renderAnnotatedHtml(input, state.points);

  const summary = $('polygonSummary');
  summary.textContent = state.polygonNames.length ? `מפת בראשית: ${state.polygonNames.join(', ')}` : '';

  document.body.dataset.hasPoints = String(state.points.length > 0);
  setView('result');
  setMapOpen(false);
  setStatus(
    state.points.length ? `זוהו ${state.points.length} נקודות.` : 'לא נמצאו נ.צ תקינים.',
    state.points.length ? 'info' : 'error',
  );
}

async function pasteAndConvert() {
  try {
    const text = await navigator.clipboard.readText();
    if (!text) {
      setStatus('הלוח ריק או שאין הרשאת גישה.', 'error');
      return;
    }
    $('inputText').value = text;
    convert();
  } catch {
    setStatus('אין גישה ללוח. הדבק ידנית בתיבת הטקסט ולחץ "המר".', 'error');
  }
}

function showMap() {
  setMapOpen(true);
  const polygons = BERESHIT_POLYGONS.filter((p) => state.polygonNames.includes(p.name));
  // Wait a frame so the container has its size before Leaflet measures it.
  requestAnimationFrame(() => tacticalMap.render(state.points, polygons));
}

function toggleFullScreen() {
  const container = $('map-container');
  const isFullscreen = container.classList.toggle('map-fullscreen');
  $('mapFsBtn').textContent = isFullscreen ? '✖ סגור מסך מלא' : '⛶ מסך מלא';
  document.querySelector('.sticky-bottom').classList.toggle('fullscreen-ui', isFullscreen);
  setTimeout(() => tacticalMap.invalidateSize(), 300);
}

async function copyOutput() {
  const text = $('outputText').innerText;
  try {
    await navigator.clipboard.writeText(text);
    setStatus('הטקסט הועתק!');
  } catch {
    // Fallback for browsers/contexts without the async clipboard API.
    const textArea = Object.assign(document.createElement('textarea'), { value: text });
    textArea.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(textArea);
    textArea.select();
    const ok = document.execCommand('copy');
    textArea.remove();
    setStatus(ok ? 'הטקסט הועתק!' : 'שגיאה בהעתקה, נסה לסמן ידנית.', ok ? 'info' : 'error');
  }
}

function download(filename, content, mimeType) {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadKml() {
  if (!state.points.length) return;
  const name = exportName(state.points);
  download(`${name}.kml`, buildKml(state.points, name), 'application/vnd.google-earth.kml+xml');
}

function downloadPrescription() {
  if (!state.points.length) return;
  const name = exportName(state.points);
  const json = JSON.stringify(buildPrescription(state.points, name), null, 2);
  download(`${name}.pr`, json, 'application/octet-stream');
}

function openModal() {
  $('infoModal').hidden = false;
}

function closeModal() {
  $('infoModal').hidden = true;
}

function init() {
  const actions = {
    demo: () => {
      $('inputText').value = DEMO_TEXT;
    },
    paste: pasteAndConvert,
    convert,
    showMap,
    hideMap: () => setMapOpen(false),
    fullscreen: toggleFullScreen,
    copy: copyOutput,
    kml: downloadKml,
    pr: downloadPrescription,
    edit: () => setView('edit'),
    openInfo: openModal,
    closeInfo: closeModal,
  };

  document.addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (target && actions[target.dataset.action]) actions[target.dataset.action]();
  });
  $('infoModal').addEventListener('click', (event) => {
    if (event.target === event.currentTarget) closeModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeModal();
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && document.body.dataset.view === 'edit') convert();
  });

  setView('edit');
}

init();
