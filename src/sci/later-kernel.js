// SCI01 and SCI1 use a compacted table and multiplex file and sound calls.
// Preserve the original SCI0 dispatch table for older games.
import { avoidPath, mergePoly } from './path.js';
import { TYPES } from './resources.js';
import { signed, GameError } from './vm.js';
import { Messages } from './messages.js';
import { Digital } from './digital.js';

// Earlier DOS cursors are two 16x16 bitplanes and a hotspot. Keep the
// transparent value outside the three ink choices, including in VGA games.
function maskCursor(e, [id, visible, x, y]) {
  if (y !== undefined) e.moveMouse(signed(x), signed(y));
  e.cursor = null;
  e.surface.version++;
  if (visible === 0 || id === 65535) return;
  const b = e.resources.get('cursor', id);
  if (!b || b.length < 68) return;
  const word = i => b[i] | b[i + 1] << 8;
  const gray = e.palette?.kernel([5,128,128,128]) ?? 8;
  const clear = gray === 254 ? 253 : 254, white = e.surface.white;
  const colors = [0, white, clear, e.dialect === 'sci01' ? white : gray];
  const px = new Uint8Array(256);
  for (let row = 0; row < 16; row++) {
    const a = word(4 + 2 * row), second = word(36 + 2 * row);
    for (let col = 0; col < 16; col++) {
      const bit = 0x8000 >> col;
      px[row * 16 + col] = colors[(a & bit ? 2 : 0) + (second & bit ? 1 : 0)];
    }
  }
  const flags = e.dialect === 'sci01' || word(0) > 15 || word(2) > 15;
  const hot = b[3] ? 8 : 0;
  e.cursor = { cel: { w:16, h:16, px, clear }, x: flags ? hot : word(0), y: flags ? hot : word(2) };
  e.cursorHidden = false;
}

function cursor(e, args) {
  const [a, b, c, x, y] = args.map(signed);
  if (args.length === 1) {
    if (a === -2) e.mouse.zone = null;
    else if (a >= 0) e.cursorHidden = !a;
  } else if (args.length === 2) e.moveMouse(a, b);
  else if (args.length === 4) {
    if (a <= c && b <= x) e.mouse.zone = { top: a, left: b, bottom: c, right: x };
  } else if ([3, 5, 9].includes(args.length)) {
    const cel = e.cel(a, b, c);
    if (cel) e.cursor = { cel, x: x ?? (cel.w >> 1) - cel.dx, y: y ?? (cel.h >> 1) - cel.dy };
    e.cursorHidden = false;
  }
  e.surface.version++;
}

function memory(heap, [op, a, b, n]) {
  switch (op) {
    case 1: case 2: {
      const addr = heap.alloc(a);
      if (!addr && op === 1) throw new GameError('SCI heap exhausted in Memory');
      return addr;
    }
    case 3: heap.release(a); break;
    case 4: heap.bytes.copyWithin(a, b, b + n); return a;
    case 5: return heap.r16(a);
    case 6: heap.w16(a, b); break;
  }
  return 0;
}

function doSound(e, classic, [op, obj, ...args]) {
  if (e.dialect === 'sci01' && e.vm.sel('nodePtr') < 0)
    return classic(obj === undefined ? [op] : [op, obj, ...args]);
  const early = ['sci01', 'early'].includes(e.resources.era);
  const fn = (early ? [8, 4, 2, 11, 9, 0, 3, 1, 5, 6, 10, 9] :
    [8, 4, 2, 11, null, 6, 0, 3, 1, 5, 6, 10, null, null, null, null, null, 9, null, null, 9])[op];
  if (fn === 6) {
    const song = e.songs.songs.get(obj);
    if (song && args.length) { song.paused = !!args[0]; return; }
    return classic([6, args[0] ?? obj]);
  }
  if (fn != null) return classic(obj === undefined ? [fn] : [fn, obj, ...args]);
  if (!early) {
    if (op === 4) return 1;
    if (op >= 14 && op <= 16) {
      const song = e.songs.songs.get(obj);
      e.vm.set(obj, ['vol', 'priority', 'loop'][op - 14], args[0]);
      if (song && op === 14) song.volume = Math.min(127, args[0]) / 127;
      if (song) e.songs.update(obj);
    }
  }
  return 0;
}

