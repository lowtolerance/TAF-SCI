// PC SCI1 and SCI1.1 cel formats. Work only on resource payloads. File and
// volume headers have already been stripped by Resources.
export function checkSpan(bytes, at, size, kind = 'graphics') {
  if (!Number.isInteger(at) || !Number.isInteger(size) || at < 0 || size < 0 || at + size > bytes.length)
    throw new Error('Truncated SCI ' + kind);
}
const u16 = (b, i) => b[i] | b[i + 1] << 8;
const u32 = (b, i) => u16(b, i) + u16(b, i + 2) * 65536;
const signed = n => n << 16 >> 16;

// Sparse RGB triples. A missing entry leaves the host's palette untouched.
// Both layouts occur in SCI1 resources, including embedded PALs.
export function readPalette(b, at = 0, full = false) {
  checkSpan(b, at, 37, 'palette header');
  const old = full || !b[at] && (b[at + 1] === 1 || (!b[at + 1] && !u16(b, at + 29)));
  const start = old ? 0 : b[at + 25], count = old ? 256 : u16(b, at + 29);
  const format = old ? 0 : b[at + 32];
  if (format > 1 || start + count > 256) throw new Error('Invalid SCI palette range or encoding');
  let p = at + (old ? 260 : 37);
  checkSpan(b, p, count * (4 - format), 'palette colors');
  const entries = new Array(256);
  for (let i = start; i < start + count; i++) {
    if (format || b[p++]) entries[i] = [b[p], b[p + 1], b[p + 2]];
    p += 3;
  }
  return entries;
}

// Charge decoded size even when multiple loops share the same byte range.
export function celBudget() {
  let remaining = 4 * 1024 * 1024, count = 4096;
  return (w, h) => {
    if (!w || !h || w > 2048 || h > 2048 || w * h > 1048576 || (remaining -= w * h) < 0 || --count < 0)
      throw new Error('Invalid SCI cel dimensions or pixel budget exceeded');
  };
}

function pixels(b, size, clear, codes, literals, ega = false) {
  if (!codes) {
    if (!literals) throw new Error('Missing SCI cel data');
    checkSpan(b, literals, size, 'raw pixels');
    return new Uint8Array(b.subarray(literals, literals + size));
  }
  const px = new Uint8Array(size).fill(clear);
  const stop = literals > codes ? literals : b.length;
  let padding = 0;
  for (let pos = 0; pos < size;) {
    if (codes >= stop) throw new Error('Truncated SCI cel run');
    const op = b[codes++];
    const count = ega ? op >> 4 : op < 128 ? op : op & 63;
    // A zero run advances the input only. Limit padding so repeated
    // references cannot multiply a long no-op stream by the loop count.
    if (!count && ++padding > 256) throw new Error('Excessive SCI cel padding');
    if (pos + count > size) throw new Error('SCI cel run exceeds dimensions');
    if (ega) px.fill(op & 15, pos, pos + count);
    else if (op < 192) {
      // In SCI1 the color data follows the control byte. SCI1.1 keeps two
      // independent byte streams with absolute resource offsets.
      const from = literals || codes, n = op < 128 ? count : 1;
      checkSpan(b, from, n, 'cel literals');
      if (op < 128) px.set(b.subarray(from, from + n), pos);
      else px.fill(b[from], pos, pos + count);
      if (literals) literals += n;
      else codes += n;
    } // 11xxxxxx leaves the prefilled transparent index in place.
    pos += count;
  }
  return px;
}

