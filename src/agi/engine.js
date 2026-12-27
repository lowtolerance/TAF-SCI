// PC AGI v2. The host interface matches the SCI engine; only the VM and the
// game resource readers differ. The host owns the clock and storage.
import { Surface } from '../sci/surface.js';
import { isAgiGame, inventory, parse, readLogic, readResource, vocabulary, word } from './resources.js';
import { actorAction, advance, directions, objects } from './actors.js';
import { blank, drawPicture, readCel, stamp, priorityAt } from './art.js';
import { execute } from './logic.js';
import { save, restore } from './save.js';
import { compose } from './screen.js';
export { isAgiGame, AGI_FILE } from './resources.js';

function duration(data) {
  let ticks = 0;
  if (data.length < 8 || word(data, 0) !== 8) return 0;
  for (let track = 0; track < 4; track++) {
    const end = track < 3 ? word(data, track * 2 + 2) : data.length;
    if (end > data.length) return 0;
    let total = 0;
    for (let p = word(data, track * 2); p + 1 < end; p += 5) {
      const t = word(data, p);
      if (t === 65535 || p + 5 > end) break;
      total += t;
    }
    ticks = Math.max(ticks, total);
  }
  return Math.min(36000, ticks) * 1000 / 60;
}

export class AgiEngine {
  title = 'AGI v2';
  mouse = { present: false, x: 160, y: 100 };
  surface = new Surface();
  cells = new Map();
  decodes = 0;
  logics = new Map();
  songs = { songs: new Map(), top: null, gain: () => 1 };
  bindings = new Map();
  controllers = new Set();
  keys = [];
  lines = new Map();
  strings = Array(256).fill('');
  v = new Uint8Array(256);
  f = new Uint8Array(256);
  scan = new Uint16Array(256);
  objects = objects();
  picture = blank();
  stack = [];
  command = '';
  last = '';
  dirty = true;
  player = true;
  horizon = 36;
  top = 1;
  statusRow = 0;
  inputRow = 22;
  fg = 15;
  bg = 0;
  menus = [];
  disabled = new Set();

  constructor(files, { clock = { now: () => performance.now() }, random = Math.random, storage } = {}) {
    if (!isAgiGame(files)) throw new Error('Expected a PC AGI v2 game (LOGDIR and VOL.0)');
    this.files = new Map(Array.from(files, ([name, data]) => [name.toLowerCase(), data]));
    this.clock = clock; this.random = random; this.storage = storage;
    this.start = this.next = clock.now();
    Object.assign(this, inventory(this.files.get('object')));
    this.dictionary = vocabulary(this.files.get('words.tok'));
    this.v[8] = 255; this.v[10] = 2; this.v[22] = 3; this.v[24] = 38; this.v[26] = 3;
    this.f[5] = this.f[9] = this.f[11] = 1;
    this.strings[0] = '>';
    this.logic(0);
  }

  frame() {
    const { vis, bare, glyphs, caret } = this.surface;
    return { vis, bare, glyphs, caret, shift: { x: 0, y: 0 } };
  }

  logic(id) {
    if (!this.logics.has(id)) {
      if (++this.decodes > 256) throw new Error('AGI resource budget exceeded');
      if (this.logics.size >= 64) this.logics.delete(this.logics.keys().next().value);
      this.logics.set(id, readLogic(readResource(this.files, 'log', id)));
    }
    return this.logics.get(id);
  }

  cel({ view, loop, cel }) {
    const id = view * 65536 + loop * 256 + cel;
    if (!this.cells.has(id)) {
      if (++this.decodes > 256) throw new Error('AGI resource budget exceeded');
      if (this.cells.size >= 128) this.cells.delete(this.cells.keys().next().value);
      this.cells.set(id, readCel(readResource(this.files, 'view', view), loop, cel));
    }
    return this.cells.get(id);
  }

  call(id) {
    if (this.stack.length >= 32) throw new Error('AGI call stack full');
    this.stack.push({ id, ...this.logic(id), pc: this.scan[id] });
  }

