// Checks the color tokens in css/app.css against the contrast rules in docs/DESIGN.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../../css/app.css', import.meta.url), 'utf8');

function tokens(selector) {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

const light = tokens(':root');
const THEMES = {
  light,
  dark: { ...light, ...tokens(":root[data-theme='dark']") },
  night: { ...light, ...tokens(":root[data-theme='night']") },
};

for (const [name, t] of Object.entries(THEMES)) {
  test(`${name}: text contrast meets WCAG AA`, () => {
    for (const [fg, bg] of [
      ['ink', 'surface'],
      ['ink', 'bg'],
      ['ink-2', 'surface'],
      ['ink-2', 'surface-2'],
      ['on-primary', 'primary'],
      ['danger', 'surface'],
    ]) {
      const ratio = contrast(t[fg], t[bg]);
      assert.ok(ratio >= 4.5, `${name} --${fg} on --${bg}: ${ratio.toFixed(2)}`);
    }
  });

  test(`${name}: point numbers on the signal color are readable (AA large/bold)`, () => {
    const ratio = contrast(t['on-signal'], t.signal);
    assert.ok(ratio >= 3, `--on-signal on --signal: ${ratio.toFixed(2)}`);
  });
}

for (const name of ['light', 'dark']) {
  test(`${name}: coordinates (ink on surface) meet AAA`, () => {
    const t = THEMES[name];
    assert.ok(contrast(t.ink, t.surface) >= 7);
  });
}
