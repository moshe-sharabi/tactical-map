import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml } from '../../js/lib/escape.js';

test('escapeHtml escapes all HTML-significant characters', () => {
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

test('escapeHtml leaves Hebrew and plain text untouched', () => {
  assert.equal(escapeHtml('עין רשאש - 724021/547439'), 'עין רשאש - 724021/547439');
});

test('escapeHtml stringifies non-strings', () => {
  assert.equal(escapeHtml(42), '42');
});
