// One running game. The host supplies files, a clock and key presses, and calls run().
import { Resources } from './resources.js';
import { Surface, W, H } from './surface.js';
import { readView, readFont, drawPicture } from './art.js';
import { VM, GameError } from './vm.js';
import { Parser } from './parser.js';
import { Ui } from './ui.js';
import { Palette } from './palette.js';
import { Songs } from './sound.js';
import { createKernel, BANDS } from './kernel.js';

const SAVE = 'TAF-SCI 1';
class Jump extends Error { constructor(kind, save) { super(kind); this.kind = kind; this.save = save; } }
export const systemClock = { now: () => performance.now(), date: () => new Date() };

/** Storage: list() -> names, read(name) -> string | null, write(name, string). */
export function memoryStorage() {
  const files = new Map();
  return { list: () => [...files.keys()], read: n => files.get(n) ?? null, write: (n, v) => { files.set(n, v); } };
}

class Files { // small text files that a game's own scripts read and write
  #open = new Map();
  constructor(storage) { this.storage = storage; }
  path(name) { return 'file-' + name.split(/[\\/:]/).at(-1).toLowerCase().replace(/[^a-z0-9._-]/g, '_').slice(0, 40); }
  exists(name) { return this.storage.read(this.path(name)) !== null; }
  open(name, mode) {
    name = this.path(name);
    const data = mode === 2 ? null : this.storage.read(name);
    if (data === null && mode === 1) return 0;
    let handle = 1;
    while (this.#open.has(handle)) handle++;
    if (handle > 16) return 0;
    this.#open.set(handle, { name, data: data ?? '', at: 0, dirty: data === null });
    return handle;
  }
  write(handle, text, append = false) {
    const f = this.#open.get(handle);
    if (!f) return 0;
    if (append) f.at = f.data.length;
    const chunk = text.slice(0, 65536 - f.at);
    f.data = f.data.slice(0, f.at) + chunk + f.data.slice(f.at + chunk.length);
    f.at += chunk.length;
    f.dirty = true;
    return chunk.length;
  }
  read(handle, count) {
    const f = this.#open.get(handle);
    if (!f) return '';
    const data = f.data.slice(f.at, f.at + count);
    f.at += data.length;
    return data;
  }
  seek(handle, offset, from) {
    const f = this.#open.get(handle);
    if (!f) return 0;
    const at = [0, f.at, f.data.length][from] + offset;
    if (!(at >= 0 && at <= f.data.length)) return 0;
    f.at = at;
    return 1;
  }
  line(handle, max) {
    const f = this.#open.get(handle);
    if (!f || f.at >= f.data.length) return null;
    const end = f.data.indexOf('\n', f.at), line = f.data.slice(f.at, end < 0 ? undefined : end + 1).slice(0, Math.max(0, max - 1));
    f.at += line.length;
    return line;
  }
  close(handle) { const f = this.#open.get(handle); if (f?.dirty) this.storage.write(f.name, f.data); this.#open.delete(handle); }
}

const pack = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };
const unpackBytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

export class Engine {
  #program;
  #views = new Map();
  #texts = new Map();
  #wake = 0;
  #polls = 0;
  #rush = 0;
  #asked = { at: -1, times: 0 };
  #held = { key: 0, at: 0 };

  constructor(files, { storage = memoryStorage(), clock = systemClock, random = Math.random, dialect, era, vga } = {}) {
    this.resources = files instanceof Resources ? files : new Resources(files, { dialect, era });
    this.dialect = this.resources.dialect ?? 'sci0';
    this.vga = vga ?? this.resources.vga ?? ['sci1', 'sci11'].includes(this.dialect);
    this.graphics = { version: this.dialect, era: this.resources.era, vga: this.vga, top: 10 };
    Object.assign(this, { storage, clock, random });
    this.files = new Files(storage);
    this.started = clock.now();
    this.done = false;
    this.#boot();
    this.#program = this.#main();
  }

