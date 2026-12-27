// Only the terminal owner negotiates. The library and game receive a scoped
// service, never a transport or raw client replies.
import { detectClient } from '@lowtolerance/taf/term/client';
import { TerminalSession } from '@lowtolerance/taf/session';
import { graphicsMode } from '@lowtolerance/taf/term/bitmap';
import { sixelOutput } from './sixel.js';
import { W, H } from '../sci/surface.js';

export async function openGameSession(terminal, { detect, ega, sixel, blocks, scale, linkBytesPerSecond, diagnostics = false } = {}) {
  if (linkBytesPerSecond !== undefined && (!Number.isSafeInteger(linkBytesPerSecond) || linkBytesPerSecond < 1))
    throw RangeError('Expected a positive whole number of bytes per second');
  if (detect === true && !ega) await detectClient(terminal, { allow: { sixel: true } });
  const { caps } = terminal;
  const classic = ega || caps.encoding === 'cp437' || caps.color === 16;
  const session = new TerminalSession(terminal, { mouse: false, linkBytesPerSecond, diagnostics });
  const services = classic ? { colors: 16, blocks: 'half' } : { blocks };
  const measured = graphicsMode(caps, 'sixel') === 'sixel';
  if (!classic && (measured || (sixel && !detect))) {
    const requested = Math.max(1, Math.min(4, Math.trunc(+scale || 2)));
    const fit = measured ? () => Math.min(requested,
      Math.floor(session.cols * caps.cellWidth / W),
      Math.floor(session.rows * caps.cellHeight / H)) : () => requested;
    services.graphics = sixelOutput(session, terminal, { scale: requested, fit });
  }
  return { session, services };
}
