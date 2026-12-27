// The TAF application: play one game in a session.
import { fits, leave, resizeNotice } from './guide.js';
import { Engine, systemClock, memoryStorage } from '../sci/engine.js';
import { W, H } from '../sci/surface.js';
import { Bitmap, Surface, createElement as h, runView } from '@lowtolerance/taf';
import { AgiEngine, isAgiGame } from '../agi/engine.js';
import { createFollower } from './audio.js';
import { createDisplay } from './display.js';
import { timeline } from './recording.js';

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

const directions = Object.fromEntries(Object.keys(STEP).map(name => [name, [name]]));

export function createPlayer({ files, storage, dialect, era, vga, ...options }) {
  const Interpreter = files instanceof Map && isAgiGame(files) ? AgiEngine : Engine;
  return ui => playSession(ui, (clock, random) => new Interpreter(files, { storage: storage ?? memoryStorage(), dialect, era, vga, clock, random }), options);
}

// Terminal events identify cells. Aim at cell centers, ignoring the letterbox
// and the controls outside the game. Canvas hosts can deliver exact pixels.
export function hitTest(at, col, row) {
  if (!at) return;
  const x = Math.floor((col + .5 - at.x) * W / at.w), y = Math.floor((row + .5 - at.y) * H / at.h);
  if (x >= 0 && x < W && y >= 0 && y < H) return { x, y };
}

