// Minimal offline QR encoder, byte mode.
// Keeps Version 10-M (`qrMatrix`) for 85-byte invitation URLs and adds multi-version L-mode
// (`qrMatrixAuto`) up to Version 40 (2,953 bytes) for encrypted offline consultation QRs.
// Zero external imports so the same file ships as a standalone browser module.
const ECL_M_BITS = 0;
const ECL_L_BITS = 1;
// ISO/IEC 18004 Level H (binary `10`): 30% error recovery, used for offline care QRs.
const ECL_H_BITS = 2;

const SPEC_V10_M = {
  version: 10,
  size: 57,
  eclBits: ECL_M_BITS,
  ecPerBlock: 26,
  blockLengths: [43, 43, 43, 43, 44],
  alignment: [6, 28, 50],
};

// Level-H specs keep the same block schema as `renderQrSpec`; the byte capacity is
// `Math.floor((dataCodewords * 8 - 20) / 8)` because byte mode needs a 4-bit mode
// indicator plus a 16-bit length for versions 10 and up.
const SPEC_V10_H = {
  version: 10,
  size: 57,
  eclBits: ECL_H_BITS,
  ecPerBlock: 28,
  blockLengths: [15, 15, 15, 15, 15, 15, 16, 16],
  maxBytes: 119,
  alignment: [6, 28, 50],
};

const SPEC_V12_H = {
  version: 12,
  size: 65,
  eclBits: ECL_H_BITS,
  ecPerBlock: 28,
  blockLengths: [14, 14, 14, 14, 14, 14, 14, 15, 15, 15, 15],
  maxBytes: 155,
  alignment: [6, 32, 58],
};

function makeSpec(version, ecPerBlock, groups, alignment) {
  const blockLengths = [];
  for (const [count, length] of groups) {
    for (let i = 0; i < count; i += 1) blockLengths.push(length);
  }
  const dataCodewords = blockLengths.reduce((sum, n) => sum + n, 0);
  // 4-bit mode indicator + 16-bit byte length + 4-bit terminator reserve -> 3 header bytes.
  return {
    version,
    size: version * 4 + 17,
    eclBits: ECL_L_BITS,
    ecPerBlock,
    blockLengths,
    dataCodewords,
    maxBytes: Math.floor((dataCodewords * 8 - 20) / 8),
    alignment,
  };
}

const AUTO_L_SPECS = [
  makeSpec(10, 18, [[2, 68], [2, 69]], [6, 28, 50]),
  makeSpec(11, 20, [[4, 81]], [6, 30, 54]),
  makeSpec(12, 24, [[2, 92], [2, 93]], [6, 32, 58]),
  makeSpec(13, 26, [[4, 107]], [6, 34, 62]),
  makeSpec(14, 30, [[3, 115], [1, 116]], [6, 26, 46, 66]),
  makeSpec(15, 22, [[5, 87], [1, 88]], [6, 26, 48, 70]),
  makeSpec(16, 24, [[5, 98], [1, 99]], [6, 26, 50, 74]),
  makeSpec(17, 28, [[1, 107], [5, 108]], [6, 30, 54, 78]),
  makeSpec(18, 30, [[5, 120], [1, 121]], [6, 30, 56, 82]),
  makeSpec(19, 28, [[3, 113], [4, 114]], [6, 30, 58, 86]),
  makeSpec(20, 28, [[3, 107], [5, 108]], [6, 34, 62, 90]),
  makeSpec(21, 28, [[4, 116], [4, 117]], [6, 28, 50, 72, 94]),
  makeSpec(22, 28, [[2, 111], [7, 112]], [6, 26, 50, 74, 98]),
  makeSpec(23, 30, [[4, 121], [5, 122]], [6, 30, 54, 74, 102]),
  makeSpec(24, 30, [[6, 117], [4, 118]], [6, 28, 54, 80, 106]),
  makeSpec(25, 26, [[8, 106], [4, 107]], [6, 32, 58, 84, 110]),
  makeSpec(26, 28, [[10, 114], [2, 115]], [6, 30, 58, 86, 114]),
  makeSpec(27, 30, [[8, 122], [4, 123]], [6, 34, 62, 90, 118]),
  makeSpec(28, 30, [[3, 117], [10, 118]], [6, 26, 50, 74, 98, 122]),
  makeSpec(29, 30, [[7, 116], [7, 117]], [6, 30, 54, 78, 102, 126]),
  makeSpec(30, 30, [[5, 115], [10, 116]], [6, 26, 52, 78, 104, 130]),
  makeSpec(31, 30, [[13, 115], [3, 116]], [6, 30, 56, 82, 108, 134]),
  makeSpec(32, 30, [[17, 115]], [6, 34, 60, 86, 112, 138]),
  makeSpec(33, 30, [[17, 115], [1, 116]], [6, 30, 58, 86, 114, 142]),
  makeSpec(34, 30, [[13, 115], [6, 116]], [6, 34, 62, 90, 118, 146]),
  makeSpec(35, 30, [[12, 121], [7, 122]], [6, 30, 54, 78, 102, 126, 150]),
  makeSpec(36, 30, [[6, 121], [14, 122]], [6, 24, 50, 76, 102, 128, 154]),
  makeSpec(37, 30, [[17, 122], [4, 123]], [6, 28, 54, 80, 106, 132, 158]),
  makeSpec(38, 30, [[4, 122], [18, 123]], [6, 32, 58, 84, 110, 136, 162]),
  makeSpec(39, 30, [[20, 117], [4, 118]], [6, 26, 54, 82, 110, 138, 166]),
  makeSpec(40, 30, [[19, 118], [6, 119]], [6, 30, 58, 86, 114, 142, 170]),
];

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

