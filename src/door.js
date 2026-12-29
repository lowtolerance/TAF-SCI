// Shared cell-mode child for Nightline. The board owns permissions, terminal
// encoding and each user's save root. Only the sysop chooses the game catalog.
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { TerminalSession, Disconnected } from '@lowtolerance/taf/session';
import { runApp } from '@lowtolerance/taf/runtime';
import { createLibrary, findGames } from './taf/library.js';

const games = findGames(process.env.SCI_GAMES ?? 'games');
const callers = new Map();
const send = packet => { if (process.connected) process.send(packet, () => {}); };
const size = ({ cols, rows }) => Number.isInteger(cols) && cols > 0 && cols <= 512 &&
  Number.isInteger(rows) && rows > 0 && rows <= 256;

async function open({ id, cols, rows, saves, destination, display, colors, maxFPS, rgb565 }) {
  if (callers.has(id)) return;
  let transport, session, reason = 'left';
  try {
    if (typeof saves !== 'string' || !saves || !size({ cols, rows })) throw new Error('Invalid admission');
    const classic = colors === 16 || display?.encoding === 'cp437' || display?.color === 16;
    const cap = display?.maxFPS ?? maxFPS;
    const fps = Math.min(classic ? 5 : 20, Number.isInteger(cap) && cap > 0 ? cap : 20);
    const caps = { encoding: display?.encoding === 'cp437' ? 'cp437' : 'utf8',
      color: classic ? 16 : display?.color ?? 'truecolor', reducedMotion: display?.reducedMotion === true };
    transport = new MemoryTransport({ cols, rows, cells: true, caps });
    // Keep the matching grid as a fallback. A single receipt covers both
    // representations, so a blocked board never queues a second pixel stream.
    let raster;
    const capture = rgb565 === true && !classic && display?.encoding === 'utf8' &&
      [256,'truecolor'].includes(display.color) ? frame => { raster = frame; } : undefined;
    // A false write accepts one frame and holds TAF's next flush until shown.
    transport.write = ({ cols, rows, ch, fg, bg, at }) => {
      send({ t:'frame', id, cols, rows, ch:Uint32Array.from(ch, c => c ? c.codePointAt(0) : 0), fg, bg, at, ...(raster && {raster}) });
      // Keep the last capture through cell-only flushes. Display.close()
      // explicitly clears it on pause, undersized views and game exit.
      return false;
    };
    session = new TerminalSession(transport);
    callers.set(id, transport);
    const app = createLibrary({ games, saves, destination:destination ?? '/sci/library', fps });
    await runApp(session, app, { colors:caps.color, capture });
  } catch (error) {
    reason = error instanceof Disconnected ? 'closed' : 'error';
  } finally {
    callers.delete(id);
    session?.close();
    transport?.close();
    send({ t:'end', id, reason });
  }
}

process.on('message', message => {
  if (message?.t === 'open') return void open(message);
  const transport = callers.get(message?.id);
  if (!transport) return;
  if (message.t === 'key') transport.send(message.key);
  else if (message.t === 'resize' && size(message)) transport.resize(message.cols, message.rows);
  else if (message.t === 'shown') transport.emit('drain');
  else if (message.t === 'close') transport.close();
});
process.on('disconnect', () => process.exit());
send({ t:'ready', destinations:true });
