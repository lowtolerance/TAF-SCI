// Real pixels for terminals that support Sixel graphics.
import { capabilitiesFor } from '@lowtolerance/taf/term/client';
import { EGA, W, H } from '../sci/surface.js';
import { dirtyRect } from './pixels.js';

const header = palette => palette.map(([r, g, b], i) => `#${i};2;${[r, g, b].map(v => Math.round(v / 2.55)).join(';')}`).join('');
const run = (ch, n) => n > 3 ? `!${n}${ch}` : ch.repeat(n);

/** Public encoder preserves the requested whole-number scale and source ratio. */
export function encodeSixel(map, scale = 2, palette = EGA) {
  return encode(map, scale, H * scale, 0, W, 0, H * scale, palette);
}

// x is measured in source pixels, y in destination scanlines. Opaque pixels
// inside the rectangle overwrite old sprites. Outside bits are transparent.
function encode(map, scale, height, left, right, top, bottom, palette) {
  let out = `\x1bP0;1;0q"1;1;${(right - left) * scale};${bottom - top}${header(palette)}`;
  const bits = new Uint8Array(palette.length * W);
  for (let y = top; y < bottom; y += 6) {
    bits.fill(0);
    const used = new Uint8Array(palette.length);
    for (let j = 0; j < 6 && y + j < bottom; j++) {
      const row = Math.floor((y + j) * H / height) * W;
      for (let x = left; x < right; x++) { const c = map[row + x]; bits[c * W + x] |= 1 << j; used[c] = 1; }
    }
    for (let c = 0; c < palette.length; c++) {
      if (!used[c]) continue;
      out += '#' + c;
      let n = 0, prev = -1, line = '';
      for (let x = left; x < right; x++) {
        const v = bits[c * W + x];
        if (v !== prev) { if (n) line += run(String.fromCharCode(63 + prev), n * scale); prev = v; n = 0; }
        n++;
      }
      if (prev) line += run(String.fromCharCode(63 + prev), n * scale);
      out += line + '$';
    }
    if (y + 6 < bottom) out += '-';
  }
  return out + '\x1b\\';
}

// A crop starts at a cursor-addressable cell boundary. Round the origin
// outward so the regenerated rectangle contains every changed source pixel.
function packet(map, scale, viewport, cellWidth, cellHeight, delta, palette) {
  const height = 240 * scale;
  let left = 0, top = 0, right = W, bottom = height;
  if (delta) {
    left = delta.x;
    while (left * scale % cellWidth) left--;
    top = Math.floor(Math.ceil(delta.y * height / H) / cellHeight) * cellHeight;
    right = delta.x + delta.w;
    bottom = Math.ceil((delta.y + delta.h) * height / H);
  }
  const x = viewport.x + left * scale / cellWidth, y = viewport.y + top / cellHeight;
  const raster = encode(map, scale, height, left, right, top, bottom, palette);
  return Buffer.from(`\x1b7${delta ? '' : '\x1b[2J'}\x1b[${1+y};${1+x}H${raster}\x1b8`, 'ascii');
}

/**
 * Send frames through a session's host-only output. A frame is skipped while the line is
 * still busy with the last one, so a slow caller sees fewer frames instead of a growing queue.
 */
export function sixelOutput(session, transport, { scale = 2, fit = () => scale, geometry, colors = 16 } = {}) {
  let status = 'ready', busy = false, previous, signature, viewport;
  let lastColors, reduced, lookup;
  const native = typeof session.tryBitmap === 'function';
  // Compatibility for pre-1.6 hosts supplying only a control writer.
  if (!native) {
    const write = transport.write;
    const resume = () => { busy = false; };
    transport.write = function (bytes) {
      const ok = write.call(this, bytes);
      if (ok === false) busy = true;
      return ok;
    };
    transport.on('drain', resume);
    transport.once('close', () => { transport.off('drain', resume); transport.write = write; });
  }
  function present(bytes) {
    if (native) return session.tryBitmap(bytes);
    session.control(bytes);
    return true;
  }
  return {
    mode: 'sixel',
    get status() { return status; },
    get viewport() { return viewport; },
    release() {
      if (previous && !session.closed) {
        session.control(Buffer.from('\x1b[2J'));
        session.screen?.invalidate();
      }
      previous = signature = viewport = undefined;
    },
    present(map, palette = EGA) {
      if (session.closed) { status = 'closed'; return false; }
      if (native ? capabilitiesFor(session).linkQuality === 'blocked' : busy) { status = 'busy'; return false; }
      const registers = typeof colors === 'function' ? colors() : colors;
      if (palette.length > registers) {
        if (palette !== reduced) {
          reduced = palette;
          lookup = palette.map(([r, g, b]) => {
            const distances = EGA.map(([x, y, z]) => (r-x)**2 + (g-y)**2 + (b-z)**2);
            return distances.indexOf(Math.min(...distances));
          });
        }
        map = map.map(c => lookup[c]);
        palette = EGA;
      }
      if (!native || session.bitmapReady) {
        const { cellWidth: cw = 8, cellHeight: ch = 16 } = geometry ?? {};
        for (let s = fit(); s >= 1; s--) {
          const key = [session.cols, session.rows, cw, ch, s].join('/');
          const same = key === signature && lastColors === palette, delta = same && dirtyRect(previous, map);
          if (same && !delta) { status = 'ready'; return true; }
          const w = W * s / cw, h = (geometry ? 240 : H) * s / ch;
          const area = { x: geometry ? Math.floor((session.cols - w) / 2) : 0,
            y: geometry ? Math.floor((session.rows - h) / 2) : 0, w, h };
          const bytes = geometry ? packet(map, s, area, cw, ch, delta, palette)
            : Buffer.from('\x1b[H' + encodeSixel(map, s, palette), 'latin1');
          if (bytes.length <= 60000 && present(bytes)) {
            status = 'ready';
            viewport = area;
            signature = key;
            lastColors = palette;
            previous ??= new Uint8Array(W * H);
            previous.set(map);
            return true;
          }
        }
      }
      status = 'oversize';
      return false;
    },
  };
}
