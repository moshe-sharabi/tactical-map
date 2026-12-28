/**
 * A JPEG encoder that takes the image a few rows at a time (baseline, 4:2:0, standard tables), for map
 * images larger than a browser canvas can be. Nothing but the encoded bytes is kept in memory.
 */

/** JPEG stores each side in 16 bits. */
export const MAX_JPEG_SIDE = 65535;

// prettier-ignore
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];
// prettier-ignore
const LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
// prettier-ignore
const CHROMA = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];

// The standard Huffman tables (ITU T.81, annex K.3): how many codes of each length, then the symbols.
const hex = (s) => s.match(/../g).map((b) => parseInt(b, 16));
const DC_SYMBOLS = hex('000102030405060708090a0b');
const DC_LUMA = { counts: hex('00010501010101010100000000000000'), symbols: DC_SYMBOLS };
const DC_CHROMA = { counts: hex('00030101010101010101010000000000'), symbols: DC_SYMBOLS };
const AC_LUMA = {
  counts: hex('0002010303020403050504040000017d'),
  symbols: hex(
    '01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a' +
      '3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495' +
      '969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9ea' +
      'f1f2f3f4f5f6f7f8f9fa',
  ),
};
const AC_CHROMA = {
  counts: hex('00020102040403040705040400010277'),
  symbols: hex(
    '000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a26272829' +
      '2a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a929394' +
      '95969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9ea' +
      'f2f3f4f5f6f7f8f9fa',
  ),
};

/** Code and length of every symbol of a table. */
function huffman({ counts, symbols }) {
  const codes = new Uint16Array(256);
  const lengths = new Uint8Array(256);
  let code = 0;
  let k = 0;
  counts.forEach((n, i) => {
    for (let j = 0; j < n; j++, k++, code++) {
      codes[symbols[k]] = code;
      lengths[symbols[k]] = i + 1;
    }
    code <<= 1;
  });
  return { codes, lengths };
}

/** Quantization steps for a quality of 1 to 100, by the usual (libjpeg) scale. */
function quantTable(base, quality) {
  const scale = quality < 50 ? 5000 / quality : 200 - quality * 2;
  return base.map((v) => Math.min(255, Math.max(1, Math.floor((v * scale + 50) / 100))));
}

const AAN = [1, 1.387039845, 1.306562965, 1.175875602, 1, 0.785694958, 0.5411961, 0.275899379];
/** Multipliers that quantize the fast DCT's output, which comes scaled by AAN. */
const divisors = (table) => Float32Array.from(table, (q, i) => 1 / (q * AAN[i >> 3] * AAN[i & 7] * 8));

/** One pass of the fast DCT (Arai, Agui, Nakajima) over eight values. */
function dct8(d, o, s) {
  const s0 = d[o] + d[o + 7 * s];
  const s7 = d[o] - d[o + 7 * s];
  const s1 = d[o + s] + d[o + 6 * s];
  const s6 = d[o + s] - d[o + 6 * s];
  const s2 = d[o + 2 * s] + d[o + 5 * s];
  const s5 = d[o + 2 * s] - d[o + 5 * s];
  const s3 = d[o + 3 * s] + d[o + 4 * s];
  const s4 = d[o + 3 * s] - d[o + 4 * s];
  const a = s0 + s3;
  const b = s0 - s3;
  const c = s1 + s2;
  const z1 = (s1 - s2 + b) * 0.707106781;
  d[o] = a + c;
  d[o + 4 * s] = a - c;
  d[o + 2 * s] = b + z1;
  d[o + 6 * s] = b - z1;
  const e = s4 + s5;
  const f = s5 + s6;
  const g = s6 + s7;
  const z5 = (e - g) * 0.382683433;
  const z2 = 0.5411961 * e + z5;
  const z4 = 1.306562965 * g + z5;
  const z3 = f * 0.707106781;
  const z11 = s7 + z3;
  const z13 = s7 - z3;
  d[o + 5 * s] = z13 + z2;
  d[o + 3 * s] = z13 - z2;
  d[o + s] = z11 + z4;
  d[o + 7 * s] = z11 - z4;
}

/**
 * @param {number} width
 * @param {number} height
 * @param {number} [quality]  1 to 100
 */
