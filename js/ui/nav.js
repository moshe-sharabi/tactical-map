/**
 * Navigation on the map: to a point, along a route, or just following and recording the way walked.
 * Owns the location watch, the compass listener and the screen wake lock while it runs, and a panel
 * at the top of the screen with the distance, an arrow to the target and where the heading comes from.
 */
import {
  arrivalRadius,
  createHeadingTracker,
  chainRoutes,
  createRouteFollower,
  createTrackRecorder,
  eta,
  formatDuration,
  formatSpeed,
  headingFromOrientation,
  normalize,
  relativeBearing,
} from '../core/nav.js';
import { routeLength } from '../core/route.js';
import { t } from '../i18n/i18n.js';
import { formatDistance, inverse } from '../geo/measure.js';
import { h, icon } from './dom.js';

/* global L */

const TRACK_KEY = 'tm.track';

/** What the heading line says, and whether it is a warning. */
const HEADING_TEXT = {
  compass: {
    ok: ['מצפן', false],
    suspect: ['מצפן חשוד: לא תואם את כיוון ההליכה', true],
    inaccurate: ['מצפן לא מדויק: הזז את הטלפון בצורת 8', true],
  },
  gps: {
    ok: ['GPS', false],
    suspect: ['GPS · המצפן מזייף', true],
    inaccurate: ['GPS · מצפן לא מדויק', true],
    denied: ['GPS · אין הרשאת מצפן', true],
    'needs-permission': ['GPS · אין הרשאת מצפן', true],
    unsupported: ['GPS · אין מצפן', false],
    none: ['GPS · אין מצפן', false],
  },
  none: {
    denied: ['אין הרשאת מצפן · זוז לקבלת כיוון', true],
    'needs-permission': ['אין הרשאת מצפן · זוז לקבלת כיוון', true],
    unsupported: ['אין מצפן · זוז לקבלת כיוון', true],
    none: ['מחכה למצפן או לתנועה', true],
  },
};

/** @returns {[string, boolean]} the heading source in words, and whether it is a warning */
export function headingLabel(h) {
  if (h.source === 'none' && h.mode === 'compass') return ['אין קריאת מצפן', true];
  if (h.source === 'none' && h.mode === 'gps') return ['GPS · זוז לקבלת כיוון', true];
  if (h.source === 'gps' && h.stale) return ['GPS · כיוון אחרון (עומד)', true];
  const table = HEADING_TEXT[h.source];
  return table[h.compass] || table.none || ['מצפן', false];
}

const MODES = /** @type {const} */ ([
  ['auto', 'אוטו'],
  ['compass', 'מצפן'],
  ['gps', 'GPS'],
]);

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
 * @param {() => 'auto'|'compass'|'gps'} o.headingMode  the saved heading source
 * @param {(mode: 'auto'|'compass'|'gps') => void} o.onHeadingMode
 */
