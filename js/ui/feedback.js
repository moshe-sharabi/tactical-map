/** Toasts, clipboard and downloads. */
import { $ } from './dom.js';
import { tr } from '../i18n/i18n.js';

let toastTimer = 0;

/**
 * Brief message above the action bar, optionally with one action (such as undo); a message with an
 * action stays longer, to leave time to reach it.
 * @param {string} message
 * @param {{ label: string, run: () => void }} [action]
 */
export function toast(message, action) {
  const el = $('toast');
  el.replaceChildren(tr(message));
  el.classList.toggle('has-action', !!action);
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-action';
    button.textContent = tr(action.label);
    button.onclick = () => {
      el.classList.remove('is-visible', 'has-action');
      clearTimeout(toastTimer);
      action.run();
    };
    el.append(button);
  }
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-visible', 'has-action'), action ? 6000 : 2200);
}

/** @returns {Promise<boolean>} */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for contexts without the async clipboard API.
    const area = Object.assign(document.createElement('textarea'), { value: text });
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.append(area);
    area.select();
    let ok;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

export function download(filename, content, mime) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
