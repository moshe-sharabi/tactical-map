// The English dictionary covers every Hebrew string in the interface, and the helpers behave.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import EN from '../../js/i18n/en.js';
import { joinAnd, plural, setLang, t, tr } from '../../js/i18n/i18n.js';

const root = new URL('../../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const HEBREW = /[֐-׿]/;
// Strings that stay as they are in English: the language's own name, a font probe, the Hebrew sample.
const KEEP = (s) => s === 'עברית' || s === 'אבג abc' || s.startsWith('1 - עין');

async function sources() {
  const files = [];
  for (const dir of ['js', 'js/core', 'js/geo', 'js/i18n', 'js/ui'])
    for (const f of await readdir(new URL(dir, root))) if (f.endsWith('.js')) files.push(`${dir}/${f}`);
  return Promise.all(files.map(async (f) => [f, await read(f)]));
}

/** Quoted strings on each line, outside comments. */
function literals(code) {
  const out = [];
  const lines = code.replace(/\/\*[\s\S]*?\*\//g, '').split('\n');
  for (const line of lines) {
    const text = line.replace(/(^|\s)\/\/\s.*$/, '');
    for (const m of text.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)) {
      const s = (m[1] ?? m[2]).replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\n/g, '\n');
      if (HEBREW.test(s) && !KEEP(s)) out.push(s);
    }
  }
  return out;
}

test('every Hebrew string in the code has an English entry', async () => {
  const missing = [];
  for (const [file, code] of await sources())
    for (const s of literals(code)) if (!(s in EN)) missing.push(`${file}: ${JSON.stringify(s)}`);
  assert.deepEqual(missing, []);
});

test('every Hebrew text and label in index.html has an English entry', async () => {
  const html = (await read('index.html')).replace(/<script[\s\S]*?<\/script>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const found = [
    ...[...html.matchAll(/(?:title|aria-label|placeholder|alt)="([^"]*)"/g)].map((m) => unescape(m[1])),
    ...[...html.matchAll(/>([^<>]+)</g)].map((m) => unescape(m[1]).trim()),
  ];
  assert.deepEqual(
    found.filter((s) => HEBREW.test(s) && !(s in EN)),
    [],
  );
});

test('English entries keep their placeholders', () => {
  const names = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const [he, en] of Object.entries(EN)) assert.deepEqual(names(en), names(he), he);
});

test('t, plural, joinAnd and tr in Hebrew and English', () => {
  try {
    assert.equal(t('{n} נקודות', { n: 3 }), '3 נקודות');
    assert.equal(joinAnd(['א', 'ב', 'ג']), 'א, ב וג');
    setLang('en', EN);
    assert.equal(t('{n} נקודות', { n: 3 }), '3 points');
    assert.equal(plural(1, 'נקודה אחת', '{n} נקודות'), 'one point');
    assert.equal(joinAnd(['a', 'b', 'c']), 'a, b and c');
    assert.equal(tr('הסר'), 'Remove');
    assert.equal(tr('שם שהמשתמש נתן'), 'שם שהמשתמש נתן');
    assert.equal(t('not a key'), 'not a key');
  } finally {
    setLang('he');
  }
});
