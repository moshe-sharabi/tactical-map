/** localStorage persistence. Failures (private mode, quota) are ignored: the app works without it. */

const KEYS = { settings: 'tm.settings', session: 'tm.session', history: 'tm.history' };
const HISTORY_LIMIT = 15;

export const DEFAULT_SETTINGS = Object.freeze({
  theme: 'auto', // auto | light | dark | night
  lang: 'he', // he | en: interface language
  format: 'utm',
  mode: 'replace', // replace | append
  angle: 'deg', // deg | mils
  base: 'google',
  bereshit: true, // the Bereshit polygons the points fall in
  bereshitAll: false,
  route: false,
  overlays: [], // ids from OVERLAY_SOURCES
  grid: 'none', // none | utm | itm: coordinate grid on the map
  navHeading: 'auto', // auto | compass | gps: where navigation takes the heading from
  navHeadingUp: false, // navigation turns the map so that the heading is at the top
  tileCache: true, // keep map tiles seen on the map, for use without a connection
  tileCacheMB: 1000, // how much of them, at most
});

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

export const loadSettings = () => ({ ...DEFAULT_SETTINGS, ...read(KEYS.settings, {}) });
export const saveSettings = (settings) => write(KEYS.settings, settings);

export const loadSession = () => read(KEYS.session, null);
export const saveSession = (session) => write(KEYS.session, session);

/** @returns {Array<{ text: string, at: number, count: number }>} */
export const loadHistory = () => read(KEYS.history, []);

export function addToHistory(text, count) {
  const trimmed = text.trim();
  if (!trimmed || !count) return;
  const list = loadHistory().filter((item) => item.text.trim() !== trimmed);
  list.unshift({ text, at: Date.now(), count });
  write(KEYS.history, list.slice(0, HISTORY_LIMIT));
}

export function clearHistory() {
  write(KEYS.history, []);
}
