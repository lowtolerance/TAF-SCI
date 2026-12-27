// SCI1 LZW methods 3/4 group headers, VGA run codes and colour operands
// separately to improve compression. Rebuild the normal view/pic layout.
const u16 = (b, i) => b[i] | b[i + 1] << 8;
const put16 = (b, i, v) => { b[i] = v; b[i + 1] = v >> 8; };
const identity = Uint8Array.from({ length: 256 }, (_, i) => i);
const check = valid => { if (!valid) throw Error('Damaged SCI1 graphics stream'); };
const colors = run => run < 128 ? run : run < 192 ? 1 : 0;

// Each cel length counts the interleaved bytes, not the number of pixels.
// Place run codes first, then fill their gaps with the shared colour stream.
function interleave(src, out, cels, runs, pixels) {
  const firstRun = runs;
  for (const [start, end] of cels) {
    for (let p = start; p < end;) {
      check(runs < src.length);
      const run = out[p++] = src[runs++];
      p += colors(run);
      check(p <= end);
    }
  }
  // PIC stores colours before runs, VIEW stores runs before colours.
  const limit = pixels === undefined ? src.length : firstRun;
  pixels ??= runs;
  for (const [start, end] of cels) {
    for (let p = start; p < end;) {
      const n = colors(out[p++]);
      check(pixels + n <= limit);
      if (n) out.set(src.subarray(pixels, pixels + n), p);
      pixels += n;
      p += n;
    }
  }
}

export function reorderView(src, size) {
  const loops = src[2], unique = src[3], mirror = u16(src, 4), palette = u16(src, 8);
  const total = u16(src, 10), lengths = 2 + u16(src, 0), runs = lengths + total * 2;
  const headers = 12 + unique, end = headers + total * 7;
  check(src.length >= 12 && loops >= unique && end <= lengths && runs <= src.length && 8 + loops * 2 <= size);

  const out = new Uint8Array(size), cels = [];
  out.set([loops, 128]);
  out.set(src.subarray(4, 10), 2);
  let at = 8 + loops * 2, loop = 0;
  for (let i = 0; i < loops; i++) {
    const pointer = 8 + i * 2;
    if (i < 16 && mirror & (1 << i)) {
      check(i > 0);
      put16(out, pointer, u16(out, pointer - 2));
      continue;
    }
    check(loop < unique);
    const count = src[12 + loop++], table = at + 4;
    put16(out, pointer, at);
    out[at] = count;
    at = table + 2 * count;
    check(at <= size && cels.length + count <= total);
    for (let j = 0; j < count; j++) {
      const header = headers + 7 * cels.length;
      const next = at + 8 + u16(src, lengths + 2 * cels.length);
      check(next <= size);
      put16(out, table + j * 2, at);
      out.set(src.subarray(header, header + 7), at);
      cels.push([at + 8, next]);
      at = next;
    }
  }
  check(loop === unique && cels.length === total);
  interleave(src, out, cels, runs);
  if (palette) {
    check(end + 1024 <= lengths && at + 1287 <= size);
    out.set([80, 65, 76], at); // PAL
    out.set(identity, at + 3);
    // Sierra used the last four bytes of the last cel header as a stamp.
    out.set(src.subarray(end - 4, end + 1024), at + 259);
  }
  return out;
}

export function reorderPic(src, size) {
  const length = u16(src, 0), at = u16(src, 2), colorCount = u16(src, 4);
  const end = at + 15 + length, before = at - 1286, after = size - end;
  const pixels = 13 + 1024 + before + after;
  check(before >= 0 && after >= 0 && pixels + colorCount <= src.length);
  const out = new Uint8Array(size);
  out.set([254, 2]); // palette, with identity map and zero time stamp
  out.set(identity, 2);
  out.set(src.subarray(13, 1037 + before), 262);
  out.set(src.subarray(1037 + before, pixels), end);
  out.set([254, 1], at); // embedded bitmap at (0, 0)
  put16(out, at + 5, 8 + length);
  out.set(src.subarray(6, 13), at + 7);
  interleave(src, out, [[at + 15, end]], pixels + colorCount, pixels);
  return out;
}
