import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createJpegEncoder } from '../../js/core/jpeg.js';

const image = (w, h) => {
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < px.length; i++) px[i] = (i * 7919) % 256;
  return px;
};
const concat = (parts) => Buffer.concat(parts.map((p) => Buffer.from(p)));

test('JPEG: size in the header, start and end marks, no stray marks in the data', () => {
  const [w, h] = [50, 35];
  const enc = createJpegEncoder(w, h, 90);
  const px = image(w, h);
  const out = concat([enc.add(px.subarray(0, 32 * w * 4), 32), enc.add(px.subarray(32 * w * 4), 3), enc.finish()]);
  assert.equal(out.readUInt16BE(0), 0xffd8);
  assert.equal(out.readUInt16BE(out.length - 2), 0xffd9);
  const sof = out.indexOf(Buffer.from([0xff, 0xc0]));
  assert.equal(out.readUInt16BE(sof + 5), h);
  assert.equal(out.readUInt16BE(sof + 7), w);
  const data = out.subarray(out.indexOf(Buffer.from([0xff, 0xda])) + 14, -2);
  data.forEach((b, i) => b === 0xff && assert.equal(data[i + 1], 0));
});

test('JPEG: the same bytes however the rows are handed over', () => {
  const [w, h] = [40, 64];
  const px = image(w, h);
  const whole = createJpegEncoder(w, h);
  const strips = createJpegEncoder(w, h);
  const a = concat([whole.add(px, h), whole.finish()]);
  const parts = [];
  for (let y = 0; y < h; y += 16) parts.push(strips.add(px.subarray(y * w * 4, (y + 16) * w * 4), 16));
  assert.deepEqual(concat([...parts, strips.finish()]), a);
});

test('JPEG: refuses sides and rows it cannot write', () => {
  assert.throws(() => createJpegEncoder(70000, 10), RangeError);
  const enc = createJpegEncoder(16, 64);
  assert.throws(() => enc.add(new Uint8Array(16 * 10 * 4), 10), RangeError);
  assert.throws(() => enc.finish(), RangeError);
});