  #boot() {
    this.graphics.top = 10;
    this.vm = new VM(this.resources);
    this.surface = new Surface();
    this.palette = this.vga ? new Palette(this) : null;
    this.#views.clear();
    this.parser = new Parser(this.resources);
    this.songs = new Songs(this.vm, this.resources);
    this.ui = new Ui(this);
    this.picture16 = new Uint8Array(W * H).fill(0xff); // undithered color pairs
    Object.assign(this, {
      hunk: new Map(), nextHunk: 0, events: [], drawn: [], picNotValid: 0, restarting: 0, bands: BANDS,
      mouse: { present: false, x: 160, y: 100 }, cursor: null, cursorHidden: false, showMap: 'vis', shift: { x: 0, y: 0 }, curtain: null,
      moveCount: { mover: 0, value: 0 }, scriptCounts: false, parsed: 0, lastWait: this.ticks(),
    });
    this.saveDir = this.vm.heap.alloc(64);
    this.scratch = this.vm.heap.alloc(128);
    this.songs.last = this.ticks();
    createKernel(this);
  }

  *#main() {
    let start = 'play';
    for (;;) {
      try {
        this.vm.resetStack();
        const game = this.vm.export(0, 0);
        this.title = this.vm.name(game);
        yield* this.vm.invoke(game, start);
        return;
      } catch (error) {
        if (!(error instanceof Jump)) throw error;
        const { songs: { enabled, volume } } = this;
        this.#boot();
        Object.assign(this.songs, { enabled, volume });
        if (error.kind === 'restart') { this.restarting = 1; start = 'play'; }
        else { this.#revive(error.save); this.restarting = 2; start = 'replay'; }
      }
    }
  }

