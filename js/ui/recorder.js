/**
 * Track recording, on its own: it runs with or without navigation, has its own location watch and
 * keeps the screen on. A chip on the map shows the distance so far and stops it; the way walked is
 * drawn as it grows. Stopping keeps it as a route. Every new point is also saved, so a page that is
 * closed while recording leaves the track for the next visit (see takeLeftoverTrack).
 */
import { createTrackRecorder } from '../core/nav.js';
import { formatDistance } from '../geo/measure.js';
import { h, icon } from './dom.js';

/* global L */

export const TRACK_KEY = 'tm.track';

/**
 * @param {object} o
 * @param {any} o.leaflet  the L.Map
 * @param {HTMLElement} o.chip  where the recording shows
 * @param {(message: string) => void} o.notify
 * @param {(coords: Array<[number, number]>) => void} o.onTrack  a recorded track to keep as a route
 * @param {(active: boolean) => void} [o.onChange]
 */
export function createRecorder(o) {
  let rec = null;

  function save() {
    try {
      localStorage.setItem(TRACK_KEY, JSON.stringify(rec.track.coords));
    } catch {
      // Storage full: the track is still in memory.
    }
  }

  function render() {
    if (!rec) return;
    rec.line.setLatLngs(rec.track.coords);
    rec.distance.textContent = formatDistance(rec.track.length);
  }

  async function keepAwake(r) {
    const wl = /** @type {any} */ (navigator).wakeLock;
    if (!wl) return;
    const acquire = async () => {
      if (rec !== r || document.visibilityState !== 'visible') return;
      try {
        r.lock = await wl.request('screen');
      } catch {
        // Low battery mode and the like: the screen may turn off.
      }
    };
    const onVisible = () => document.visibilityState === 'visible' && acquire();
    document.addEventListener('visibilitychange', onVisible);
    r.cleanup.push(() => {
      document.removeEventListener('visibilitychange', onVisible);
      r.lock?.release?.().catch(() => {});
    });
    await acquire();
  }

  function start() {
    if (rec) return;
    if (!('geolocation' in navigator)) {
      o.notify('המכשיר לא תומך במיקום');
      return;
    }
    const r = {
      track: createTrackRecorder(),
      line: L.polyline([], { color: '#dc2626', weight: 4, opacity: 0.85, interactive: false }).addTo(o.leaflet),
      distance: h('span.rec-distance', { text: formatDistance(0) }),
      lock: null,
      cleanup: [],
    };
    rec = r;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        if (rec !== r) return;
        const fix = { lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy };
        if (r.track.add(fix)) {
          save();
          render();
        }
      },
      (err) => {
        if (rec !== r || err.code !== 1) return;
        o.notify('אין גישה למיקום. אשר הרשאת מיקום לאתר.');
        stop({ discard: true });
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 },
    );
    r.cleanup.push(() => navigator.geolocation.clearWatch(id));
    r.cleanup.push(() => o.leaflet.removeLayer(r.line));
    keepAwake(r);

    o.chip.replaceChildren(
      h('span.rec-dot', { 'aria-hidden': 'true' }),
      h('span.rec-label', { text: 'מקליט' }),
      r.distance,
      h(
        'button.btn.btn-quiet.btn-icon.rec-stop',
        {
          type: 'button',
          title: 'עצור הקלטה (נשמר כציר)',
          'aria-label': 'עצור הקלטה (נשמר כציר)',
          onclick: () => stop(),
        },
        icon('square', 'icon-sm'),
      ),
    );
    o.chip.hidden = false;
    o.notify('ההקלטה התחילה. היא נשמרת כציר כשתעצור.');
    o.onChange?.(true);
  }

  /** Stops, and keeps the track as a route unless `discard`. */
  function stop({ discard = false } = {}) {
    const r = rec;
    if (!r) return;
    rec = null;
    for (const fn of r.cleanup) fn();
    o.chip.hidden = true;
    o.chip.replaceChildren();
    try {
      localStorage.removeItem(TRACK_KEY);
    } catch {
      // Nothing to remove.
    }
    const coords = r.track.coords;
    if (!discard) {
      if (coords.length >= 2) o.onTrack(coords);
      else o.notify('לא הוקלט מסלול (לא זזת מספיק)');
    }
    o.onChange?.(false);
  }

  return {
    start,
    stop,
    toggle: () => (rec ? stop() : start()),
    get active() {
      return !!rec;
    },
    get length() {
      return rec ? rec.track.length : 0;
    },
  };
}

/** A track left behind by a page that was closed while recording, if any; it is removed. */
export function takeLeftoverTrack() {
  try {
    const coords = JSON.parse(localStorage.getItem(TRACK_KEY) || 'null');
    localStorage.removeItem(TRACK_KEY);
    return Array.isArray(coords) && coords.length >= 2 ? coords : null;
  } catch {
    return null;
  }
}
