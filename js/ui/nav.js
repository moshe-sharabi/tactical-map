/**
 * Navigation on the map: to a point, along a route, or just following and recording the way walked.
 * Owns the location watch, the compass listener and the screen wake lock while it runs, and a panel
 * at the top of the screen with the distance, an arrow to the target and where the heading comes from.
 */
import {
  arrivalRadius,
  createHeadingTracker,
  createRouteFollower,
  createTrackRecorder,
  eta,
  formatDuration,
  formatSpeed,
  headingFromOrientation,
  normalize,
  orientRoute,
  relativeBearing,
} from '../core/nav.js';
import { formatDistance, inverse } from '../geo/measure.js';
import { h, icon } from './dom.js';

/* global L */

const TRACK_KEY = 'tm.track';

/** What the heading chip says, and whether it is a warning. */
const HEADING_TEXT = {
  compass: {
    ok: ['מצפן', false],
    suspect: ['מצפן חשוד: בדוק בהליכה', true],
    inaccurate: ['מצפן לא מדויק: הזז את הטלפון בצורת 8', true],
  },
  gps: {
    suspect: ['המצפן מזייף · כיוון לפי GPS', true],
    inaccurate: ['מצפן לא מדויק · כיוון לפי GPS', true],
    denied: ['אין הרשאת מצפן · כיוון לפי GPS', true],
    'needs-permission': ['אין הרשאת מצפן · כיוון לפי GPS', true],
    unsupported: ['אין מצפן · כיוון לפי GPS', false],
    none: ['אין מצפן · כיוון לפי GPS', false],
  },
  none: {
    denied: ['אין הרשאת מצפן · התחל ללכת לקבלת כיוון', true],
    'needs-permission': ['אין הרשאת מצפן · התחל ללכת לקבלת כיוון', true],
    unsupported: ['אין מצפן · התחל ללכת לקבלת כיוון', true],
    none: ['מחכה למצפן או לתנועה', true],
  },
};

export function headingLabel(h) {
  if (h.source === 'gps' && h.stale) return ['כיוון אחרון לפי GPS (עומד)', true];
  const table = HEADING_TEXT[h.source];
  return table[h.compass] || table.none || ['מצפן', false];
}

/**
 * @param {object} o
 * @param {any} o.leaflet  the L.Map
 * @param {(latlng: any, zoom: number) => void} o.centerOn  centres in the uncovered part of the map
 * @param {HTMLElement} o.panel
 * @param {(deg: number) => string} o.angleText  degrees or mils, per the settings
 * @param {(message: string) => void} o.notify
 * @param {(active: boolean) => void} o.onActive  the panel shows or hides
 * @param {(me: {lat: number, lon: number, accuracy: number}|null) => void} o.onLocate
 * @param {(coords: Array<[number, number]>) => void} o.onTrack  a recorded track to keep as a route
 */
