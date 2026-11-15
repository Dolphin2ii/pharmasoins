// Minimal offline QR encoder, byte mode, QR version 10 / error correction M (216 data codewords).
// A fixed version keeps the module table small and is enough for the invitation URL (~85 bytes).
// No external QR service or image library is used. The module matrix is rendered by our own page.
const VERSION = 10;
const SIZE = VERSION * 4 + 17;
const DATA_CODEWORDS = 216;
const EC_PER_BLOCK = 26;
const BLOCK_LENGTHS = [43, 43, 43, 43, 44];
const ECL_M_BITS = 0;
const ALIGNMENT = [6, 28, 50];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const gmul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

const bchDigit = (value) => {
  let digits = 0;
  for (let v = value; v > 0; v >>>= 1) digits++;
  return digits;
};
const G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | 1;
const G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);
const G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | 1;

function formatBits(mask) {
  const data = (ECL_M_BITS << 3) | mask;
  let d = data << 10;
  while (bchDigit(d) - bchDigit(G15) >= 0) d ^= G15 << (bchDigit(d) - bchDigit(G15));
  return ((data << 10) | d) ^ G15_MASK;
}

function versionBits() {
  let d = VERSION << 12;
  while (bchDigit(d) - bchDigit(G18) >= 0) d ^= G18 << (bchDigit(d) - bchDigit(G18));
  return (VERSION << 12) | d;
}

function generator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gmul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly.slice(1);
}

function ecBytes(data, gen) {
  const remainder = new Uint8Array(gen.length);
  for (const byte of data) {
    const factor = byte ^ remainder[0];
    remainder.copyWithin(0, 1);
    remainder[remainder.length - 1] = 0;
    if (factor) for (let i = 0; i < gen.length; i++) remainder[i] ^= gmul(gen[i], factor);
  }
  return remainder;
}

function pushBits(bits, value, length) {
  for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
}

function encodeCodewords(text) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 213) throw new Error('QR content too long');
  const bits = [];
  pushBits(bits, 0b0100, 4);
  pushBits(bits, bytes.length, 16);
  for (const byte of bytes) pushBits(bits, byte, 8);
  const capacity = DATA_CODEWORDS * 8;
  pushBits(bits, 0, Math.min(4, capacity - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j++) value = (value << 1) | bits[i + j];
    data.push(value);
  }
  for (let pad = 0xec; data.length < DATA_CODEWORDS; pad = pad === 0xec ? 0x11 : 0xec) data.push(pad);

  const gen = generator(EC_PER_BLOCK);
  const blocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (const length of BLOCK_LENGTHS) {
    const block = Uint8Array.from(data.slice(offset, offset + length));
    offset += length;
    blocks.push(block);
    ecBlocks.push(ecBytes(block, gen));
  }
  const codewords = [];
  const longest = Math.max(...BLOCK_LENGTHS);
  for (let i = 0; i < longest; i++) for (const block of blocks) if (i < block.length) codewords.push(block[i]);
  for (let i = 0; i < EC_PER_BLOCK; i++) for (const block of ecBlocks) codewords.push(block[i]);
  return Uint8Array.from(codewords);
}

function createMatrix() {
  const modules = new Uint8Array(SIZE * SIZE);
  const reserved = new Uint8Array(SIZE * SIZE);
  const set = (row, col, dark, reserve = true) => {
    modules[row * SIZE + col] = dark ? 1 : 0;
    if (reserve) reserved[row * SIZE + col] = 1;
  };

  for (const [row, col] of [[0, 0], [0, SIZE - 7], [SIZE - 7, 0]]) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = row + r;
        const cc = col + c;
        if (rr < 0 || cc < 0 || rr >= SIZE || cc >= SIZE) continue;
        const dark = (r >= 0 && r <= 6 && (c === 0 || c === 6))
          || (c >= 0 && c <= 6 && (r === 0 || r === 6))
          || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
        set(rr, cc, dark);
      }
    }
  }
  for (let i = 8; i < SIZE - 8; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  for (const row of ALIGNMENT) {
    for (const col of ALIGNMENT) {
      if ((row === 6 && col === 6) || (row === 6 && col === SIZE - 7) || (row === SIZE - 7 && col === 6)) continue;
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          set(row + r, col + c, r === -2 || r === 2 || c === -2 || c === 2 || (r === 0 && c === 0));
        }
      }
    }
  }
  const vbits = versionBits();
  for (let i = 0; i < 18; i++) {
    const dark = ((vbits >> i) & 1) === 1;
    set(Math.floor(i / 3), (i % 3) + SIZE - 11, dark);
    set((i % 3) + SIZE - 11, Math.floor(i / 3), dark);
  }
  // Reserve the format positions before data placement; values are written per mask.
  for (let i = 0; i < 15; i++) {
    if (i < 6) reserved[i * SIZE + 8] = 1;
    else if (i < 8) reserved[(i + 1) * SIZE + 8] = 1;
    else reserved[(SIZE - 15 + i) * SIZE + 8] = 1;

    if (i < 8) reserved[8 * SIZE + (SIZE - 1 - i)] = 1;
    else if (i < 9) reserved[8 * SIZE + (15 - i)] = 1;
    else reserved[8 * SIZE + (15 - i - 1)] = 1;
  }
  reserved[(SIZE - 8) * SIZE + 8] = 1;
  return { modules, reserved };
}

