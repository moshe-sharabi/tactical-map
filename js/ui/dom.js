/** Small DOM helpers. All text goes through textContent; no HTML strings from user data. */
import { tr } from '../i18n/i18n.js';

import { VERSION } from '../version.js';

/** @param {string} id */
export const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/**
 * Creates an element.
 * @param {string} tag  tag name, optionally with classes: "div.a.b"
 * @param {Record<string, any> | null} [props]  attributes; `on*` functions become listeners
 * @param {...(Node | string | null | undefined | false)} children
 */
export function h(tag, props, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name);
  if (classes.length) el.className = classes.join(' ');
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'class') el.className += (el.className ? ' ' : '') + value;
    // Fixed UI strings are translated here, so most call sites don't need to (see i18n.js).
    else if (key === 'text') el.textContent = tr(value);
    else if (key === 'title' || key === 'aria-label' || key === 'placeholder') el.setAttribute(key, tr(String(value)));
    else if (key in el && !key.includes('-') && key !== 'list' && key !== 'form') el[key] = value;
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    el.append(typeof child === 'string' ? tr(child) : child);
  }
  return el;
}

/** A "a · b · c" line whose parts don't break in the middle, and don't mix with each other. */
export function parts(text) {
  return text.split(' · ').flatMap((part, i) => [i ? document.createTextNode(' · ') : null, h('bdi', { text: part })]);
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Icon from the sprite. @param {string} name @param {string} [cls] */
export function icon(name, cls = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `icon ${cls}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  // The version in the URL makes a browser that kept an older sprite in memory load the new one,
  // so icons added in a release show right away (the service worker ignores the query offline).
  use.setAttribute('href', `assets/icons.svg?v=${VERSION}#${name}`);
  svg.append(use);
  return svg;
}

/** Coordinate text: monospace and isolated left-to-right inside RTL text. */
export function coord(text, cls = '') {
  return h(`span.coord.ltr${cls ? '.' + cls : ''}`, { dir: 'ltr', text });
}