  room(id) {
    const { v, f } = this, from = this.objects[0], edge = v[2];
    const x = edge === 2 ? 0 : edge === 4 && from.draw ? 160 - this.cel(from).w : from.x;
    const y = edge === 1 ? 167 : edge === 3 ? 37 : from.y;
    v[1] = v[0]; v[0] = id; v[16] = this.objects[0].view;
    v[2] = v[4] = v[5] = v[6] = v[9] = 0;
    f[5] = 1; f[2] = f[4] = 0;
    this.stack.length = 0;
    this.objects = objects(); this.controllers.clear();
    Object.assign(this.objects[0], { x, y, view: from.view });
    this.block = null; this.player = true; this.horizon = 36;
    this.lines.clear(); this.stopSound();
    this.scan.fill(0); this.dirty = true;
    this.call(0);
  }

  stopSound() {
    if (this.sound) this.f[this.sound.flag] = 1;
    this.sound = this.songs.top = null;
    this.songs.songs.clear();
  }

  key(code) {
    if (this.keys.length < 64) this.keys.push(code);
  }

  click(x, y, right = false) {
    if (this.dialog) return this.key(right ? 27 : 13);
    if (right) return this.key(27);
    if (!this.player || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const ego = this.objects[0];
    if (ego.draw) ego.target = { x: Math.floor(x / 2) - (this.cel(ego).w >> 1), y: Math.floor(y - this.top * 8) };
  }

  parse(text) {
    this.sentence = parse(text, this.dictionary);
    this.v[9] = this.sentence.unknown;
    this.f[2] = +(!!this.v[9] || !!this.sentence.groups.length); this.f[4] = 0;
  }

  input() {
    const { v, f } = this;
    this.anyKey = false; this.controllers.clear();
    v[19] = v[9] = f[2] = f[4] = 0;
    while (this.keys.length) {
      const code = this.keys.shift(), dir = directions.indexOf(code);
      v[19] = code; this.anyKey = true;
      if (this.bindings.has(code)) { this.controllers.add(this.bindings.get(code)); break; }
      if (dir > 0 && this.player) {
        this.objects[0].target = null;
        v[6] = v[6] === dir ? 0 : dir;
        break;
      }
      if (!this.accept) break;
      this.dirty = true;
      if (code === 13) {
        this.parse(this.command); this.last = this.command; this.command = ''; break;
      }
      if (code === 8) this.command = this.command.slice(0, -1);
      if (code >= 32 && code < 127 && this.command.length < Math.min(39, v[24])) this.command += String.fromCharCode(code);
    }
  }

  popup(text, fields = {}) {
    this.dialog = { text, ...fields };
    if (this.v[21] && !fields.kind) this.dialog.until = this.clock.now() + 500 * this.v[21];
    this.dirty = true;
  }

  handleDialog(now) {
    const box = this.dialog;
    if (now >= box.until) this.dialog = null;
    while (this.dialog && this.keys.length) {
      const key = this.keys.shift();
      if (key === 27) { this.dialog = null; break; }
      if (box.kind === 'save' || box.kind === 'restore') {
        if (key !== 13) continue;
        try {
          if (box.kind === 'save') { save(this); this.popup('Game saved.'); }
          else if (restore(this)) this.popup('Game restored.');
          else this.popup('No saved game found.');
        } catch { this.popup('Could not ' + box.kind + ' this game.'); }
        break;
      } else if (box.kind === 'menu') {
        const n = box.items.length;
        if (key === 13) {
          this.controllers.add(box.items[box.index].id); this.dialog = null;
        } else if ([0x4800, 0x4b00, 0x5000, 0x4d00].includes(key))
          box.index = (box.index + (key < 0x4d00 ? n - 1 : 1)) % n;
      } else if (box.kind === 'string' || box.kind === 'number') {
        if (key === 13) {
          if (box.kind === 'number') this.v[box.id] = Number(box.value) || 0;
          else this.strings[box.id] = box.value;
          this.dialog = null;
        } else if (key === 8) box.value = box.value.slice(0, -1);
        else if (key >= 32 && key < 127 && box.value.length < box.limit) box.value += String.fromCharCode(key);
      } else if (key === 13 || key === 32) this.dialog = null;
      this.dirty = true;
    }
    if (!this.dialog) this.dirty = true;
  }

  run() {
    if (this.done) return null;
    this.decodes = 0;
    const now = this.clock.now();
    if (this.sound && (now >= this.sound.end || !this.f[9])) this.stopSound();
    if (this.dialog) this.handleDialog(now);
    if (!this.dialog && (this.stack.length || now >= this.next)) {
      if (!this.stack.length) {
        this.input();
        const seconds = Math.floor((now - this.start) / 1000);
        this.v[11] = seconds % 60; this.v[12] = Math.floor(seconds / 60) % 60;
        this.v[13] = Math.floor(seconds / 3600) % 24; this.v[14] = Math.floor(seconds / 86400);
        this.call(0);
      }
      this.expensive = 0;
      const score = this.v[3], sound = this.f[9];
      execute(this);
      if (this.status && (this.v[3] !== score || this.f[9] !== sound)) this.dirty = true;
      if (!this.stack.length && !this.done) {
        this.f[5] = this.f[6] = this.f[11] = this.f[12] = 0;
        advance(this);
        this.next = now + Math.max(1, this.v[10]) * 50;
      }
    }
    if (this.dirty) { compose(this); this.dirty = false; }
    if (this.done) return null;
    return this.dialog ? 16 : Math.max(1, Math.ceil(this.next - now));
  }

  message(frame, n) {
    const text = frame.messages[n] ?? '';
    return text.replace(/%([vsgmow])(\d{1,3})(?:\|(\d{1,2}))?/g, (_, type, num, width) => {
      const i = Number(num);
      if (type === 'v') return String(this.v[i] ?? 0).padStart(Number(width) || 0, '0');
      if (type === 's') return this.strings[i] ?? '';
      if (type === 'w') return this.sentence?.words[i - 1] ?? '';
      if (type === 'o') return this.names[i] ?? '';
      return ((type === 'g' ? this.logic(0) : frame).messages[i] ?? '').slice(0, 256);
    }).slice(0, 1024);
  }

  action(frame, op, args) {
    const { v, f, rooms } = this, [a, b, c] = args;
    const msg = n => this.message(frame, n);
    if (op >= 33 && op <= 91 || op === 147 || op === 148) {
      actorAction(this, op, args);
      if ([34, 35, 36, 37, 38, 40, 41, 42, 43, 44, 47, 48, 54, 55, 56, 60, 147, 148].includes(op)) this.dirty = true;
      return;
    }
    switch (op) {
      case 1: if (v[a] < 255) v[a]++; break;
      case 2: if (v[a] > 0) v[a]--; break;
      case 3: v[a] = b; break;
      case 4: v[a] = v[b]; break;
      case 5: v[a] += b; break;
      case 6: v[a] += v[b]; break;
      case 7: v[a] -= b; break;
      case 8: v[a] -= v[b]; break;
      case 9: v[v[a]] = v[b]; break;
      case 10: v[a] = v[v[b]]; break;
      case 11: v[v[a]] = b; break;
      case 12: f[a] = 1; break;
      case 13: f[a] = 0; break;
      case 14: f[a] ^= 1; break;
      case 15: f[v[a]] = 1; break;
      case 16: f[v[a]] = 0; break;
      case 17: f[v[a]] ^= 1; break;
      case 18: case 19:
        if (++this.expensive > 16) throw new Error('AGI room loop');
        this.room(op === 18 ? a : v[a]); break;
      case 22: case 23: this.call(op === 22 ? a : v[a]); break;
      case 25: case 28:
        if (++this.expensive > 16) throw new Error('AGI picture loop');
        this.picture = drawPicture(readResource(this.files, 'pic', v[a]), op === 25 ? blank() : this.picture);
        this.dirty = true; break;
      case 26: this.textOnly = false; this.dirty = true; break;
      case 92: rooms[a] = 255; break;
      case 93: rooms[v[a]] = 255; break;
      case 94: rooms[a] = 0; break;
      case 95: rooms[a] = v[b]; break;
      case 96: rooms[v[a]] = v[b]; break;
      case 97: v[b] = rooms[v[a]]; break;
      case 99: {
        this.stopSound();
        if (!f[9]) { f[b] = 1; break; }
        f[b] = 0;
        this.sound = { flag: b, end: this.clock.now() + duration(readResource(this.files, 'snd', a)) };
        this.songs.top = { obj: 0, number: a, turn: 1, playing: true };
        this.songs.songs.set(0, this.songs.top);
        break;
      }
      case 100: this.stopSound(); break;
      case 101: case 102: case 151: case 152:
        this.popup(msg(op === 101 || op === 151 ? a : v[a])); break;
      case 103: case 104: {
        const [row, col, id] = op === 103 ? args : args.map(n => v[n]);
        if (row < 25 && col < 40) {
          this.lines.set(row * 40 + col, { row, col, text: msg(id), fg: this.fg, bg: this.bg });
          this.dirty = true;
        }
        break;
      }
      case 105: case 154:
        for (const [id, line] of this.lines)
          if (line.row >= a && line.row <= (op === 105 ? b || a : c)) this.lines.delete(id);
        this.dirty = true; break;
      case 106: case 107: this.lines.clear(); this.textOnly = op === 106; this.dirty = true; break;
      case 109: this.fg = a & 15; this.bg = b & 15; break;
      case 111: this.top = Math.min(4, a); this.inputRow = b; this.statusRow = c; this.dirty = true; break;
      case 112: case 113: this.status = op === 112; this.dirty = true; break;
      case 114: this.strings[a] = msg(b).slice(0, 40); break;
      case 115: this.popup(msg(b), { kind: 'string', id: a, value: '', limit: Math.min(40, args[4]) }); break;
      case 116: this.strings[b] = this.sentence?.words[a] ?? ''; break;
      case 117: this.parse(this.strings[a]); break;
      case 118: this.popup(msg(a), { kind: 'number', id: b, value: '', limit: 3 }); break;
      case 119: case 120: this.accept = op === 120; this.dirty = true; break;
      case 121: if (this.bindings.size < 256) this.bindings.set(a | b << 8, c); break;
      case 122: case 123: {
        if (++this.expensive > 64) throw new Error('AGI stamp loop');
        const [view, loop, cel, x, y, priority] = op === 122 ? args : args.map(n => v[n]);
        stamp(this.picture, this.cel({ view, loop, cel }), x, y, priority || priorityAt(y), true);
        this.dirty = true; break;
      }
      case 124: this.popup(this.names.filter((_, i) => rooms[i] === 255).join(', ') || 'Carrying nothing.'); break;
      case 125: case 126: {
        const kind = op === 125 ? 'save' : 'restore';
        if (!this.storage) this.popup('No storage connected.');
        else this.popup('Enter to ' + kind + ' the single slot. Esc cancels.', { kind });
        break;
      }
      case 128: this.restart(); break;
      case 129: case 162: {
        const view = op === 129 ? a : v[a], data = readResource(this.files, 'view', view);
        const at = word(data, 3), end = data.indexOf(0, at);
        const label = at && end > at ? String.fromCharCode(...data.subarray(at, Math.min(end, at + 400))) : 'View ' + view;
        this.popup(label, { cel: this.cel({ view, loop: 0, cel: 0 }) }); break;
      }
      case 130: v[c] = a + Math.floor(this.random() * (b - a + 1)); break;
      case 131: case 132: this.player = op === 132; break;
      case 134: this.done = true; break;
      case 136: this.popup('Paused'); break;
      case 137: case 138: this.command = op === 137 ? this.last : ''; this.dirty = true; break;
      case 141: this.popup('TAF AGI v2'); break;
      case 143: this.title = msg(a); break;
      case 145: this.scan[frame.id] = frame.pc; break;
      case 146: this.scan[frame.id] = 0; break;
      case 156: this.menu = msg(a); break;
      case 157: if (this.menus.length < 256) this.menus.push({ label: this.menu + ' ' + msg(a), id: b }); break;
      case 159: this.disabled.delete(a); break;
      case 160: this.disabled.add(a); break;
      case 161: {
        const items = this.menus.filter(item => !this.disabled.has(item.id));
        if (items.length) this.popup('', { kind: 'menu', items, index: 0 });
        break;
      }
      case 165: v[a] *= b; break;
      case 166: v[a] *= v[b]; break;
      case 167: v[a] /= b; break;
      case 168: v[a] /= v[b]; break;
      // Resource load/discard commands are implicit, hardware and diagnostics are optional.
      case 20: case 21: case 24: case 27: case 30: case 31: case 32: case 98: case 153:
      case 29: case 108: case 110: case 127: case 133: case 135: case 139: case 140: case 142:
      case 144: case 149: case 150: case 155: case 158: case 163: case 164: case 169: break;
      default: throw new Error('Unsupported AGI action ' + op + ' in logic ' + frame.id);
    }
  }

  restart() {
    this.stopSound();
    this.block = this.dialog = this.sentence = null;
    this.accept = this.status = this.textOnly = false;
    this.menu = '';
    const vm = new AgiEngine(this.files, this);
    vm.f[6] = 1; vm.surface.version = this.surface.version;
    Object.assign(this, vm);
  }
}
