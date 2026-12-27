// Only the terminal owner negotiates. The library and game receive a scoped
// service, never a transport or raw client replies.
import { detectClient } from '@lowtolerance/taf/term/client';
import { TerminalSession } from '@lowtolerance/taf/session';
import { bitmapSurface, graphicsMode } from '@lowtolerance/taf/term/bitmap';
import { sixelOutput } from './sixel.js';
import { W } from '../sci/surface.js';

export async function openGameSession(terminal, {
  detect, ega, kitty, sixel, mouse, blocks, scale, linkBytesPerSecond, diagnostics = false,
} = {}) {
  if (linkBytesPerSecond !== undefined && (!Number.isSafeInteger(linkBytesPerSecond) || linkBytesPerSecond < 1))
    throw RangeError('Expected a positive whole number of bytes per second');
  if (kitty && sixel) throw RangeError('Choose either Kitty or Sixel');
  if (detect === true && !ega && !terminal.cells) {
    await detectClient(terminal, { allow: {
      sixel: !kitty, kittyGraphics: !sixel, keyboard: true, mouse: mouse !== false, pixelMouse: mouse !== false,
    } });
  }
  const caps = terminal.caps ?? {};
  const classic = ega || caps.encoding === 'cp437' || caps.color === 16;
  // Flags without detection are explicit local host assertions. Never infer
  // permission from a TERM string or from Kitty keyboard support.
  if (kitty && !detect && !classic && !terminal.cells) terminal.caps = { ...caps, kittyGraphics: true };
  const mode = classic || terminal.cells ? 'text' :
    graphicsMode(terminal.caps, kitty ? 'kitty' : sixel ? 'sixel' : 'auto');
  const services = classic ? { colors: 16, blocks: 'half' } : { blocks };
  let bitmap;
  if (mode === 'kitty' && (linkBytesPerSecond === undefined || linkBytesPerSecond >= 4)) {
    let active, rejected = false;
    // The component owns packet reuse, retirement, and the latest-only
    // frame on drain. Observe a rejection so the next paint can restore
    // SCI's legible text renderer instead of generic half blocks.
    bitmap = live => {
      const surface = bitmapSurface(live, 'kitty');
      active = surface;
      return {
        present(session, frame, options) {
          const ok = surface.present(session, frame, options);
          rejected = !ok;
          return ok;
        },
        release: surface.release,
      };
    };
    services.graphics = {
      mode,
      get status() { return rejected ? 'oversize' : 'ready'; },
      release() { active?.release(session); rejected = false; },
    };
  }
  const session = new TerminalSession(terminal, {
    mouse: classic || mouse === false ? false : mouse === true && !detect ? true : caps.mouse,
    bitmap, linkBytesPerSecond, diagnostics,
  });
  const measured = mode === 'sixel';
  if (!classic && !terminal.cells && (caps.sixelColors ?? 16) >= 16 &&
      (measured || (sixel && !detect && !caps.plain))) {
    const requested = Math.max(1, Math.min(4, Math.trunc(+scale || 2)));
    const geometry = measured ? { cellWidth: caps.cellWidth, cellHeight: caps.cellHeight } : undefined;
    const fit = () => {
      if (!geometry) return requested;
      const live = terminal.caps;
      if (graphicsMode(live, 'sixel') !== 'sixel' || (live.sixelColors ?? 16) < 16 ||
          live.cellWidth !== geometry.cellWidth || live.cellHeight !== geometry.cellHeight) return 0;
      return Math.min(requested, Math.floor(session.cols * live.cellWidth / W),
        Math.floor((session.rows - 1) * live.cellHeight / 240));
    };
    services.graphics = sixelOutput(session, terminal, { scale: requested, fit, geometry, colors: () => terminal.caps.sixelColors ?? 16 });
  }
  return { session, services };
}