export function createJpegEncoder(width, height, quality = 90) {
  if (width > MAX_JPEG_SIDE || height > MAX_JPEG_SIDE) throw new RangeError('JPEG side');
  const quant = [quantTable(LUMA, quality), quantTable(CHROMA, quality)];
  const divide = quant.map(divisors);
  const dc = [huffman(DC_LUMA), huffman(DC_CHROMA)];
  const ac = [huffman(AC_LUMA), huffman(AC_CHROMA)];

  let out = new Uint8Array(1 << 16);
  let used = 0;
  let bits = 0;
  let bitCount = 0;
  let done = 0;
  const last = [0, 0, 0]; // the previous DC value of Y, Cb and Cr

  const room = (n) => {
    if (used + n <= out.length) return;
    const bigger = new Uint8Array(Math.max(out.length * 2, used + n));
    bigger.set(out);
    out = bigger;
  };
  const put = (...bytes) => {
    room(bytes.length);
    for (const b of bytes) out[used++] = b;
  };
  const segment = (marker, bytes) => put(0xff, marker, (bytes.length + 2) >> 8, (bytes.length + 2) & 255, ...bytes);

  function write(value, count) {
    bits = (bits << count) | value;
    bitCount += count;
    while (bitCount >= 8) {
      const byte = (bits >>> (bitCount - 8)) & 255;
      out[used++] = byte;
      if (byte === 255) out[used++] = 0;
      bitCount -= 8;
    }
    bits &= (1 << bitCount) - 1;
  }

  put(0xff, 0xd8);
  segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  quant.forEach((table, i) => segment(0xdb, [i, ...ZIGZAG.map((z) => table[z])]));
  segment(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  for (const [id, table] of [
    [0x00, DC_LUMA],
    [0x10, AC_LUMA],
    [0x01, DC_CHROMA],
    [0x11, AC_CHROMA],
  ])
    segment(0xc4, [id, ...table.counts, ...table.symbols]);
  segment(0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]);

  const coef = new Int32Array(64);
  function block(d, component) {
    const t = component ? 1 : 0;
    for (let i = 0; i < 64; i += 8) dct8(d, i, 1);
    for (let i = 0; i < 8; i++) dct8(d, i, 8);
    const q = divide[t];
    let end = 0;
    for (let i = 0; i < 64; i++) {
      const v = Math.round(d[ZIGZAG[i]] * q[ZIGZAG[i]]);
      coef[i] = v;
      if (v) end = i;
    }
    const size = (v) => 32 - Math.clz32(v < 0 ? -v : v);
    const extra = (v, n) => (v < 0 ? v + (1 << n) - 1 : v);
    const diff = coef[0] - last[component];
    last[component] = coef[0];
    let n = size(diff);
    write(dc[t].codes[n], dc[t].lengths[n]);
    if (n) write(extra(diff, n), n);
    const { codes, lengths } = ac[t];
    let zeros = 0;
    for (let i = 1; i <= end; i++) {
      const v = coef[i];
      if (!v) {
        zeros++;
        continue;
      }
      for (; zeros > 15; zeros -= 16) write(codes[0xf0], lengths[0xf0]);
      n = size(v);
      const symbol = (zeros << 4) | n;
      write(codes[symbol], lengths[symbol]);
      write(extra(v, n), n);
      zeros = 0;
    }
    if (end < 63) write(codes[0], lengths[0]);
  }

  const luma = [0, 1, 2, 3].map(() => new Float32Array(64));
  const cb = new Float32Array(64);
  const cr = new Float32Array(64);

  /** Bytes encoded since the last call. */
  function take() {
    const bytes = out.slice(0, used);
    used = 0;
    return bytes;
  }

  return {
    /**
     * Encodes the next rows: a multiple of 16, but for the last ones of the image.
     * @param {Uint8ClampedArray | Uint8Array} rgba  the rows, `width` pixels each
     * @param {number} rows
     * @returns {Uint8Array} the bytes they came to
     */
    add(rgba, rows) {
      if (rows % 16 && done + rows !== height) throw new RangeError('JPEG rows');
      for (let my = 0; my < rows; my += 16) {
        for (let mx = 0; mx < width; mx += 16) {
          cb.fill(0);
          cr.fill(0);
          for (let y = 0; y < 16; y++) {
            // Past the edge the last row and column repeat.
            const row = Math.min(my + y, rows - 1) * width;
            for (let x = 0; x < 16; x++) {
              const p = (row + Math.min(mx + x, width - 1)) * 4;
              const r = rgba[p];
              const g = rgba[p + 1];
              const b = rgba[p + 2];
              luma[(y >> 3) * 2 + (x >> 3)][(y & 7) * 8 + (x & 7)] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
              const c = (y >> 1) * 8 + (x >> 1);
              cb[c] += (-0.168736 * r - 0.331264 * g + 0.5 * b) / 4;
              cr[c] += (0.5 * r - 0.418688 * g - 0.081312 * b) / 4;
            }
          }
          room(4096); // more than six blocks can come to
          for (const l of luma) block(l, 0);
          block(cb, 1);
          block(cr, 2);
        }
      }
      done += rows;
      return take();
    },
    /** The closing bytes. */
    finish() {
      if (done !== height) throw new RangeError('JPEG height');
      room(8);
      if (bitCount) write((1 << (8 - bitCount)) - 1, 8 - bitCount);
      put(0xff, 0xd9);
      return take();
    },
  };
}