export function createNavigator(o) {
  const layer = L.layerGroup().addTo(o.leaflet);
  let session = null;

  /* ------------------------------- sensors ------------------------------ */
  function startCompass(s) {
    const onEvent = (e) => {
      if (!session || session !== s) return;
      const absolute = e.type === 'deviceorientationabsolute' || e.absolute || Number.isFinite(e.webkitCompassHeading);
      if (!absolute) return;
      const value = headingFromOrientation(e, screen.orientation?.angle ?? window.orientation ?? 0);
      if (value == null) return;
      s.heading.compass(
        value,
        performance.now(),
        Number.isFinite(e.webkitCompassAccuracy) ? e.webkitCompassAccuracy : null,
      );
      s.gotCompass = true;
      schedule();
    };
    const listen = (type) => {
      addEventListener(type, onEvent);
      s.cleanup.push(() => removeEventListener(type, onEvent));
      // No reading at all after a while: there is no compass (most desktops, some phones).
      const timer = setTimeout(() => {
        if (session === s && !s.gotCompass) {
          s.heading.setCompassAccess('unsupported');
          render();
        }
      }, 2500);
      s.cleanup.push(() => clearTimeout(timer));
    };

    const DOE = /** @type {any} */ (window).DeviceOrientationEvent;
    if ('ondeviceorientationabsolute' in window) listen('deviceorientationabsolute');
    else if (DOE && typeof DOE.requestPermission === 'function') {
      // iOS: only from a tap. Navigation starts from one, so ask now (before anything async).
      s.heading.setCompassAccess('needs-permission');
      requestCompass(s);
    } else if (DOE) listen('deviceorientation');
    else s.heading.setCompassAccess('unsupported');
    s.listenCompass = listen;
  }

  function requestCompass(s) {
    const DOE = /** @type {any} */ (window).DeviceOrientationEvent;
    DOE.requestPermission()
      .then((answer) => {
        if (session !== s) return;
        if (answer === 'granted') s.listenCompass('deviceorientation');
        else s.heading.setCompassAccess('denied');
        render();
      })
      .catch(() => {
        // Not from a tap (it stays "needs permission", with a button to ask again).
        if (session === s) render();
      });
  }

  function startLocation(s) {
    if (!('geolocation' in navigator)) {
      o.notify('המכשיר לא תומך במיקום');
      return false;
    }
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        if (session !== s) return;
        const fix = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          speed: pos.coords.speed,
          heading: pos.coords.heading,
        };
        onFix(s, fix);
      },
      (err) => {
        if (session !== s) return;
        if (err.code === 1) {
          o.notify('אין גישה למיקום. אשר הרשאת מיקום לאתר.');
          stop();
        } else {
          s.signal = 'אין קליטת GPS';
          render();
        }
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 },
    );
    s.cleanup.push(() => navigator.geolocation.clearWatch(id));
    return true;
  }

  async function keepAwake(s) {
    const wl = /** @type {any} */ (navigator).wakeLock;
    if (!wl) return;
    const acquire = async () => {
      if (session !== s || document.visibilityState !== 'visible') return;
      try {
        s.lock = await wl.request('screen');
      } catch {
        // Low battery mode and the like: the screen may turn off.
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') acquire();
    };
    document.addEventListener('visibilitychange', onVisible);
    s.cleanup.push(() => {
      document.removeEventListener('visibilitychange', onVisible);
      s.lock?.release?.().catch(() => {});
    });
    await acquire();
  }

  /* -------------------------------- fixes ------------------------------- */
  function onFix(s, fix) {
    const t = performance.now();
    s.me = fix;
    s.signal = fix.accuracy > 50 ? `קליטה חלשה (±${Math.round(fix.accuracy)} מ׳)` : '';
    s.heading.fix(fix, t);
    o.onLocate({ lat: fix.lat, lon: fix.lon, accuracy: fix.accuracy });

    if (s.follower) {
      s.progress = s.follower.update(fix);
      if (s.progress.leftRoute) {
        navigator.vibrate?.([300, 150, 300]);
        o.notify('סטית מהציר');
      }
      if (s.progress.backOnRoute) o.notify('חזרת לציר');
      if (s.progress.arrived && !s.arrived) arrive(s);
    } else if (s.target) {
      const d = inverse(fix, s.target).distance;
      if (d < arrivalRadius(fix.accuracy) && !s.arrived) arrive(s);
    }
    if (s.recorder?.add(fix)) {
      try {
        localStorage.setItem(TRACK_KEY, JSON.stringify(s.recorder.coords));
      } catch {
        // Storage full: the track is still in memory.
      }
    }
    if (s.follow) o.centerOn(L.latLng(fix.lat, fix.lon), Math.max(o.leaflet.getZoom(), 16));
    schedule();
  }

  function arrive(s) {
    s.arrived = true;
    navigator.vibrate?.([200, 100, 200, 100, 400]);
    o.notify(`הגעת ל${s.title}`);
  }

  /* ------------------------------- drawing ------------------------------- */
  let frame = 0;
  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), render()));
  }

  /** Where the arrow points: the target point, or the next vertex of the route. */
  function goal(s) {
    if (s.progress) return { lat: s.progress.targetPoint[0], lon: s.progress.targetPoint[1] };
    return s.target;
  }

  function drawMap(s, heading) {
    layer.clearLayers();
    const me = s.me;
    if (!me) return;
    const g = goal(s);
    if (g && !s.arrived) {
      L.polyline(
        [
          [me.lat, me.lon],
          [g.lat, g.lon],
        ],
        {
          color: getComputedStyle(document.documentElement).getPropertyValue('--ink').trim(),
          weight: 2,
          dashArray: '6 6',
          interactive: false,
        },
      ).addTo(layer);
    }
    L.circle([me.lat, me.lon], {
      radius: me.accuracy,
      weight: 1,
      opacity: 0.4,
      fillOpacity: 0.06,
      interactive: false,
      className: 'nav-accuracy',
    }).addTo(layer);
    const cone = heading.heading == null ? '' : `<div class="nav-cone" style="rotate:${heading.heading}deg"></div>`;
    L.marker([me.lat, me.lon], {
      icon: L.divIcon({
        className: 'nav-me',
        html: `${cone}<div class="me-dot"></div>`,
        iconSize: [64, 64],
        iconAnchor: [32, 32],
      }),
      interactive: false,
      keyboard: false,
    }).addTo(layer);
  }

  function render() {
    const s = session;
    if (!s) return;
    const now = performance.now();
    const heading = s.heading.current(now);
    drawMap(s, heading);

    const g = goal(s);
    const me = s.me;
    const leg = me && g ? inverse(me, g) : null;
    const remaining = s.progress ? s.progress.remaining : leg?.distance;

    // The arrow: relative to the heading when there is one, else north-up (the dial shows north).
    const dial = s.panel.querySelector('.nav-dial');
    const north = heading.heading == null ? 0 : -heading.heading;
    dial.style.setProperty('--north', `${north}deg`);
    const arrow = s.panel.querySelector('.nav-arrow');
    arrow.hidden = !leg || s.arrived;
    if (leg)
      arrow.style.setProperty(
        '--turn',
        `${heading.heading == null ? leg.bearing : relativeBearing(leg.bearing, heading.heading)}deg`,
      );
    dial.classList.toggle('north-up', heading.heading == null);

    const big = s.panel.querySelector('.nav-distance');
    const sub = s.panel.querySelector('.nav-sub');
    if (!me) {
      big.textContent = '…';
      sub.textContent = 'מחכה למיקום';
    } else if (s.arrived) {
      big.textContent = 'הגעת';
      sub.textContent = s.title;
    } else if (leg) {
      big.textContent = formatDistance(remaining);
      const parts = [`כיוון ${o.angleText(leg.bearing)}`];
      const time = eta(remaining, heading.speed);
      if (time != null) parts.push(formatDuration(time));
      if (heading.moving) parts.push(formatSpeed(heading.speed));
      sub.textContent = parts.join(' · ');
    } else {
      big.textContent = heading.moving ? formatSpeed(heading.speed) : 'עומד';
      sub.textContent = heading.heading == null ? '' : `כיוון ${o.angleText(normalize(heading.heading))}`;
    }

    const route = s.panel.querySelector('.nav-route');
    if (s.progress && me && !s.arrived) {
      const total = s.coords.length - 1;
      route.hidden = false;
      route.textContent = `לנקודה ${s.progress.target} מתוך ${total}: ${formatDistance(leg.distance)}`;
    } else route.hidden = true;

    const off = s.panel.querySelector('.nav-off');
    if (s.progress?.offRoute) {
      off.hidden = false;
      const side = s.progress.crossTrack > 0 ? 'ימינה' : 'שמאלה';
      off.textContent = `מחוץ לציר: ${formatDistance(Math.abs(s.progress.crossTrack))} ${side} ממנו`;
    } else off.hidden = true;

    const [text, warn] = headingLabel(heading);
    const chip = s.panel.querySelector('.nav-heading');
    chip.querySelector('span').textContent = text;
    chip.classList.toggle('warn', warn);
    s.panel.querySelector('.nav-signal').textContent = s.signal || '';
    s.panel.querySelector('.nav-signal').hidden = !s.signal;
    s.panel.querySelector('[data-nav="compass"]').hidden = heading.compass !== 'needs-permission';

    const rec = s.panel.querySelector('[data-nav="record"]');
    rec.setAttribute('aria-pressed', String(!!s.recorder));
    rec.querySelector('span').textContent = s.recorder ? `מקליט · ${formatDistance(s.recorder.length)}` : 'הקלט מסלול';
    s.panel.querySelector('[data-nav="follow"]').setAttribute('aria-pressed', String(s.follow));
  }

  function buildPanel(title) {
    const btn = (key, label, iconName, extra = {}) =>
      h(
        `button.btn.nav-btn`,
        { type: 'button', 'data-nav': key, ...extra },
        icon(iconName, 'icon-sm'),
        h('span', { text: label }),
      );
    const panel = o.panel;
    panel.replaceChildren(
      h(
        'div.nav-head',
        null,
        h('div.nav-title', { text: title }),
        h(
          'button.btn.btn-quiet.btn-icon',
          { type: 'button', 'data-nav': 'stop', 'aria-label': 'עצור ניווט', title: 'עצור ניווט' },
          icon('x'),
        ),
      ),
      h(
        'div.nav-main',
        null,
        h(
          'div.nav-dial',
          { 'aria-hidden': 'true' },
          h('span.nav-north', { text: 'צ' }),
          h('div.nav-arrow', null, icon('arrow-up')),
        ),
        h('div.nav-figures', null, h('div.nav-distance', { role: 'status', text: '…' }), h('div.nav-sub')),
      ),
      h('div.nav-route', { hidden: true }),
      h('div.nav-off', { hidden: true, role: 'alert' }),
      h(
        'div.nav-status',
        null,
        h('div.nav-heading', null, icon('compass', 'icon-sm'), h('span')),
        h('div.nav-signal', { hidden: true }),
      ),
      h(
        'div.nav-buttons',
        null,
        btn('record', 'הקלט מסלול', 'circle-dot', { 'aria-pressed': 'false' }),
        btn('follow', 'עקוב', 'locate-fixed', { 'aria-pressed': 'true' }),
        btn('compass', 'אפשר מצפן', 'compass', { hidden: true }),
      ),
    );
    panel.onclick = (e) => {
      const b = /** @type {HTMLElement} */ (e.target).closest('[data-nav]');
      const s = session;
      if (!b || !s) return;
      const key = b.getAttribute('data-nav');
      if (key === 'stop') stop();
      if (key === 'record') toggleRecording(s);
      if (key === 'follow') {
        s.follow = !s.follow;
        if (s.follow && s.me) o.centerOn(L.latLng(s.me.lat, s.me.lon), Math.max(o.leaflet.getZoom(), 16));
      }
      if (key === 'compass') requestCompass(s);
      render();
    };
  }

  /* ------------------------------ recording ----------------------------- */
  function toggleRecording(s) {
    if (s.recorder) finishRecording(s);
    else {
      s.recorder = createTrackRecorder();
      if (s.me) s.recorder.add(s.me);
      o.notify('ההקלטה התחילה. היא נשמרת כציר כשתעצור.');
    }
  }

  function finishRecording(s) {
    const coords = s.recorder.coords;
    s.recorder = null;
    localStorage.removeItem(TRACK_KEY);
    if (coords.length >= 2) o.onTrack(coords);
    else o.notify('לא הוקלט מסלול (לא זזת מספיק)');
  }

  /* -------------------------------- public ------------------------------ */
  /**
   * @param {{ title: string, target?: {lat: number, lon: number}|null, route?: any, me?: any, record?: boolean }} what
   */
  function start(what) {
    if (session) stop();
    const s = {
      title: what.title,
      target: what.target || null,
      coords: null,
      follower: null,
      progress: null,
      heading: createHeadingTracker(),
      me: null,
      arrived: false,
      follow: true,
      recorder: null,
      signal: '',
      lock: null,
      gotCompass: false,
      cleanup: [],
      panel: o.panel,
      listenCompass: () => {},
    };
    if (what.route) {
      s.coords = orientRoute(what.route, what.me || null);
      s.follower = createRouteFollower(s.coords);
    }
    session = s;
    buildPanel(what.title);
    startCompass(s);
    if (!startLocation(s)) {
      session = null;
      return;
    }
    keepAwake(s);
    const onDrag = () => {
      if (session === s && s.follow) {
        s.follow = false;
        render();
      }
    };
    o.leaflet.on('dragstart', onDrag);
    s.cleanup.push(() => o.leaflet.off('dragstart', onDrag));
    if (what.record) toggleRecording(s);
    o.panel.hidden = false;
    o.onActive(true);
    render();
  }

  function stop() {
    const s = session;
    if (!s) return;
    if (s.recorder) finishRecording(s);
    session = null;
    for (const fn of s.cleanup) fn();
    layer.clearLayers();
    o.panel.hidden = true;
    o.panel.replaceChildren();
    o.onActive(false);
    o.onLocate(null);
  }

  return {
    /** @param {{ name: string, lat: number, lon: number }} p */
    toPoint(p, me) {
      start({ title: `ניווט אל ${p.name}`, target: { lat: p.lat, lon: p.lon }, me });
    },
    /** @param {{ name: string, coords: Array<[number, number]>, directed?: boolean }} route */
    alongRoute(route, me) {
      start({ title: `ניווט בציר ${route.name}`, route, me });
    },
    /** Following and recording, with no target. */
    record() {
      start({ title: 'הקלטת מסלול', record: true });
    },
    stop,
    get active() {
      return !!session;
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