function fileIO(e, K, [op, ...args]) {
  const { heap } = e.vm, [a, b, n] = args;
  switch (op) {
    case 0: return K[0x29](args) || 65535;
    case 1: return K[0x2c](args);
    case 2: {
      const data = e.files.read(a, n);
      for (let i = 0; i < data.length; i++) heap.w8(b + i, data.charCodeAt(i));
      return data.length;
    }
    case 3: {
      let data = '';
      for (let i = 0; i < n; i++) data += String.fromCharCode(heap.r8(b + i));
      return e.files.write(a, data);
    }
    case 5: return K[0x2b](args);
    case 6: return e.files.write(a, heap.string(b));
    case 7: return e.files.seek(a, signed(b), n);
    case 10: return +e.files.exists(heap.string(a));
    default: return 0;
  }
}

export function laterKernel(e, K, hunk, values) {
  const { vm, resources, songs } = e, { heap } = vm;
  const sci11 = e.dialect === 'sci11', sci01 = e.dialect === 'sci01';
  const table = Object.assign([], K);
  table.splice(0x29, 4);
  e.messages = new Messages(e);
  const digital = songs.digital = new Digital(resources);
  const split = ([dest, source, sep]) => {
    heap.put(dest, heap.string(source).split(/[%#][A-Z]/).join(sep ? heap.string(sep) : ''));
    return dest;
  };
  if (sci11) table[0x26] = () => 0;
  const viewCursor = sci11 || resources.era === 'late' && !resources.list('cursor').length;
  table[0x28] = args => viewCursor ? cursor(e, args) : maskCursor(e, args);
  table[0x2d] = args => doSound(e, K[0x31], args);
  table[0x51] = ([op]) => +(op === 0 || op === 4 || op === 5);
  table[0x6f] = args => e.palette?.kernel(args, hunk) ?? 0;
  table[0x70] = ([op, addr, size]) => {
    if (!op) e.segment = heap.bytes.slice(addr, addr + Math.min(256, size || heap.string(addr).length + 1));
    if (op === 1 && e.segment) heap.bytes.set(e.segment.subarray(0, 65536 - addr), addr);
    return addr;
  };
  if (sci11) table[0x71] = args => e.palette?.vary(args) ?? 0;
  else if (resources.era === 'late') table[0x71] = ([x, y]) => e.moveMouse(signed(x), signed(y));
  table[0x72] = args => memory(heap, args);
  table[0x74] = args => fileIO(e, K, args);
  table[0x75] = args => digital.audio(args, e.ticks());
  table[0x76] = args => digital.sync(vm, args);
  table[0x77] = args => avoidPath(e, args, values);
  if (sci01) { table[0x78] = split; return table; }
  table[0x78] = function* ([source, dest, order]) {
    const items = [];
    for (const value of values(vm.get(source, 'elements')))
      items.push({ value, key: signed(yield* vm.invoke(order, 'doit', value)) });
    let list = vm.get(dest, 'elements');
    if (!list) { list = table[0x2e]([]); vm.set(dest, 'elements', list); }
    for (const { value } of items.sort((a, b) => a.key - b.key))
      table[0x39]([list, table[0x30]([value, value])]);
    vm.set(dest, 'size', items.length);
    return items.length;
  };
  table[0x79] = ([x1, y1, x2, y2]) => Math.round(Math.atan2(signed(y2)-signed(y1), signed(x2)-signed(x1)) * 180 / Math.PI + 360) % 360;
  table[0x7a] = () => 1; // Resource cache retains data for the session.
  table[0x7b] = split;
  table[0x7c] = args => sci11 ? e.messages.kernel(args) : e.messages.get(args);
  table[0x7d] = ([v, l, c, y, x]) => {
    const cel = e.cel(v, l, c);
    return +(!cel || x >= cel.w || y >= cel.h || cel.px[y * cel.w + x] === cel.clear);
  };
  table[0x7e] = args => mergePoly(e, args, values);
  table[0x7f] = ([type, id]) => +resources.has(TYPES[type & 127], id);
  table[0x80] = ([view]) => e.palette?.merge(e.view(view)?.palette);
  table[0x81] = colors => { e.ui.colors = colors; };
  table[0x82] = fonts => { e.ui.textFonts = fonts; };
  table[0x86] = () => +e.vga;
  table[0x87] = ([ptr]) => { e.quitText = heap.string(ptr); };
  table[0x88] = () => 0;
  return table;
}