export function createNavigator(o) {
  let session = null;

  /* ------------------------------- sensors ------------------------------ */
  function startCompass(s) {
    const onEvent = (e) => {
      if (session !== s) return;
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
    s.listenCompass = listen;

    const DOE = /** @type {any} */ (window).DeviceOrientationEvent;
    if ('ondeviceorientationabsolute' in window) listen('deviceorientationabsolute');
    else if (DOE && typeof DOE.requestPermission === 'function') {
      // iOS: only from a tap. Navigation starts from one, so ask now (before anything async).
      s.heading.setCompassAccess('needs-permission');
      requestCompass(s);
    } else if (DOE) listen('deviceorientation');
    else s.heading.setCompassAccess('unsupported');
  }

  function requestCompass(s) {
    const DOE = /** @type {any} */ (window).DeviceOrientationEvent;
    if (typeof DOE?.requestPermission !== 'function') return;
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
        onFix(s, {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          speed: pos.coords.speed,
          heading: pos.coords.heading,
        });
      },
      (err) => {
        if (session !== s) return;
        if (err.code === 1) {
          o.notify('אין גישה למיקום. אשר הרשאת מיקום לאתר.');
          stop();
        } else {
          s.signal = t('אין קליטת GPS');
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
    s.me = fix;
    s.signal = fix.accuracy > 50 ? t('קליטה חלשה (±{n} מ׳)', { n: Math.round(fix.accuracy) }) : '';
    s.heading.fix(fix, performance.now());
    o.onLocate({ lat: fix.lat, lon: fix.lon, accuracy: fix.accuracy });

    if (s.follower) {
      s.progress = s.follower.update(fix);
      if (s.progress.leftRoute) {
        navigator.vibrate?.([300, 150, 300]);
        o.notify('סטית מהציר');
      }
      if (s.progress.backOnRoute) o.notify('חזרת לציר');
      if (s.progress.arrived && !s.arrived) {
        if (s.leg < s.chain.length - 1) nextLeg(s, fix);
        else arrive(s);
      }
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
    if (s.follow && !s.zooming) o.centerOn(L.latLng(fix.lat, fix.lon), Math.max(o.leaflet.getZoom(), 16));
    schedule();
  }

  /** The end of one route of a chain: on to the next, which starts here. */
  function nextLeg(s, fix) {
    s.leg++;
    const { route, coords } = s.chain[s.leg];
    s.follower = createRouteFollower(coords);
    s.progress = s.follower.update(fix);
    s.title = t('ניווט בציר {name}', { name: route.name });
    s.panel.querySelector('.nav-title').textContent = s.title;
    navigator.vibrate?.([200, 100, 200]);
    o.notify(t('ממשיך לציר "{name}"', { name: route.name }));
  }

  function arrive(s) {
    s.arrived = true;
    navigator.vibrate?.([200, 100, 200, 100, 400]);
    o.notify(t('הגעת ל{name}', { name: s.goalName }));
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

  /**
   * The position, its accuracy, the heading cone and the line to the goal. The same layers are moved
   * on each fix, and never while a zoom (a pinch) is under way: a layer drawn mid-pinch is placed for
   * the old zoom and floats off until the next fix.
   */
  function drawMap(s, heading) {
    if (s.zooming || !s.me) return;
    const me = L.latLng(s.me.lat, s.me.lon);
    const g = goal(s);
    const m = s.mapLayers;
    if (!m.dot) {
      m.accuracy = L.circle(me, { radius: 1, weight: 1, opacity: 0.4, fillOpacity: 0.06, interactive: false });
      m.line = L.polyline([], { weight: 2, dashArray: '6 6', interactive: false });
      m.dot = L.marker(me, {
        icon: L.divIcon({
          className: 'nav-me',
          html: '<div class="nav-cone" hidden></div><div class="me-dot"></div>',
          iconSize: [64, 64],
          iconAnchor: [32, 32],
        }),
        interactive: false,
        keyboard: false,
      });
      m.group.addLayer(m.accuracy).addLayer(m.line).addLayer(m.dot);
    }
    const ink = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim();
    m.accuracy.setLatLng(me).setRadius(s.me.accuracy).setStyle({ color: ink });
    m.line.setLatLngs(g && !s.arrived ? [me, [g.lat, g.lon]] : []).setStyle({ color: ink });
    m.dot.setLatLng(me);
    const cone = m.dot.getElement()?.querySelector('.nav-cone');
    if (cone) {
      cone.hidden = heading.heading == null;
      if (heading.heading != null) cone.style.rotate = `${heading.heading}deg`;
    }
  }

  function render() {
    const s = session;
    if (!s) return;
    const heading = s.heading.current(performance.now());
    drawMap(s, heading);

    const g = goal(s);
    const me = s.me;
    const leg = me && g ? inverse(me, g) : null;
    const remaining = s.progress ? s.progress.remaining + s.chainLeft[s.leg] : leg?.distance;
    const q = (sel) => s.panel.querySelector(sel);

    // The arrow: relative to the heading when there is one, else north-up (the dial shows north).
    const dial = q('.nav-dial');
    dial.style.setProperty('--north', `${heading.heading == null ? 0 : -heading.heading}deg`);
    dial.classList.toggle('north-up', heading.heading == null);
    const arrow = q('.nav-arrow');
    arrow.hidden = !leg || s.arrived;
    if (leg)
      arrow.style.setProperty(
        '--turn',
        `${heading.heading == null ? leg.bearing : relativeBearing(leg.bearing, heading.heading)}deg`,
      );

    const big = q('.nav-distance');
    const sub = q('.nav-sub');
    if (!me) {
      big.textContent = '…';
      sub.textContent = t('מחכה למיקום');
    } else if (s.arrived) {
      big.textContent = t('הגעת');
      sub.textContent = s.goalName;
    } else if (leg) {
      big.textContent = formatDistance(remaining);
      const parts = [o.angleText(leg.bearing)];
      const time = eta(remaining, heading.speed);
      if (time != null) parts.push(formatDuration(time));
      if (heading.moving) parts.push(formatSpeed(heading.speed));
      sub.textContent = parts.join(' · ');
    } else {
      big.textContent = heading.moving ? formatSpeed(heading.speed) : t('עומד');
      sub.textContent = heading.heading == null ? '' : o.angleText(normalize(heading.heading));
    }

    const route = q('.nav-route');
    if (s.progress && me && !s.arrived) {
      const parts = [];
      if (s.chain.length > 1) parts.push(t('ציר {i} מתוך {n}', { i: s.leg + 1, n: s.chain.length }));
      parts.push(
        t('לנקודה {i} מתוך {n}: {d}', {
          i: s.progress.target,
          n: s.chain[s.leg].coords.length - 1,
          d: formatDistance(leg.distance),
        }),
      );
      route.hidden = false;
      route.textContent = parts.join(' · ');
    } else route.hidden = true;

    const off = q('.nav-off');
    off.hidden = !s.progress?.offRoute;
    if (s.progress?.offRoute) {
      const d = formatDistance(Math.abs(s.progress.crossTrack));
      off.textContent = t(s.progress.crossTrack > 0 ? 'מחוץ לציר: {d} ימינה ממנו' : 'מחוץ לציר: {d} שמאלה ממנו', { d });
    }

    const [label, warn] = headingLabel(heading);
    const text = t(label);
    const status = q('.nav-heading');
    status.textContent = s.signal ? `${text} · ${s.signal}` : text;
    status.classList.toggle('warn', warn || !!s.signal);
    for (const b of s.panel.querySelectorAll('[data-mode]'))
      b.setAttribute('aria-pressed', String(b.getAttribute('data-mode') === heading.mode));
    q('[data-nav="compass"]').hidden = heading.compass !== 'needs-permission';

    const rec = q('[data-nav="record"]');
    rec.setAttribute('aria-pressed', String(!!s.recorder));
    rec.querySelector('span').textContent = s.recorder ? formatDistance(s.recorder.length) : '';
    rec.title = t(s.recorder ? 'עצור הקלטה (נשמר כציר)' : 'הקלט מסלול');
    rec.setAttribute('aria-label', rec.title);
    q('[data-nav="follow"]').setAttribute('aria-pressed', String(s.follow));
  }

  function buildPanel(s) {
    const tool = (key, label, iconName, extra = {}) =>
      h(
        'button.btn.btn-quiet.nav-tool',
        { type: 'button', 'data-nav': key, 'aria-label': label, title: label, ...extra },
        icon(iconName, 'icon-sm'),
        h('span'),
      );
    s.panel.replaceChildren(
      h(
        'div.nav-main',
        null,
        h(
          'div.nav-dial',
          { 'aria-hidden': 'true' },
          h('span.nav-north', { text: 'צ' }),
          h('div.nav-arrow', null, icon('arrow-up')),
        ),
        h(
          'div.nav-figures',
          null,
          h('div.nav-title', { text: s.title }),
          h('div.nav-line', null, h('span.nav-distance', { role: 'status', text: '…' }), h('span.nav-sub')),
        ),
        h(
          'button.btn.btn-quiet.btn-icon',
          { type: 'button', 'data-nav': 'stop', 'aria-label': 'עצור ניווט', title: 'עצור ניווט' },
          icon('x'),
        ),
      ),
      h('div.nav-route', { hidden: true }),
      h('div.nav-off', { hidden: true, role: 'alert' }),
      h(
        'div.nav-bar',
        null,
        h(
          'div.nav-modes',
          { role: 'group', 'aria-label': 'מקור הכיוון' },
          ...MODES.map(([mode, text]) =>
            h('button', { type: 'button', 'data-mode': mode, 'aria-pressed': 'false', text }),
          ),
        ),
        h('div.nav-heading'),
        tool('compass', 'אפשר מצפן', 'compass', { hidden: true }),
        tool('record', 'הקלט מסלול', 'circle-dot', { 'aria-pressed': 'false' }),
        tool('follow', 'עקוב אחרי המיקום', 'locate-fixed', { 'aria-pressed': 'true' }),
      ),
    );
    s.panel.onclick = (e) => {
      const target = /** @type {HTMLElement} */ (e.target);
      if (session !== s) return;
      const mode = target.closest('[data-mode]')?.getAttribute('data-mode');
      if (mode) {
        s.heading.setMode(/** @type {any} */ (mode));
        o.onHeadingMode(/** @type {any} */ (mode));
        if (mode !== 'gps') requestCompass(s);
      }
      const key = target.closest('[data-nav]')?.getAttribute('data-nav');
      if (key === 'stop') return stop();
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
   * @param {{ title: string, goalName?: string, target?: {lat: number, lon: number}|null,
   *   chain?: Array<{ route: any, coords: Array<[number, number]> }>, record?: boolean }} what
   */
  function start(what) {
    if (session) stop();
    const chain = what.chain || [];
    const s = {
      title: what.title,
      goalName: what.goalName || what.title,
      target: what.target || null,
      chain,
      leg: 0,
      // Length of the routes after each one, for the distance left to the end of the chain.
      chainLeft: chain.map((_, i) => chain.slice(i + 1).reduce((sum, c) => sum + routeLength(c.coords), 0)),
      follower: chain.length ? createRouteFollower(chain[0].coords) : null,
      progress: null,
      heading: createHeadingTracker(),
      me: null,
      arrived: false,
      follow: true,
      zooming: false,
      recorder: null,
      signal: '',
      lock: null,
      gotCompass: false,
      cleanup: [],
      panel: o.panel,
      mapLayers: { group: L.layerGroup().addTo(o.leaflet) },
      listenCompass: () => {},
    };
    s.heading.setMode(o.headingMode());
    session = s;
    buildPanel(s);
    startCompass(s);
    if (!startLocation(s)) {
      session = null;
      return;
    }
    keepAwake(s);
    const map = o.leaflet;
    const onDrag = () => {
      if (session === s && s.follow) {
        s.follow = false;
        render();
      }
    };
    const onZoomStart = () => (s.zooming = true);
    const onZoomEnd = () => {
      s.zooming = false;
      if (session === s) render();
    };
    map.on('dragstart', onDrag).on('zoomstart', onZoomStart).on('zoomend', onZoomEnd);
    s.cleanup.push(() => {
      map.off('dragstart', onDrag).off('zoomstart', onZoomStart).off('zoomend', onZoomEnd);
      map.removeLayer(s.mapLayers.group);
    });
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
    o.panel.hidden = true;
    o.panel.replaceChildren();
    o.onActive(false);
    o.onLocate(null);
  }

  return {
    /** @param {{ name: string, lat: number, lon: number }} p */
    toPoint(p, me) {
      start({
        title: t('ניווט אל {name}', { name: p.name }),
        goalName: p.name,
        target: { lat: p.lat, lon: p.lon },
        me,
      });
    },
    /**
     * Along a route, and on along the routes that continue it (see chainRoutes).
     * @param {{ id: string, name: string, coords: Array<[number, number]>, directed?: boolean }} route
     * @param {any} me
     * @param {Array<any>} [routes]  all the routes, for the continuations
     */
    alongRoute(route, me, routes = [route]) {
      const chain = chainRoutes(route, routes, me || null);
      const last = chain[chain.length - 1].route;
      start({
        title: t('ניווט בציר {name}', { name: route.name }),
        goalName: t('סוף {name}', { name: last.name }),
        chain,
        me,
      });
      if (chain.length > 1)
        o.notify(t('{n} צירים ברצף: {list}', { n: chain.length, list: chain.map((c) => c.route.name).join(t(' ← ')) }));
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
