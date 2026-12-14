/**
 * The interface language. Hebrew is the source: every UI string is written in Hebrew in the code and
 * is its own key; another language maps it through a dictionary. Strings with values use {name}
 * placeholders: t('{n} נקודות', { n: 3 }).
 */

/** @type {'he'|'en'} */
let lang = 'he';
/** @type {Record<string, string>} */
let dict = {};

/**
 * @param {'he'|'en'} next
 * @param {Record<string, string>} [dictionary]  Hebrew → this language
 */
export function setLang(next, dictionary = {}) {
  lang = next === 'en' ? 'en' : 'he';
  dict = lang === 'he' ? {} : dictionary;
}

export const getLang = () => lang;

/**
 * @param {string} text  the Hebrew string, with {placeholders}
 * @param {Record<string, string|number>} [vars]
 */
export function t(text, vars) {
  let out = lang === 'he' ? text : (dict[text] ?? text);
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return out;
}

/** One or many: t(one) for 1, t(many, { n }) otherwise. */
export function plural(n, one, many) {
  return n === 1 ? t(one) : t(many, { n });
}

/** Joins a list as prose: "a, b and c" / "א, ב ו-ג". */
export function joinAnd(items) {
  const list = items.filter(Boolean);
  if (list.length < 2) return list.join('');
  return `${list.slice(0, -1).join(', ')}${t(' ו')}${list.at(-1)}`;
}

const HEBREW = /[֐-׿]/;
const ATTRIBUTES = ['title', 'aria-label', 'placeholder', 'alt'];

/** Whether a string holds Hebrew (and so may need translating). */
export const isHebrew = (s) => typeof s === 'string' && HEBREW.test(s);

/** Translates a fixed string that may be a key; anything else is returned as is. */
export const tr = (s) => (lang !== 'he' && isHebrew(s) && s in dict ? dict[s] : s);

/** Translates the fixed text and labels of a static part of the page (index.html). */
export function translateDom(root) {
  if (lang === 'he') return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue.trim();
    if (text && isHebrew(text) && text in dict) node.nodeValue = node.nodeValue.replace(text, dict[text]);
  }
  for (const el of root.querySelectorAll('*'))
    for (const a of ATTRIBUTES) {
      const v = el.getAttribute(a);
      if (v && isHebrew(v) && v in dict) el.setAttribute(a, dict[v]);
    }
}
