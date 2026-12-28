// Service worker: makes the app work offline after the first visit.
// App files: network first (so updates arrive), falling back to the cache when offline.
// Map tiles are not cached here: the page keeps them in IndexedDB (js/ui/tile-store.js), for offline maps.
const CACHE = 'tactical-map-v3.9.1';

const APP_SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/app.js',
  'js/version.js',
  'js/i18n/i18n.js',
  'js/i18n/en.js',
  'js/core/bounds.js',
  'js/core/escape.js',
  'js/core/formats.js',
  'js/core/geometry.js',
  'js/core/io.js',
  'js/core/layers.js',
  'js/core/snapshot.js',
  'js/core/jpeg.js',
  'js/core/links.js',
  'js/core/parse.js',
  'js/core/points.js',
  'js/core/share.js',
  'js/core/worker.js',
  'js/core/route.js',
  'js/core/nav.js',
  'js/core/rotation.js',
  'js/core/offline.js',
  'js/ui/offline.js',
  'js/ui/offline-sheet.js',
  'js/ui/tile-store.js',
  'js/ui/tiles.js',
  'js/ui/route-draw.js',
  'js/ui/rotation.js',
  'js/ui/nav.js',
  'js/ui/recorder.js',
  'js/geo/angles.js',
  'js/geo/itm.js',
  'js/geo/measure.js',
  'js/geo/mgrs.js',
  'js/geo/tm.js',
  'js/geo/utm.js',
  'js/ui/dom.js',
  'js/ui/drawer.js',
  'js/ui/feedback.js',
  'js/ui/map.js',
  'js/ui/reorder.js',
  'js/ui/snapshot.js',
  'js/ui/snapshot-sheet.js',
  'js/ui/sheets.js',
  'js/ui/storage.js',
  'data/bereshit-polygons.js',
  'assets/icons.svg',
  'assets/mark.svg',
  'assets/icon.svg',
  'assets/icon-192.png',
  'assets/fonts/ibm-plex-sans-hebrew-hebrew-400-normal.woff2',
  'assets/fonts/ibm-plex-sans-hebrew-hebrew-500-normal.woff2',
  'assets/fonts/ibm-plex-sans-hebrew-hebrew-600-normal.woff2',
  'assets/fonts/ibm-plex-sans-hebrew-latin-400-normal.woff2',
  'assets/fonts/ibm-plex-sans-hebrew-latin-500-normal.woff2',
  'assets/fonts/ibm-plex-sans-hebrew-latin-600-normal.woff2',
  'assets/fonts/ibm-plex-mono-latin-400-normal.woff2',
  'assets/fonts/ibm-plex-mono-latin-500-normal.woff2',
  'assets/fonts/ibm-plex-mono-latin-600-normal.woff2',
  'vendor/leaflet-1.9.4/leaflet.js',
  'vendor/leaflet-1.9.4/leaflet.css',
];

self.addEventListener('install', (event) => {
  // 'reload' skips the browser's HTTP cache (GitHub Pages lets it keep files for 10 minutes), so a new
  // version is never installed with some of the old version's files.
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: 'reload' })))),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  // Network first, always checked with the server ('no-cache' revalidates: an unchanged file is a quick 304),
  // so a new release shows on the next load; the saved copy serves offline.
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html'))),
  );
});
