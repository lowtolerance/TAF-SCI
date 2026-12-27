// The TAF application: play one game in a session.
import { fits, hint, leave, resizeNotice } from './guide.js';
import { Engine, systemClock } from '../sci/engine.js';
import { W, H } from '../sci/surface.js';
import { BLOCKS, CellRenderer, layout } from './cells.js';

const KEYS = {
  enter: 13, escape: 27, backspace: 8, tab: 9, backtab: 0x0f00, up: 0x4800, down: 0x5000, left: 0x4b00, right: 0x4d00,
  home: 0x4700, end: 0x4f00, pageup: 0x4900, pagedown: 0x5100, insert: 0x5200, delete: 0x5300,
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['f' + (i + 1), 0x3b00 + (i << 8)])),
};
export function gameKey(key) {
  if (key.ctrl) return /^[a-z]$/.test(key.name) ? key.name.charCodeAt(0) - 96 : 0;
  if (key.name === 'char') { const code = key.ch.charCodeAt(0); return code >= 32 && code < 127 ? code : 0; }
  return KEYS[key.name] ?? 0;
}
const STEP = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0], home: [-1, -1], pageup: [1, -1], end: [-1, 1], pagedown: [1, 1] };

/**
 * files: Map of lower-case name -> bytes. storage keeps saved games (see fileStorage).
 * Services a host may grant: graphics ({present(map)} for real pixels), colors (16 for classic
 * terminals), blocks (half, quadrant or sextant: the finest characters the client can show).
 * Returns when the player leaves or the game ends.
 */
export function createPlayer({ files, storage, glyphs, clock, fps = 20 }) {
  return ui => playSession(ui, timer => new Engine(files, { storage, clock: timer }), { glyphs, clock, fps });
}

// Separate the input loop from resource loading for synthetic display tests.
export async function playSession(ui, start, { glyphs, clock = systemClock, fps = 20 } = {}) {
  let held = 0;
  const engine = start({ now: () => clock.now() - held, date: () => clock.date() });
  const cells = new CellRenderer(), { colors } = ui.services, now = () => performance.now();
  const classic = colors === 16 || ui.capabilities?.encoding === 'cp437' || ui.capabilities?.color === 16;
  let graphics = classic ? undefined : ui.services.graphics;
  let blocks = BLOCKS.includes(ui.services.blocks) ? ui.services.blocks : 'half';
  const pointer = { on: false, x: 160, y: 100 };
  let shown = -1, force = true, next = 0, failure = null;

  function paint() {
    const { screen: s } = ui, frame = engine.frame();
    if (graphics) {
      if (force) { s.clear(); s.hideCursor(); ui.flush(); }
      if (graphics.present(mark(frame))) return true;
      // A busy line should drain. An oversized image never will, so switch
      // this visit to cells and stop retrying the encoder.
      if (graphics.status !== 'oversize') return false;
      graphics = undefined;
      s.invalidate();
      if (!fits(s)) return false;
    }
    const at = cells.draw(s, frame, { exact: classic, blocks, glyphs, footer: true });
    if (pointer.on) {
      const x = at.x + Math.min(at.w - 1, Math.floor(pointer.x * at.w / W));
      const y = at.y + Math.min(at.h - 1, Math.floor(pointer.y * at.h / H));
      s.set(x, y, '+', 15, 4);
    }
    hint(s, pointer.on);
    ui.flush();
    return true;
  }
  function mark({ vis }) {
    if (!pointer.on) return vis;
    const out = vis.slice();
    for (let i = -4; i <= 4; i++) for (const [x, y] of [[pointer.x + i, pointer.y], [pointer.x, pointer.y + i]])
      if (x >= 0 && x < W && y >= 0 && y < H) out[y * W + x] ^= 15;
    return out;
  }

  for (;;) {
    if (!graphics && !fits(ui.screen)) {
      // Pause the interpreter and its tick clock. Ignore hidden game input.
      const since = clock.now();
      resizeNotice(ui.screen);
      ui.flush();
      while (!fits(ui.screen)) {
        const key = await ui.key();
        if (leave(key)) return { reason: 'left', title: engine.title };
        if (key?.name === 'resize' && !fits(ui.screen)) { resizeNotice(ui.screen); ui.flush(); }
      }
      held += clock.now() - since;
      force = true;
      next = 0;
    }
    let wait;
    try { wait = engine.run(); } catch (error) { failure = error; }
    if (failure) return { reason: 'error', error: failure, title: engine.title };
    if (wait === null) return { reason: 'quit', title: engine.title };
    const t = now();
    if ((force || engine.surface.version !== shown) && t >= next) {
      const version = engine.surface.version;
      if (paint()) { shown = version; force = false; }
      const cap = ui.capabilities?.maxFPS;
      next = t + 1000 / (cap > 0 ? Math.min(cap, fps) : fps);
    }
    if (!graphics && !fits(ui.screen)) continue;
    if (force || engine.surface.version !== shown) wait = Math.min(wait, Math.max(1, Math.ceil(next - now())));

    const key = await ui.key(Math.max(1, Math.min(wait, 1000)));
    if (!key) continue;
    if (key.name === 'resize') { force = true; next = 0; continue; }
    if (leave(key)) return { reason: 'left', title: engine.title };
    if (!graphics && !fits(ui.screen)) continue;
    if (key.ctrl && key.name === 'b') { blocks = BLOCKS[(BLOCKS.indexOf(blocks) + 1) % BLOCKS.length]; force = true; continue; }
    if (key.name === 'f11' || key.ctrl && key.name === 'o') { // a pointer for games that need a mouse
      pointer.on = engine.mouse.present = !pointer.on; force = true; next = 0; continue;
    }
    if (pointer.on && (STEP[key.name] || key.name === 'enter' || key.ch === ' ' || key.ch === '/')) {
      const [dx, dy] = STEP[key.name] ?? [0, 0], at = layout(ui.cols, ui.rows - (graphics ? 0 : 1));
      const sx = Math.max(4, Math.round(W / at.w)), sy = Math.max(4, Math.round(H / at.h));
      pointer.x = Math.max(0, Math.min(W - 1, pointer.x + dx * sx)); pointer.y = Math.max(0, Math.min(H - 1, pointer.y + dy * sy));
      Object.assign(engine.mouse, { x: pointer.x, y: pointer.y });
      if (!dx && !dy) engine.click(pointer.x, pointer.y, key.ch === '/');
      force = true;
      continue;
    }
    const code = gameKey(key);
    if (code) engine.key(code, key.ctrl ? 4 : 0);
  }
}