export async function playSession(ui, start, {
  glyphs, clock = systemClock, song, fps = 20, record, replay, onPause,
} = {}) {
  if (!Number.isInteger(fps) || fps < 1 || fps > 120) throw RangeError('Expected a frame rate from 1 through 120');
  const trace = timeline(record, replay);
  let tick = 0, booted = false, manual = false, hidden = false;
  const now = () => tick * 1000 / 60;
  const engine = start({ now, date: () => trace.epoch === undefined ? clock.date() : new Date(trace.epoch + now()) },
    trace.random ?? ui.services.random ?? Math.random);
  const plain = ui.capabilities?.plain;
  const music = !plain && ui.services.audio ? createFollower(ui.services.audio, song) : undefined;
  const display = createDisplay(ui, { glyphs, flush() {} }); // runView owns the flush and the input reader
  const pointer = { on: false, x: 160, y: 100 };
  const native = replay?.pointer ?? (!!ui.capabilities?.pointer || ui.services.graphics?.mode === 'canvas');
  // A keyboard-only session has a working mouse from the first script
  // instruction, even if the caller has not toggled the crosshair yet.
  if (engine.dialect === 'sci1' || engine.dialect === 'sci11') engine.virtualMouse = true;
  if (record) record.pointer = native;
  let force = true, shown, frame, painted, mode, lastPaint = 0;
  const dirty = () => force || shown !== engine.surface.version || frame !== engine.surface;
  const result = reason => ({ reason, title: engine.title });

  function dispatch(type, x, y) {
    trace.append?.(tick, type, x, y);
    if (type === 'key') return engine.key(x, y);
    if (type === 'pointer' || type === 'hide') pointer.on = type === 'pointer';
    Object.assign(pointer, { x, y });
    if (engine.moveMouse) engine.moveMouse(x, y);
    else Object.assign(engine.mouse, { x, y });
    engine.mouse.present = native || pointer.on;
    if (pointer.on) Object.assign(pointer, { x: engine.mouse.x, y: engine.mouse.y });
    if (type === 'click' || type === 'right') engine.click(x, y, type === 'right');
    if (pointer.on || type === 'hide') force = true;
  }

  function run(ctx) {
    try {
      engine.mouse.present = native || pointer.on;
      if (engine.run() === null) return ctx.exit(result('quit'));
      if (engine.songs) music?.follow(engine.songs);
      trace.after?.(tick, dispatch);
      if (replay && tick >= replay.ticks) ctx.exit(result('replayed'));
    } catch (error) { ctx.exit({ ...result('error'), error }); }
  }

  function guard(ctx) {
    hidden = !plain && !display.graphics && !fits(ui.screen);
    const paused = manual || hidden;
    if (paused === ctx.simulation.paused) return;
    if (paused) {
      ctx.simulation.pause();
      music?.pause();
      if (ui.services.graphics?.mode !== 'canvas') display.close();
    } else { ctx.simulation.resume(); music?.resume(); }
    onPause?.(paused);
    force = true;
  }

  function input(key, ctx) {
    if (leave(key)) return ctx.exit(result('left'));
    if (hidden) return;
    if (key.ctrl && key.name === 'p') { manual = !manual; guard(ctx); return; }
    if (manual) return;
    if (key.ctrl && key.name === 'b') { display.cycleBlocks(); force = true; return; }
    if (replay) return;
    if (key.name === 'pixel' && ui.services.graphics?.mode === 'canvas') {
      const { x, y, action } = key;
      if (Number.isInteger(x) && x >= 0 && x < W && Number.isInteger(y) && y >= 0 && y < H &&
          ['move','click','right'].includes(action)) dispatch(action, x, y);
      return;
    }
    if (key.name === 'f11' || key.ctrl && key.name === 'o') {
      dispatch(pointer.on ? 'hide' : 'pointer', pointer.x, pointer.y);
      return;
    }
    if (pointer.on && (STEP[key.name] || key.name === 'enter' || key.ch === ' ' || key.ch === '/')) {
      const [dx, dy] = STEP[key.name] ?? [0, 0], at = display.viewport ?? { w: ui.cols, h: ui.rows };
      const x = pointer.x + dx * Math.max(4, Math.round(W / at.w));
      const y = pointer.y + dy * Math.max(4, Math.round(H / at.h));
      dispatch(dx || dy ? 'move' : key.ch === '/' ? 'right' : 'click',
        Math.max(0, Math.min(W - 1, x)), Math.max(0, Math.min(H - 1, y)));
      return;
    }
    const code = gameKey(key);
    if (code) dispatch('key', code, key.ctrl ? 4 : 0);
  }

  function point(event) {
    if (manual || hidden || replay || event.action === 'wheel') return;
    const p = hitTest(display.viewport, event.screenCol, event.screenRow);
    if (p) dispatch(event.action === 'click' ? event.shift ? 'right' : 'click' : 'move', p.x, p.y);
  }
  function description() {
    const lines = new Map();
    for (const g of engine.frame().glyphs) {
      const text = lines.get(g.line) ?? '';
      if (text.length < 512) lines.set(g.line, text + (glyphs?.[g.ch] ?? g.ch));
    }
    return [...lines.values()].join(' ').trim() || engine.title || 'Adventure game';
  }
  const handlers = { id: 'game', onPointer: point, onDrag: point, describe: description };

  function render(ctx) {
    guard(ctx);
    if (hidden) { resizeNotice(ui.screen); return null; }
    if (manual) {
      if (plain) return h('status', null, 'Paused. Ctrl+P resumes. F12 leaves.');
      if (ui.services.graphics?.mode !== 'canvas') {
        ui.screen.clear();
        ui.screen.center(ui.rows >> 1, 'Paused   Ctrl+P resume   F12 leave', { fg: 14, bg: 0 });
      }
      return null;
    }
    if (!booted) { booted = true; run(ctx); }
    if (plain) {
      shown = engine.surface.version;
      frame = engine.surface;
      force = false;
      return h('status', null, description());
    }
    const bitmap = display.bitmap;
    const current = bitmap ? 'bitmap' : display.graphics ? 'pixels' : 'cells';
    if (!dirty() && mode === current) return painted;
    lastPaint = tick;
    frame = engine.surface;
    mode = current;
    shown = frame.version;
    if (bitmap) {
      painted = h(Bitmap, { ...handlers, frame: bitmap(engine.frame(), pointer) });
      force = false;
    } else {
      force = !display.paint(engine.frame(), pointer, force);
      if (!display.graphics && !fits(ui.screen)) { guard(ctx); resizeNotice(ui.screen); return null; }
      // TAF uses the exact cell image as a gesture target. No second key reader.
      painted = native && ui.capabilities?.pointer ?
        h(Surface, { ...handlers, frame: ui.screen.snapshot() }) : null;
    }
    return painted;
  }

  try {
    return await runView(ui, render, {
      now: clock === systemClock ? undefined : () => clock.now(),
      clear: false, pointer: true, coalesceFrames: true, actions: directions,
      simulation: {
        // Keep TAF's drain wake and an idle refresh for changed client grants.
        // Avoid rebuilding Bitmap's half-block fallback on every idle frame.
        tickRate: 60, maxSteps: 8, maxFPS: 1,
        update(_dt, number, _actions, ctx) {
          tick = number;
          run(ctx);
          if (!dirty()) return;
          const cap = plain ? 5 : Math.min(fps, ui.capabilities?.maxFPS ?? fps);
          if ((tick - lastPaint) * cap >= 60) ctx.invalidate();
        },
      },
      onResize(ctx) { force = true; guard(ctx); },
      onKey({ key }, ctx) { input(key, ctx); },
      onAction({ name, phase }, ctx) { if (phase !== 'release') input({ name }, ctx); },
    });
  } finally {
    try { music?.stop(); } finally { display.close(); }
  }
}