function cel(b, at, charge, { extended, vga, raw, picture } = {}) {
  checkSpan(b, at, extended ? 32 : vga || picture ? 8 : 7, 'cel header');
  const w = u16(b, at), h = u16(b, at + 2);
  charge(w, h);
  let dx, dy, clear, codes, literals;
  if (extended) {
    dx = signed(u16(b, at + 4));
    dy = signed(u16(b, at + 6));
    if (dy < 0) dy += 255;
    clear = picture ? 255 : b[at + 8];
    codes = u32(b, at + 24);
    literals = u32(b, at + 28);
    if (!literals) { literals = codes; codes = 0; }
    if (codes && literals) {
      checkSpan(b, codes, 1, 'cel controls');
      checkSpan(b, literals, 0, 'cel literal offset');
    }
  } else {
    dx = b[at + 4] << 24 >> 24;
    dy = vga ? b[at + 5] : b[at + 5] << 24 >> 24;
    clear = b[at + 6];
    const start = at + (vga || picture ? 8 : 7);
    codes = raw ? 0 : start;
    literals = raw ? start : 0;
  }
  return { w, h, dx, dy, clear, px: pixels(b, w * h, clear, codes, literals, !vga) };
}

export function readLoops(b, { vga, extended }) {
  checkSpan(b, 0, extended ? 16 : 8, 'view header');
  const loops = [], charge = celBudget(), n = b[extended ? 2 : 0];
  if (!n) throw new Error('Empty SCI view');
  const header = extended ? 2 + u16(b, 0) : 8;
  const loopBytes = extended ? b[12] : 2, celBytes = extended ? b[13] : 2;
  if (extended && (header < 16 || loopBytes < 16 || celBytes < 32)) throw new Error('Invalid SCI1.1 view records');
  checkSpan(b, header, loopBytes * n, 'loop table');
  const palette = extended ? u32(b, 8) : u16(b, 6);
  if (vga && palette && (extended || palette !== 256)) loops.palette = readPalette(b, palette);
  for (let l = 0; l < n; l++) {
    let loop = header + l * loopBytes, count, table, flip;
    if (extended) {
      // A mirrored loop points at a loop number, not a byte offset.
      flip = b[loop] !== 255;
      for (let depth = 0; b[loop] !== 255; depth++) {
        if (depth >= n || b[loop] >= n) throw new Error('Invalid SCI1.1 mirrored loop');
        loop = header + b[loop] * loopBytes;
      }
      count = b[loop + 2];
      table = u32(b, loop + 12);
    } else {
      flip = l < 16 && !!(u16(b, 2) & 1 << l);
      loop = u16(b, loop);
      checkSpan(b, loop, 4, 'loop');
      count = u16(b, loop);
      table = loop + 4;
    }
    if (count) checkSpan(b, table, count * celBytes, 'cel table');
    const cels = [];
    for (let i = 0; i < count; i++) {
      const pos = table + i * celBytes;
      const sprite = cel(b, extended ? pos : u16(b, pos), charge, { extended, vga, raw: vga && !!(b[1] & 64) });
      if (extended && (b[3] & 1)) sprite.scalable = false;
      if (flip) {
        sprite.dx = -sprite.dx;
        for (let row = 0; row < sprite.px.length; row += sprite.w) sprite.px.subarray(row, row + sprite.w).reverse();
      }
      cels.push(sprite);
    }
    loops.push(cels);
  }
  return loops;
}

export function readPictureCel(b, at, charge, vga, extended = false) {
  return cel(b, at, charge, { vga, extended, picture: true });
}

export function pictureHeader(b, charge) {
  checkSpan(b, 0, 70, 'SCI1.1 picture header');
  if (b[3] !== 14) throw new Error('Invalid SCI1.1 priority table');
  const bands = Array.from({ length: 14 }, (_, i) => u16(b, 40 + 2 * i));
  const vector = u32(b, 16), colors = u32(b, 28), bitmap = u32(b, 32);
  if (colors && colors < 70) throw new Error('Invalid SCI1.1 palette offset');
  if (vector && (vector < 70 || vector > b.length)) throw new Error('Invalid SCI1.1 vector offset');
  if (b[4] && bitmap < 70) throw new Error('Invalid SCI1.1 picture cel offset');
  return { bands, vector: vector || b.length, priority: b[68] & 15,
    palette: colors ? readPalette(b, colors) : undefined,
    image: b[4] ? readPictureCel(b, bitmap, charge, true, true) : undefined };
}