  // ---- host interface ----
  /** Run until the game waits. Returns milliseconds until it wants to run again, or null at the end. */
  run() {
    if (this.done) return null;
    const limit = this.clock.now() + 50;
    // A fixed-step host may hold now() constant throughout a wake. Keep
    // music running through script sleeps and bound work even on a frozen clock.
    const tick = this.ticks();
    this.songs.tick(tick);
    this.songs.digital?.tick(tick);
    this.palette?.tick(tick);
    let slices = 0;
    while (this.clock.now() + 1e-7 >= this.#wake) {
      if (++slices > 256) return 1;
      const { value, done } = this.#program.next();
      if (done) { this.done = true; return null; }
      if (value.slice) return 1; // a long computation: let other players run
      this.vm.reclaim();
      this.#wake = value.until;
      if (this.clock.now() > limit) return 1;
    }
    return Math.max(1, Math.ceil(this.#wake - this.clock.now()));
  }

  /** message is an ASCII code, or a PC scan code << 8 for keys such as arrows and F1. */
  key(message, modifiers = 0) {
    const now = this.clock.now();
    // Arrows toggle walking, so a terminal's key repeat would make the player stutter.
    const repeat = message === this.#held.key && now - this.#held.at < 120 && message >= 0x4700 && message <= 0x5100;
    this.#held = { key: message, at: now };
    if (repeat && !this.ui.windows.length || this.events.length >= 32) return;
    this.events.push({ type: 4, message, modifiers });
    this.#wake = Math.min(this.#wake, now + 16);
  }

  /** A click at a screen position (0-319, 0-199). Set mouse.present first if the player has a pointer. */
  click(x, y, right = false) {
    if (this.events.length > 30) return;
    this.moveMouse(x, y);
    ({ x, y } = this.mouse);
    for (const type of [1, 2]) this.events.push({ type, message: 0, modifiers: right ? 3 : 0, x, y });
  }

  moveMouse(x, y) {
    const z = this.mouse.zone;
    x = Math.max(0, Math.min(W - 1, Math.max(z?.left ?? 0, Math.min(z?.right ?? W - 1, x))));
    y = Math.max(0, Math.min(H - 1, Math.max(z?.top ?? 0, Math.min(z?.bottom ?? H - 1, y))));
    if (this.cursor?.cel && !this.cursorHidden && (this.mouse.x !== x || this.mouse.y !== y)) this.surface.version++;
    Object.assign(this.mouse, { x, y });
  }

  /** What to show: vis as color indexes, or bare (color pairs) plus glyphs and caret for text-mode clients. */
  frame() {
    const s = this.surface, map = this.showMap;
    if (map !== 'vis') return { vis: s[map], bare: s[map].map(v => v * 17), glyphs: [], caret: null, shift: this.shift };
    if (this.curtain) return { ...this.curtain.frame, glyphs: [], caret: null, shift: this.shift };
    const frame = { vis: s.vis, bare: s.bare, glyphs: s.glyphs, caret: s.caret, shift: this.shift };
    if (s.palette) frame.palette = s.palette;
    if (this.cursor?.cel && !this.cursorHidden && this.mouse.present) {
      const { cel, x, y } = this.cursor;
      // The cursor belongs to the output, never to a saved window or map.
      frame.vis = s.vis.slice();
      frame.bare = s.bare.slice();
      const left = this.mouse.x - x, top = this.mouse.y - y;
      for (let j = Math.max(0, -top); j < cel.h && top + j < H; j++)
        for (let i = Math.max(0, -left); i < cel.w && left + i < W; i++) {
          const c = cel.px[j * cel.w + i], at = (top + j) * W + left + i;
          if (c !== cel.clear) { frame.vis[at] = c; frame.bare[at] = s.flat(c); }
        }
    }
    return frame;
  }

  // ---- time ----
  ticks() { return Math.floor((this.clock.now() - this.started) * 60 / 1000 + 1e-7) & 0xffff; }
  // Dialogs spin on GetTime until it changes. Sleep through the tick instead.
  *clockTick() {
    const now = this.ticks();
    this.#asked = now === this.#asked.at ? { at: now, times: this.#asked.times + 1 } : { at: now, times: 0 };
    if (this.#asked.times > 8) yield* this.pause(1);
    return this.ticks();
  }
  *pause(ticks) { yield { until: this.clock.now() + ticks * 1000 / 60 }; }
  *wait(ticks) {
    this.#polls = 0;
    const elapsed = (this.ticks() - this.lastWait) & 0xffff;
    if (ticks > elapsed) { this.#rush = 0; yield* this.pause(Math.min(ticks - elapsed, 0x7fff)); }
    else if (++this.#rush > 3) { this.#rush = 0; yield* this.pause(1); } // full speed, but not a whole CPU core
    const passed = this.ticks() - this.lastWait & 0xffff;
    this.lastWait = this.ticks();
    return passed;
  }
  // A few scripts poll for input without ever waiting. Let time pass for them.
  *pollPause() { if (++this.#polls > 4) { this.#polls = 0; yield* this.pause(1); } }
  *waitKey() {
    for (;;) {
      const i = this.events.findIndex(e => e.type === 4);
      if (i >= 0) return this.events.splice(i, 1)[0].message;
      yield* this.pause(2);
    }
  }

  // ---- resources ----
  view(number) {
    if (!this.#views.has(number)) {
      const data = this.resources.get('view', number);
      const view = data && readView(data, this.graphics);
      this.#views.set(number, view);
      this.palette?.merge(view?.palette);
    }
    return this.#views.get(number);
  }
  cel(view, loop, cel) {
    const loops = this.view(view);
    const cells = loops?.[loop] ?? loops?.[0];
    return cells?.[cel] ?? cells?.[0] ?? null;
  }
  readFont(number) { return readFont(this.resources.get('font', number)); }
  /** A heap string, or line `index` of a text resource when the address is below 1000. */
  text(address, index = 0) {
    if (address >= 1000) return this.vm.heap.string(address);
    if (!this.#texts.has(address)) {
      const data = this.resources.get('text', address);
      this.#texts.set(address, data ? new TextDecoder('latin1').decode(data).split('\0') : []);
    }
    return this.#texts.get(address)[index] ?? '';
  }

  said(address) {
    if (!address || !this.parsed) return false;
    const { match, claim } = this.parser.said(this.vm.heap.bytes.subarray(address, address + 256));
    if (claim) { this.vm.set(this.parsed, 'claimed', 1); this.parsed = 0; } // a sentence is answered once
    return match;
  }

  // ---- pictures ----
  beginPicture(style) {
    this.style = style & 0xff;
    if (style === -1 || style === 100) { this.curtain = null; return; }
    if (!this.curtain) { const s = this.surface; this.curtain = { frame: { vis: s.vis.slice(), bare: s.bare.slice(), palette: s.palette } }; }
  }
  picture(number, clear, daypart) {
    const s = this.surface, from = this.graphics.top * W, touched = new Uint8Array(W * H), data = this.resources.get('pic', number);
    if (clear) { s.fill({ x: 0, y: this.graphics.top, w: W, h: H - this.graphics.top }, s.white, 0, 0); this.picture16.fill(0xff); touched.fill(1); }
    const info = data && drawPicture(data, { vis: this.picture16, pri: s.pri, ctl: s.ctl, touched }, daypart,
      { ...this.graphics, overlay: !clear });
    this.palette?.merge(info?.palette);
    if (info?.bands) this.bands = info.bands;
    for (let i = from; i < W * H; i++) if (touched[i]) {
      const pair = this.picture16[i], c = this.vga ? pair : (i % W ^ i / W) & 1 ? pair >> 4 : pair & 15;
      s.vis[i] = c; s.bare[i] = pair;
    }
    s.version++;
  }
  /** Play the opening transition from the old screen to the new picture. */
  *reveal() {
    if (!this.curtain) return;
    const { frame } = this.curtain, s = this.surface, kind = this.style > 8 ? this.style - 9 : this.style, frames = 10;
    const at = (x, y) => {
      const u = x / W, v = (y - 10) / (H - 10), cu = Math.abs(u - 0.5) * 2, cv = Math.abs(v - 0.5) * 2;
      return [cu, cv, 1 - u, u, 1 - v, v, 1 - Math.max(cu, cv), Math.max(cu, cv), ((x >> 3) * 37 + (y >> 3) * 61) % 97 / 97][kind] ?? 0;
    };
    for (let f = 1; f < frames; f++) {
      for (let y = this.graphics.top; y < H; y++) for (let x = 0; x < W; x++) if (at(x, y) <= f / frames) { const i = y * W + x; frame.vis[i] = s.vis[i]; frame.bare[i] = s.bare[i]; }
      s.version++;
      yield* this.pause(2);
    }
    this.curtain = null;
    s.version++;
  }
  *shake(times, direction) {
    for (let i = 0; i < Math.min(times, 30); i++) for (const on of [1, 0]) {
      this.shift = { x: direction & 2 ? on * 10 : 0, y: direction & 1 ? on * 10 : 0 };
      this.surface.version++;
      yield* this.pause(3);
    }
  }

  // ---- saved games: the whole heap, plus what the interpreter knows about it ----
  restart() { throw new Jump('restart'); }
  #saveName(game, slot) { return `${game.replace(/[^\w-]/g, '_').slice(0, 40)}.${String(slot).padStart(3, '0')}.sav`; }
  saves(game) {
    const prefix = this.#saveName(game, 0).slice(0, -7), out = [];
    for (const name of this.storage.list()) {
      const m = name.startsWith(prefix) && /^(\d{3})\.sav$/.exec(name.slice(prefix.length));
      if (!m) continue;
      try { const { format, dialect = 'sci0', description, version, when } = JSON.parse(this.storage.read(name)); if (format === SAVE && dialect === this.dialect) out.push({ slot: +m[1], description, version, when }); } catch { /* damaged: leave it out */ }
    }
    return out.sort((a, b) => b.when - a.when);
  }
  save(game, slot, description, version) {
    const { vm } = this, { heap } = vm;
    vm.reclaim();
    const state = {
      format: SAVE, dialect: this.dialect, vga: this.vga, palette: this.palette?.save(), description, version, when: this.clock.date().getTime(),
      heap: pack(heap.bytes), used: [...heap.used], free: heap.free,
      scripts: [...vm.scripts.values()], classes: vm.classes, clones: [...vm.clones], fields: vm.dumpFields(),
      menus: this.ui.menus, menuOn: this.ui.menuOn, ports: [this.ui.wm.id, this.ui.pic.id],
      saveDir: this.saveDir, scratch: this.scratch, bands: this.bands, scriptCounts: this.scriptCounts,
    };
    try { this.storage.write(this.#saveName(game, slot), JSON.stringify(state)); return 1; }
    catch { return 0; }
  }
  restore(game, slot, version) {
    let state;
    try { state = JSON.parse(this.storage.read(this.#saveName(game, slot))); } catch { return 0; }
    if (state?.format !== SAVE || (state.dialect ?? 'sci0') !== this.dialect || !!state.vga !== this.vga || version && state.version !== version) return 0;
    throw new Jump('restore', state);
  }
  #revive(state) {
    const { vm, ui } = this, { heap } = vm;
    heap.bytes.set(unpackBytes(state.heap));
    heap.used = new Map(state.used); heap.free = state.free;
    vm.scripts = new Map(state.scripts.map(s => [s.number, s]));
    vm.classes = state.classes; vm.clones = new Set(state.clones); vm.loadFields(state.fields);
    this.palette?.restore(state.palette);
    ui.menus = state.menus; ui.menuOn = state.menuOn;
    ui.ports.clear();
    [ui.wm.id, ui.pic.id] = state.ports;
    ui.ports.set(ui.wm.id, ui.wm).set(ui.pic.id, ui.pic);
    Object.assign(this, { saveDir: state.saveDir, scratch: state.scratch, bands: state.bands, scriptCounts: state.scriptCounts });
  }
}
export { GameError, W, H };