function formatBits(eclBits, mask) {
  const data = (eclBits << 3) | mask;
  let d = data << 10;
  while (bchDigit(d) - bchDigit(G15) >= 0) d ^= G15 << (bchDigit(d) - bchDigit(G15));
  return ((data << 10) | d) ^ G15_MASK;
}

function versionBits(version) {
  let d = version << 12;
  while (bchDigit(d) - bchDigit(G18) >= 0) d ^= G18 << (bchDigit(d) - bchDigit(G18));
  return (version << 12) | d;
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

function encodeCodewords(bytes, spec) {
  const dataCodewords = spec.blockLengths.reduce((sum, n) => sum + n, 0);
  const maxBytes = Math.floor((dataCodewords * 8 - 20) / 8);
  if (bytes.length > maxBytes) throw new Error('QR content too long');
  const bits = [];
  pushBits(bits, 0b0100, 4);
  pushBits(bits, bytes.length, 16);
  for (const byte of bytes) pushBits(bits, byte, 8);
  const capacity = dataCodewords * 8;
  pushBits(bits, 0, Math.min(4, capacity - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j++) value = (value << 1) | bits[i + j];
    data.push(value);
  }
  for (let pad = 0xec; data.length < dataCodewords; pad = pad === 0xec ? 0x11 : 0xec) data.push(pad);

  const gen = generator(spec.ecPerBlock);
  const blocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (const length of spec.blockLengths) {
    const block = Uint8Array.from(data.slice(offset, offset + length));
    offset += length;
    blocks.push(block);
    ecBlocks.push(ecBytes(block, gen));
  }
  const codewords = [];
  const longest = Math.max(...spec.blockLengths);
  for (let i = 0; i < longest; i++) for (const block of blocks) if (i < block.length) codewords.push(block[i]);
  for (let i = 0; i < spec.ecPerBlock; i++) for (const block of ecBlocks) codewords.push(block[i]);
  return Uint8Array.from(codewords);
}

function createMatrix(spec) {
  const size = spec.size;
  const modules = new Uint8Array(size * size);
  const reserved = new Uint8Array(size * size);
  const set = (row, col, dark, reserve = true) => {
    modules[row * size + col] = dark ? 1 : 0;
    if (reserve) reserved[row * size + col] = 1;
  };

  for (const [row, col] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = row + r;
        const cc = col + c;
        if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
        const dark = (r >= 0 && r <= 6 && (c === 0 || c === 6))
          || (c >= 0 && c <= 6 && (r === 0 || r === 6))
          || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
        set(rr, cc, dark);
      }
    }
  }
  for (let i = 8; i < size - 8; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  for (const row of spec.alignment) {
    for (const col of spec.alignment) {
      if ((row === 6 && col === 6) || (row === 6 && col === size - 7) || (row === size - 7 && col === 6)) continue;
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          set(row + r, col + c, r === -2 || r === 2 || c === -2 || c === 2 || (r === 0 && c === 0));
        }
      }
    }
  }
  const vbits = versionBits(spec.version);
  for (let i = 0; i < 18; i++) {
    const dark = ((vbits >> i) & 1) === 1;
    set(Math.floor(i / 3), (i % 3) + size - 11, dark);
    set((i % 3) + size - 11, Math.floor(i / 3), dark);
  }
  // Reserve the format positions before data placement; values are written per mask.
  for (let i = 0; i < 15; i++) {
    if (i < 6) reserved[i * size + 8] = 1;
    else if (i < 8) reserved[(i + 1) * size + 8] = 1;
    else reserved[(size - 15 + i) * size + 8] = 1;

    if (i < 8) reserved[8 * size + (size - 1 - i)] = 1;
    else if (i < 9) reserved[8 * size + (15 - i)] = 1;
    else reserved[8 * size + (15 - i - 1)] = 1;
  }
  reserved[(size - 8) * size + 8] = 1;
  return { modules, reserved };
}

