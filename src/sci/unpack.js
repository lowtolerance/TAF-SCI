import { explode } from './dcl.js';
import { reorderPic, reorderView } from './reorder.js';

// SCI0 codes are little-endian. SCI1 switches to MSB first and grows
// the code width one dictionary entry earlier. Both use 9 to 12 bits.
function lzw(src, size, msb, split = false) {
  const out = new Uint8Array(size), start = new Uint16Array(4096), length = new Uint16Array(4096);
  let at = 0, bit = 0, width = 9, next = 0x102;
  while (at < size) {
    if (bit + width > src.length * 8) throw new Error('LZW data ends early');
    const i = bit >> 3, offset = bit & 7;
    const bits = msb
      ? (src[i] << 16 | src[i + 1] << 8 | src[i + 2]) >>> (24 - offset - width)
      : (src[i] | src[i + 1] << 8 | src[i + 2] << 16) >>> offset;
    const code = bits & (1 << width) - 1;
    bit += width;
    if (code === 0x101) break;
    if (code === 0x100) { width = 9; next = 0x102; continue; }
    const from = at;
    if (code < 0x100) out[at++] = code;
    else {
      if (code >= next || at + length[code] >= size) throw new Error('bad LZW code');
      // Each entry is an earlier output string plus the byte that followed it.
      for (let j = 0; j <= length[code]; j++) out[at++] = out[start[code] + j];
    }
    if (width < 12 && next >= (1 << width) - (msb ? 1 : 0)) width++;
    if (next < 4096) { start[next] = from; length[next++] = at - from; }
  }
  if (at !== size && !split) throw new Error('LZW size mismatch');
  return out.subarray(0, at);
}

function huffman(src, size) {
  const nodes = src[0], end = src[1] | 0x100;
  const out = new Uint8Array(size);
  let at = 0, bit = (2 + nodes * 2) * 8;
  if (!nodes || bit > src.length * 8) throw new Error('Invalid Huffman tree');
  const read = () => {
    if (bit >= src.length * 8) throw new Error('Huffman data ends early');
    return src[bit >> 3] >> 7 - (bit++ & 7) & 1;
  };
  while (at < size) {
    let node = 0, value;
    for (;;) {
      const links = src[3 + node * 2];
      if (!links) { value = src[2 + node * 2]; break; }
      const right = read(), step = right ? links & 15 : links >> 4;
      if (right && !step) { // an escape: the next eight bits are the byte itself
        value = 0x100;
        for (let i = 7; i >= 0; i--) value |= read() << i;
        break;
      }
      if (!step || node + step >= nodes) throw new Error('Invalid Huffman link');
      node += step;
    }
    if (value === end) break;
    out[at++] = value;
  }
  if (at !== size) throw new Error('Huffman size mismatch');
  return out;
}

export function unpack(src, size, method, dialect = 'sci0') {
  if (!Number.isInteger(size) || size < 0 || size > 65535) throw new Error('Invalid resource size');
  if (method === 0) {
    if (src.length < size) throw new Error('Stored resource ends early');
    return src.slice(0, size);
  }
  if (dialect === 'sci0' || dialect === 'sci01') {
    if (method === 1) return lzw(src, size, false);
    if (method === 2) return huffman(src, size);
    throw new Error(`compression method ${method} is newer than SCI0`);
  }
  if (method === 1) return huffman(src, size);
  if (method === 2) return lzw(src, size, true);
  if (method === 3) return reorderView(lzw(src, size, true, true), size);
  if (method === 4) return reorderPic(lzw(src, size, true, true), size);
  if (method >= 18 && method <= 20) return explode(src, size);
  throw new Error(`Unsupported ${dialect} compression method ${method}`);
}
