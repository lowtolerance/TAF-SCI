// Real pixels for terminals that support Sixel graphics.
import { capabilitiesFor } from '@lowtolerance/taf/term/client';
import { EGA, W, H } from '../sci/surface.js';

const PALETTE = EGA.map(([r, g, b], i) => `#${i};2;${[r, g, b].map(v => Math.round(v / 2.55)).join(';')}`).join('');
const run = (ch, n) => n > 3 ? `!${n}${ch}` : ch.repeat(n);

/** Encode color indexes as Sixel at a whole-number scale. */
export function encodeSixel(map, scale = 2) {
  const height = H * scale;
  let out = `\x1bP0;1;0q"1;1;${W * scale};${height}${PALETTE}`;
  const bits = new Uint8Array(16 * W);
  for (let top = 0; top < height; top += 6) {
    bits.fill(0);
    let used = 0;
    for (let j = 0; j < 6 && top + j < height; j++) {
      const row = Math.floor((top + j) / scale) * W;
      for (let x = 0; x < W; x++) { const c = map[row + x]; bits[c * W + x] |= 1 << j; used |= 1 << c; }
    }
    for (let c = 0; c < 16; c++) {
      if (!(used >> c & 1)) continue;
      out += '#' + c;
      let n = 0, prev = -1, line = '';
      for (let x = 0; x < W; x++) {
        const v = bits[c * W + x];
        if (v !== prev) { if (n) line += run(String.fromCharCode(63 + prev), n * scale); prev = v; n = 0; }
        n++;
      }
      if (prev) line += run(String.fromCharCode(63 + prev), n * scale);
      out += line + '$';
    }
    out += '-';
  }
  return out + '\x1b\\';
}

/**
 * Send frames through a session's host-only output. A frame is skipped while the line is
 * still busy with the last one, so a slow caller sees fewer frames instead of a growing queue.
 */
export function sixelOutput(session, transport, { scale = 2, fit = () => scale } = {}) {
  let status = 'ready', busy = false;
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
    get status() { return status; },
    present(map) {
      if (session.closed) { status = 'closed'; return false; }
      if (native ? capabilitiesFor(session).linkQuality === 'blocked' : busy) { status = 'busy'; return false; }
      if (!native || session.bitmapReady) {
        for (let s = fit(); s >= 1; s--) {
          const bytes = Buffer.from('\x1b[H' + encodeSixel(map, s), 'latin1');
          if (bytes.length <= 60000 && present(bytes)) { status = 'ready'; return true; }
        }
      }
      // The caller already uses this status to repaint from a clean cell buffer.
      status = 'oversize';
      return false;
    },
  };
}
