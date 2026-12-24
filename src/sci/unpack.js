// SCI0 compression: 0 stored, 1 LZW (LSB first, 9-12 bits), 2 Huffman (MSB first).

function lzw(src, size) {
  const out = new Uint8Array(size), start = new Uint16Array(4096), length = new Uint16Array(4096);
  let at = 0, bit = 0, width = 9, limit = 0x1ff, next = 0x102;
  while (at < size) {
    if (bit + width > src.length * 8) throw new Error('LZW data ends early');
    const byte = bit >> 3;
    const code = (src[byte] | src[byte + 1] << 8 | src[byte + 2] << 16) >> (bit & 7) & (1 << width) - 1;
    bit += width;
    if (code === 0x101) break;
    if (code === 0x100) { width = 9; limit = 0x1ff; next = 0x102; continue; }
    const from = at;
    if (code < 0x100) out[at++] = code;
    else {
      if (code >= next) throw new Error('bad LZW code');
      // Each entry is an earlier output string plus the byte that followed it.
      for (let i = 0; i <= length[code] && at < size; i++) out[at++] = out[start[code] + i];
    }
    if (next > limit && width < 12) { width++; limit = limit * 2 + 1; }
    if (next <= limit) { start[next] = from; length[next++] = at - from; }
  }
  if (at !== size) throw new Error('LZW size mismatch');
  return out;
}

function huffman(src, size) {
  const nodes = src[0], end = src[1] | 0x100;
  const out = new Uint8Array(size);
  let at = 0, bit = (2 + nodes * 2) * 8;
  const read = () => {
    if (bit >= src.length * 8) throw new Error('Huffman data ends early');
    return src[bit >> 3] >> 7 - (bit++ & 7) & 1;
  };
  for (;;) {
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
      node += step;
    }
    if (value === end) break;
    if (at === size) break;
    out[at++] = value;
  }
  if (at !== size) throw new Error('Huffman size mismatch');
  return out;
}

export function unpack(src, size, method) {
  if (method === 0) return src.slice(0, size);
  if (method === 1) return lzw(src, size);
  if (method === 2) return huffman(src, size);
  throw new Error(`compression method ${method} is newer than SCI0`);
}