function setupFormat(modules, mask) {
  const bits = formatBits(mask);
  for (let i = 0; i < 15; i++) {
    const dark = ((bits >> i) & 1) === 1;
    if (i < 6) modules[i * SIZE + 8] = dark ? 1 : 0;
    else if (i < 8) modules[(i + 1) * SIZE + 8] = dark ? 1 : 0;
    else modules[(SIZE - 15 + i) * SIZE + 8] = dark ? 1 : 0;

    if (i < 8) modules[8 * SIZE + (SIZE - 1 - i)] = dark ? 1 : 0;
    else if (i < 9) modules[8 * SIZE + (15 - i)] = dark ? 1 : 0;
    else modules[8 * SIZE + (15 - i - 1)] = dark ? 1 : 0;
  }
  modules[(SIZE - 8) * SIZE + 8] = 1;
}

function placeData(modules, reserved, codewords) {
  let row = SIZE - 1;
  let dir = -1;
  let bitIndex = 0;
  for (let col = SIZE - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (;;) {
      for (let c = 0; c < 2; c++) {
        const cc = col - c;
        if (reserved[row * SIZE + cc]) continue;
        const byte = bitIndex >> 3;
        const dark = byte < codewords.length && ((codewords[byte] >>> (7 - (bitIndex & 7))) & 1) === 1;
        modules[row * SIZE + cc] = dark ? 1 : 0;
        bitIndex++;
      }
      row += dir;
      if (row < 0 || row >= SIZE) { row -= dir; dir = -dir; break; }
    }
  }
}

const maskAt = (mask, row, col) => {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return (((row * col) % 3) + ((row + col) % 2)) % 2 === 0;
  }
};

function applyMask(modules, reserved, mask) {
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      if (!reserved[row * SIZE + col] && maskAt(mask, row, col)) modules[row * SIZE + col] ^= 1;
    }
  }
}

function penalty(modules) {
  let score = 0;
  const at = (row, col) => modules[row * SIZE + col];
  for (let row = 0; row < SIZE; row++) {
    let sameRow = 0;
    let sameCol = 0;
    let lastRow = null;
    let lastCol = null;
    for (let col = 0; col < SIZE; col++) {
      if (at(row, col) === lastRow) sameRow++;
      else { if (sameRow >= 5) score += 3 + (sameRow - 5); lastRow = at(row, col); sameRow = 1; }
      if (at(col, row) === lastCol) sameCol++;
      else { if (sameCol >= 5) score += 3 + (sameCol - 5); lastCol = at(col, row); sameCol = 1; }
    }
    if (sameRow >= 5) score += 3 + (sameRow - 5);
    if (sameCol >= 5) score += 3 + (sameCol - 5);
  }
  for (let row = 0; row < SIZE - 1; row++) {
    for (let col = 0; col < SIZE - 1; col++) {
      const sum = at(row, col) + at(row, col + 1) + at(row + 1, col) + at(row + 1, col + 1);
      if (sum === 4 || sum === 0) score += 3;
    }
  }
  for (let row = 0; row < SIZE; row++) {
    let bitsRow = 0;
    let bitsCol = 0;
    for (let col = 0; col < SIZE; col++) {
      bitsRow = ((bitsRow << 1) & 0x7ff) | at(row, col);
      bitsCol = ((bitsCol << 1) & 0x7ff) | at(col, row);
      if (col >= 10 && (bitsRow === 0x5d0 || bitsRow === 0x05d)) score += 40;
      if (col >= 10 && (bitsCol === 0x5d0 || bitsCol === 0x05d)) score += 40;
    }
  }
  let dark = 0;
  for (const value of modules) dark += value;
  score += Math.abs(Math.ceil((dark * 100 / modules.length) / 5) - 10) * 10;
  return score;
}

export function qrMatrix(text) {
  if (typeof text !== 'string' || !text) throw new Error('QR text required');
  const codewords = encodeCodewords(text);
  const { modules, reserved } = createMatrix();
  placeData(modules, reserved, codewords);
  let best = null;
  let bestScore = Infinity;
  let bestMask = 0;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = Uint8Array.from(modules);
    setupFormat(candidate, mask);
    applyMask(candidate, reserved, mask);
    const score = penalty(candidate);
    if (score < bestScore) { best = candidate; bestScore = score; bestMask = mask; }
  }
  const rows = [];
  for (let row = 0; row < SIZE; row++) {
    rows.push(Array.from(best.slice(row * SIZE, row * SIZE + SIZE)).join(''));
  }
  return { version: VERSION, size: SIZE, mask: bestMask, rows };
}