function setupFormat(modules, spec, mask) {
  const size = spec.size;
  const bits = formatBits(spec.eclBits, mask);
  for (let i = 0; i < 15; i++) {
    const dark = ((bits >> i) & 1) === 1;
    if (i < 6) modules[i * size + 8] = dark ? 1 : 0;
    else if (i < 8) modules[(i + 1) * size + 8] = dark ? 1 : 0;
    else modules[(size - 15 + i) * size + 8] = dark ? 1 : 0;

    if (i < 8) modules[8 * size + (size - 1 - i)] = dark ? 1 : 0;
    else if (i < 9) modules[8 * size + (15 - i)] = dark ? 1 : 0;
    else modules[8 * size + (15 - i - 1)] = dark ? 1 : 0;
  }
  modules[(size - 8) * size + 8] = 1;
}

function placeData(modules, reserved, size, codewords) {
  let row = size - 1;
  let dir = -1;
  let bitIndex = 0;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (;;) {
      for (let c = 0; c < 2; c++) {
        const cc = col - c;
        if (reserved[row * size + cc]) continue;
        const byte = bitIndex >> 3;
        const dark = byte < codewords.length && ((codewords[byte] >>> (7 - (bitIndex & 7))) & 1) === 1;
        modules[row * size + cc] = dark ? 1 : 0;
        bitIndex++;
      }
      row += dir;
      if (row < 0 || row >= size) { row -= dir; dir = -dir; break; }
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

function applyMask(modules, reserved, size, mask) {
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!reserved[row * size + col] && maskAt(mask, row, col)) modules[row * size + col] ^= 1;
    }
  }
}

function penalty(modules, size) {
  let score = 0;
  const at = (row, col) => modules[row * size + col];
  for (let row = 0; row < size; row++) {
    let sameRow = 0;
    let sameCol = 0;
    let lastRow = null;
    let lastCol = null;
    for (let col = 0; col < size; col++) {
      if (at(row, col) === lastRow) sameRow++;
      else { if (sameRow >= 5) score += 3 + (sameRow - 5); lastRow = at(row, col); sameRow = 1; }
      if (at(col, row) === lastCol) sameCol++;
      else { if (sameCol >= 5) score += 3 + (sameCol - 5); lastCol = at(col, row); sameCol = 1; }
    }
    if (sameRow >= 5) score += 3 + (sameRow - 5);
    if (sameCol >= 5) score += 3 + (sameCol - 5);
  }
  for (let row = 0; row < size - 1; row++) {
    for (let col = 0; col < size - 1; col++) {
      const sum = at(row, col) + at(row, col + 1) + at(row + 1, col) + at(row + 1, col + 1);
      if (sum === 4 || sum === 0) score += 3;
    }
  }
  for (let row = 0; row < size; row++) {
    let bitsRow = 0;
    let bitsCol = 0;
    for (let col = 0; col < size; col++) {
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

function renderQrSpec(bytes, spec) {
  const codewords = encodeCodewords(bytes, spec);
  const { modules, reserved } = createMatrix(spec);
  placeData(modules, reserved, spec.size, codewords);
  let best = null;
  let bestScore = Infinity;
  let bestMask = 0;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = Uint8Array.from(modules);
    setupFormat(candidate, spec, mask);
    applyMask(candidate, reserved, spec.size, mask);
    const score = penalty(candidate, spec.size);
    if (score < bestScore) { best = candidate; bestScore = score; bestMask = mask; }
  }
  const rows = [];
  for (let row = 0; row < spec.size; row++) {
    rows.push(Array.from(best.slice(row * spec.size, row * spec.size + spec.size)).join(''));
  }
  const ecl = spec.eclBits === ECL_H_BITS ? 'H' : spec.eclBits === ECL_M_BITS ? 'M' : 'L';
  return { version: spec.version, size: spec.size, mask: bestMask, ecl, rows };
}

export function qrMatrix(text) {
  if (typeof text !== 'string' || !text) throw new Error('QR text required');
  return renderQrSpec(new TextEncoder().encode(text), SPEC_V10_M);
}

export function qrMatrixH(text) {
  if (typeof text !== 'string' || !text) throw new Error('QR text required');
  const bytes = new TextEncoder().encode(text);
  const spec = bytes.length <= SPEC_V10_H.maxBytes
    ? SPEC_V10_H
    : bytes.length <= SPEC_V12_H.maxBytes
      ? SPEC_V12_H
      : null;
  if (!spec) return qrMatrixAuto(text);
  return renderQrSpec(bytes, spec);
}

export function qrMatrixAuto(text) {
  if (typeof text !== 'string' || !text) throw new Error('QR text required');
  const bytes = new TextEncoder().encode(text);
  const spec = AUTO_L_SPECS.find((entry) => bytes.length <= entry.maxBytes);
  if (!spec) throw new Error('QR content too long');
  return renderQrSpec(bytes, spec);
}
