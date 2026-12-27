// The SCI kernel: what game scripts can ask the interpreter to do.
import { W, H, clip } from './surface.js';
import { laterKernel } from './later-kernel.js';
import { scaleCel, scaledCel } from './scaling.js';
import { signed } from './vm.js';

const RAD = Math.PI / 180;
export const BANDS = { top: 42, bottom: 190 };
export function priorityAt(y, bands = BANDS) {
  if (Array.isArray(bands)) return bands.reduce((n, boundary) => n + (y >= boundary), 0);
  return y < bands.top ? 0 : Math.max(0, Math.min(14, 1 + Math.floor((y - bands.top) * 14 / (bands.bottom - bands.top))));
}
// Signal bits on every animated object.
const STOP_UPD = 1, START_UPD = 2, NO_UPD = 4, HIDE = 8, FIX_PRI = 0x10, KEEP = 0x20, FORCE = 0x40, REMOVED = 0x80,
  FROZEN = 0x100, BLOCKED = 0x400, FIX_LOOP = 0x800, IGNORE = 0x4000, DISPOSE = 0x8000;

export function createKernel(e) {
  const { vm, surface: s, ui, songs, parser } = e, { heap } = vm;
  const text = (a, i) => e.text(a, i);
  const list = l => {
    const out = [];
    for (let n = l && heap.r16(l), i = 0; n && i < 4096; n = heap.r16(n + 2), i++) out.push(n);
    return out;
  };
  const values = l => list(l).map(n => heap.r16(n + 6));
  const hunk = value => { if (e.hunk.size >= 1023) throw Error('SCI handle table full'); do e.nextHunk = e.nextHunk % 0x3ff + 1; while (e.hunk.has(e.nextHunk)); e.hunk.set(e.nextHunk, value); return e.nextHunk; };

  // ---- sprites ----
  const celOf = o => {
    const view = e.view(vm.get(o, 'view'));
    if (!view) return null;
    if (vm.get(o, 'loop') >= view.length) vm.set(o, 'loop', 0);
    const loop = view[vm.get(o, 'loop')];
    if (vm.get(o, 'cel') >= loop.length) vm.set(o, 'cel', 0);
    return scaledCel(vm, o, loop[vm.get(o, 'cel')]);
  };
  const place = (o, cel) => {
    const left = vm.gets(o, 'x') + cel.dx - (cel.w >> 1), bottom = vm.gets(o, 'y') - vm.gets(o, 'z') + cel.dy + 1;
    return { x: left, y: bottom - cel.h, w: cel.w, h: cel.h };
  };
  const setRect = (o, prefix, r) => {
    vm.set(o, prefix + 'Top', r.y); vm.set(o, prefix + 'Left', r.x); vm.set(o, prefix + 'Bottom', r.y + r.h); vm.set(o, prefix + 'Right', r.x + r.w);
  };
  const getRect = (o, prefix) => {
    const y = vm.gets(o, prefix + 'Top'), x = vm.gets(o, prefix + 'Left');
    return { x, y, w: vm.gets(o, prefix + 'Right') - x, h: vm.gets(o, prefix + 'Bottom') - y };
  };
  function baseSetter(o) {
    const cel = celOf(o);
    if (!cel) return;
    const r = place(o, cel), step = vm.gets(o, 'yStep');
    setRect(o, 'br', { ...r, y: r.y + r.h - step, h: step });
  }
  const erase = objects => {
    for (const o of objects.toReversed()) {
      const handle = vm.get(o, 'underBits');
      if (!handle) continue;
      const saved = e.hunk.get(handle);
      if (saved?.vis) s.restore(saved);
      e.hunk.delete(handle);
      vm.set(o, 'underBits', 0);
    }
  };
  const byDepth = objects => objects.map((o, i) => ({ o, i, y: vm.gets(o, 'y'), z: vm.gets(o, 'z') }))
    .sort((a, b) => a.y - b.y || a.z - b.z || a.i - b.i).map(x => x.o);
  const priorityOf = o => {
    if (vm.get(o, 'signal') & FIX_PRI) return vm.get(o, 'priority');
    const p = priorityAt(vm.gets(o, 'y'), e.bands);
    vm.set(o, 'priority', p);
    return p;
  };

  function* animate(cast, cycle) {
    const invalid = e.picNotValid;
    if (cast && cycle) for (const o of values(cast))
      if (vm.isObject(o) && !(vm.get(o, 'signal') & FROZEN)) yield* vm.invoke(o, 'doit');
    if (cast) {
      const objects = values(cast).filter(o => vm.isObject(o));
      // A view that stopped updating is left on screen, along with any text drawn over it,
      // until some still view changes. Then everything is lifted off and drawn again.
      const bits = o => vm.get(o, 'signal');
      const still = o => bits(o) & NO_UPD && !(bits(o) & (FORCE | START_UPD));
      const changed = o => bits(o) & NO_UPD ? bits(o) & (FORCE | START_UPD) || !(bits(o) & HIDE) !== !(bits(o) & REMOVED) : bits(o) & STOP_UPD;
      const all = !!invalid || e.drawn.some(o => !objects.includes(o) && vm.isObject(o)) || objects.some(changed);
      const redraw = all ? objects : objects.filter(o => !still(o));
      const live = o => vm.isObject(o) && redraw.includes(o) || !objects.includes(o) && vm.isObject(o);
      ui.lift();
      erase(e.drawn.filter(live));
      erase(redraw);
      const drawn = e.drawn = e.drawn.filter(o => !live(o) && vm.isObject(o));
      const settled = o => +!(bits(o) & STOP_UPD || still(o));
      for (const o of byDepth(redraw).sort((a, b) => settled(a) - settled(b))) {
        let signal = bits(o);
        const cel = celOf(o);
        if (cel) {
          const r = place(o, cel), priority = priorityOf(o);
          setRect(o, 'ns', r);
          if (signal & HIDE) signal |= REMOVED;
          else {
            signal &= ~REMOVED;
            if (!(signal & KEEP)) { vm.set(o, 'underBits', hunk(s.save({ ...r, y: r.y + ui.pic.y }))); drawn.push(o); }
            if (r.y >= 0) s.cel(cel, r.x, r.y + ui.pic.y, priority); // sprites never cover the status line
            else if (cel.h + r.y > 0) s.cel({ ...cel, h: cel.h + r.y, px: cel.px.subarray(-r.y * cel.w) }, r.x, ui.pic.y, priority);
            if (vm.has(o, 'lsTop')) setRect(o, 'ls', r);
          }
        }
        if (signal & STOP_UPD) signal = signal & ~STOP_UPD | NO_UPD;
        else if (signal & START_UPD) signal &= ~(START_UPD | NO_UPD);
        vm.set(o, 'signal', signal & ~FORCE);
      }
      ui.drop();
      for (const o of objects.toReversed())
        if (vm.isObject(o) && vm.get(o, 'signal') & DISPOSE) yield* vm.invoke(o, 'delete');
    }
    if (invalid) { e.picNotValid = 0; yield* e.reveal(); }
  }

  function drawPic(number, style = -1, clear = 1, daypart = 0) {
    ui.lift();
    erase(e.drawn.filter(o => vm.isObject(o)));
    e.drawn = [];
    e.beginPicture(signed(style));
    e.picture(number, clear, daypart);
    ui.drop();
    e.picNotValid = 1;
  }

  // ---- movement ----
  const onControl = (map, r) => {
    r = clip({ ...r, y: r.y + ui.pic.y });
    const m = map & 4 ? s.ctl : map & 2 ? s.pri : s.vis;
    let bits = 0;
    for (let y = r.y; y < r.y + r.h; y++) for (let i = y * W + r.x, end = i + r.w; i < end; i++) bits |= 1 << m[i];
    return bits & 0xffff;
  };
  const touches = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  function blocker(o, cast) {
    const r = getRect(o, 'br'), signal = vm.get(o, 'signal');
    const bits = onControl(4, r) & vm.get(o, 'illegalBits');
    if (bits) return bits;
    if (cast && !(signal & (IGNORE | REMOVED))) for (const other of values(cast))
      if (other !== o && vm.isObject(other) && !(vm.get(other, 'signal') & (IGNORE | REMOVED | DISPOSE)) && touches(r, getRect(other, 'br'))) return other;
    return 0;
  }

  // Bresenham over whole steps. The longer axis (in steps) always moves a full step.
  function initBresen(mover, scale = 1) {
    const client = vm.get(mover, 'client');
    const DX = vm.gets(mover, 'x') - vm.gets(client, 'x'), DY = vm.gets(mover, 'y') - vm.gets(client, 'y');
    const sx = vm.gets(client, 'xStep') * scale, sy = vm.gets(client, 'yStep') * scale;
    let ax = Math.abs(DX), ay = Math.abs(DY);
    const xAxis = !sy ? 1 : !sx ? 0 : +(ax * sy >= ay * sx);
    const far = xAxis ? ax : ay, near = xAxis ? ay : ax, step = xAxis ? sx : sy;
    const whole = far ? Math.floor(near * step / far) : 0;
    let part = far ? near * step - whole * far : 0, of = far;
    while (of > 8000) { part /= 2; of /= 2; } // keep the products inside 16 bits
    part = Math.round(part); of = Math.round(of);
    const put = (n, v) => vm.set(mover, n, v);
    put('dx', Math.sign(DX) * (xAxis ? sx : whole));
    put('dy', Math.sign(DY) * (xAxis ? whole : sy));
    put('b-xAxis', xAxis); put('b-i1', 2 * part); put('b-i2', 2 * part - 2 * of); put('b-di', 2 * part - of);
    put('b-incr', Math.sign(xAxis ? DY : DX));
  }
  function* doBresen(mover) {
    const client = vm.get(mover, 'client');
    vm.set(client, 'signal', vm.get(client, 'signal') & ~BLOCKED);
    // Some games count moveSpeed cycles in their scripts, others leave it to us.
    const count = vm.get(mover, 'b-moveCnt');
    if (e.moveCount.mover === mover && count === e.moveCount.value + 1) e.scriptCounts = true;
    if (!e.scriptCounts && e.dialect !== 'sci11') {
      const next = count + 1 > vm.get(client, 'moveSpeed') ? 0 : count + 1;
      vm.set(mover, 'b-moveCnt', next);
      e.moveCount = { mover, value: next };
      if (next) return vm.acc;
    } else e.moveCount = { mover, value: count };

    const names = ['b-di', 'b-i1', 'b-i2', 'dx', 'dy', 'b-incr', 'b-xAxis'], before = names.map(n => vm.get(mover, n));
    const x0 = vm.gets(client, 'x'), y0 = vm.gets(client, 'y'), tx = vm.gets(mover, 'x'), ty = vm.gets(mover, 'y');
    const dx = vm.gets(mover, 'dx'), dy = vm.gets(mover, 'dy'), xAxis = vm.get(mover, 'b-xAxis');
    let x = x0, y = y0, di = vm.gets(mover, 'b-di');
    if ((xAxis ? Math.abs(tx - x) <= Math.abs(dx) : Math.abs(ty - y) <= Math.abs(dy))) { x = tx; y = ty; }
    else {
      x += dx; y += dy;
      if (di < 0) di += vm.gets(mover, 'b-i1');
      else { di += vm.gets(mover, 'b-i2'); if (xAxis) y += vm.gets(mover, 'b-incr'); else x += vm.gets(mover, 'b-incr'); }
      vm.set(mover, 'b-di', di);
    }
    if (['sci1', 'sci11'].includes(e.dialect)) {
      vm.set(mover, 'xLast', x0);
      vm.set(mover, 'yLast', y0);
    }
    vm.set(client, 'x', x); vm.set(client, 'y', y);
    const cant = e.dialect !== 'sci0' && vm.sel('cantBeHere') >= 0;
    const result = yield* vm.invoke(client, cant ? 'cantBeHere' : 'canBeHere');
    if (cant ? !result : result) {
      if (x === tx && y === ty && ['sci1', 'sci11'].includes(e.dialect) && vm.method(mover, vm.sel('moveDone')))
        yield* vm.invoke(mover, 'moveDone');
      return 1;
    }
    vm.set(client, 'x', x0); vm.set(client, 'y', y0);
    names.forEach((n, i) => vm.set(mover, n, before[i]));
    baseSetter(client);
    vm.set(client, 'signal', vm.get(client, 'signal') | BLOCKED);
    return 0;
  }

  // ---- strings ----
  function format(args) {
    const dest = args[0];
    let i = 2, template;
    if (args[1] < 1000) template = text(args[1], args[i++]); else template = heap.string(args[1]);
    const out = template.replace(/%([-=]?)(0?)(\d*)([a-zA-Z%])/g, (all, align, zero, width, kind) => {
      if (kind === '%') return '%';
      let v = args[i++] ?? 0;
      if (kind === 'd') v = String(signed(v));
      else if (kind === 'u') v = String(v);
      else if (kind === 'x') v = v.toString(16);
      else if (kind === 'c') v = String.fromCharCode(v & 255);
      else if (kind === 's') v = v < 1000 ? text(v, args[i++] ?? 0) : heap.string(v);
      else return all;
      const w = +width || 0;
      if (kind === 's' && w && !align && v.length > w) return v;
      return align === '-' ? v.padEnd(w) : align === '=' ? v.padStart(w + v.length >> 1).padEnd(w) : v.padStart(w, zero ? '0' : ' ');
    });
    heap.put(dest, out);
    return dest;
  }

  const node = (prev, next, key, value) => {
    const n = heap.alloc(8);
    if (!n) throw new Error('Out of heap space for lists.');
    heap.w16(n, prev); heap.w16(n + 2, next); heap.w16(n + 4, key); heap.w16(n + 6, value);
    return n;
  };
  const unlink = (l, n) => {
    const prev = heap.r16(n), next = heap.r16(n + 2);
    if (prev) heap.w16(prev + 2, next); else heap.w16(l, next);
    if (next) heap.w16(next, prev); else heap.w16(l + 2, prev);
    heap.release(n);
  };
  const findKey = (l, key) => list(l).find(n => heap.r16(n + 4) === key) ?? 0;

  function display(args) {
    let i = 1, content;
    if (args[0] < 1000) content = text(args[0], args[i++]); else content = heap.string(args[0]);
    const p = ui.port;
    let x = p.cx, y = p.cy, align = 0, fg = p.fg, bg = -1, gray = false, font = p.font, width = -1, save = false;
    while (i < args.length) switch (args[i++]) {
      case 100: x = signed(args[i++]); y = signed(args[i++]); break;
      case 101: align = signed(args[i++]); break;
      case 102: fg = args[i++] & s.white; break;
      case 103: bg = signed(args[i++]); break;
      case 104: gray = !!args[i++]; break;
      case 105: font = args[i++]; break;
      case 106: width = signed(args[i++]); break;
      case 107: save = true; break;
      case 108: { const saved = e.hunk.get(args[i]); if (saved?.vis) s.restore(saved); e.hunk.delete(args[i]); return 0; }
      default: break;
    }
    const size = ui.size(content, font, width);
    const w = width > 0 ? width : size.w;
    if (x + w > p.w) x = Math.max(0, p.w - w);
    if (y + size.h > p.h) y = Math.max(0, p.h - size.h);
    const r = { x: x + p.x, y: y + p.y, w, h: size.h };
    const handle = save ? hunk(s.save(r)) : undefined;
    if (bg >= 0) s.fill(r, bg & s.white);
    ui.box(content, r.x, r.y, w, font, fg, { align, gray, max: width });
    p.cx = x + size.w; p.cy = y;
    return handle;
  }

  function graph(args) {
    const [sub, ...a] = args, v = a.map(signed), rect = () => ({ x: v[1] + ui.port.x, y: v[0] + ui.port.y, w: v[3] - v[1], h: v[2] - v[0] });
    switch (sub) {
      case 2: return s.white + 1;
      case 4: s.line(v[1] + ui.port.x, v[0] + ui.port.y, v[3] + ui.port.x, v[2] + ui.port.y, v[4] & s.white, v[5] ?? -1, v[6] ?? -1); return;
      case 7: return hunk(s.save(rect()));
      case 8: { const saved = e.hunk.get(a[0]); if (saved?.vis) s.restore(saved); e.hunk.delete(a[0]); return; }
      case 9: s.fill(rect(), ui.port.bg); return;
      case 10: s.fill(rect(), ui.port.fg); return;
      case 11: s.fill(rect(), v[4] & 1 ? v[5] & s.white : -1, v[4] & 2 ? v[6] ?? -1 : -1, v[4] & 4 ? v[7] ?? -1 : -1); return;
      case 12: e.showMap = { 2: 'pri', 4: 'ctl' }[a[4]] ?? 'vis'; s.version++; return;
      case 14: e.bands = { top: v[0], bottom: v[1] }; return;
      default: return;
    }
  }

  function* getEvent([mask, event]) {
    if (!e.events.some(ev => ev.type & mask)) yield* e.pollPause();
    if (!(mask & 0x8000)) while (e.events.length && !(e.events[0].type & mask) && e.events[0].type === 2) e.events.shift();
    const at = e.events.findIndex(ev => ev.type & mask);
    const ev = at < 0 ? null : e.events[at];
    if (ev && !(mask & 0x8000)) e.events.splice(at, 1);
    vm.set(event, 'type', ev?.type ?? 0); vm.set(event, 'message', ev?.message ?? 0); vm.set(event, 'modifiers', ev?.modifiers ?? 0);
    vm.set(event, 'x', ev?.x ?? e.mouse.x); vm.set(event, 'y', ev?.y ?? e.mouse.y);
    return +!!ev;
  }

  const DIRS = { 0x4800: 1, 0x4900: 2, 0x4d00: 3, 0x5100: 4, 0x5000: 5, 0x4f00: 6, 0x4b00: 7, 0x4700: 8, 0x4c00: 0 };
  const move = (event, sign) => { vm.set(event, 'x', vm.gets(event, 'x') + sign * ui.port.x); vm.set(event, 'y', vm.gets(event, 'y') + sign * ui.port.y); };
  const degrees = (dx, dy) => (Math.round(Math.atan2(dx, -dy) / RAD) + 360) % 360;
  const trig = (fn, divide) => ([angle, factor]) => {
    const v = fn(signed(angle) * RAD), f = signed(factor);
    return divide ? Math.abs(v) < 1e-9 ? 0 : Math.trunc(f / v) : Math.trunc(f * v + Math.sign(f * v) * 1e-9);
  };
  const nothing = () => undefined;

  const sound = ([sub, arg, ...more], n) => {
    const now = e.ticks();
    switch (sub) {
      case 0: songs.start(arg); return;
      case 1: songs.play(arg, now); return;
      case 3: songs.dispose(arg); return;
      case 4: if (n > 1) songs.enabled = +!!arg; return songs.enabled;
      case 5: songs.stop(arg); return;
      case 6: { const was = +songs.paused; songs.paused = n > 1 ? !!arg : true; return was; }
      case 7: songs.paused = false; return;
      case 8: { const was = songs.volume; if (n > 1) songs.volume = arg & 15; return was; }
      case 9: songs.update(arg); return;
      case 10: { const song = songs.songs.get(arg); if (song?.playing) song.fade = 120; return; }
      case 11: return 1;
      case 12: for (const song of songs.songs.values()) if (song.playing) songs.finish(song); return;
      default: return;
    }
  };

  const K = {
    0x00: ([type, number]) => (type & 0x7f) === 5 ? hunk({ size: number }) : 0x400, // resources load on demand
    0x01: ([type, number]) => { if ((type & 0x7f) === 5) e.hunk.delete(number); },
    0x02: ([script, index = 0]) => vm.export(script, index),
    0x03: ([script]) => vm.dispose(script),
    0x04: ([obj]) => vm.clone(obj),
    0x05: ([obj]) => vm.disposeClone(obj),
    0x06: ([obj]) => +vm.isObject(obj),
    0x07: ([obj, selector]) => +(vm.field(obj, selector) >= 0 || !!vm.method(obj, selector)),
    0x08: args => drawPic(...args),
    0x09: ([map]) => { e.showMap = map === 2 ? 'pri' : map === 4 ? 'ctl' : 'vis'; s.version++; },
    0x0a: args => { const was = e.picNotValid; if (args.length) e.picNotValid = args[0]; return was; },
    0x0b: ([cast = 0, cycle = 0]) => animate(cast, cycle),
    0x0c: ([cast]) => { for (const o of values(cast)) { const cel = celOf(o); if (cel) setRect(o, 'ns', place(o, cel)); } },
    0x0d: ([obj]) => e.view(vm.get(obj, 'view'))?.length ?? 0,
    0x0e: ([obj]) => { const v = e.view(vm.get(obj, 'view')); return v ? (v[vm.get(obj, 'loop')] ?? v[0]).length : 0; },
    0x0f: ([view, loop, cel]) => e.cel(view, loop, cel)?.w ?? 0,
    0x10: ([view, loop, cel]) => e.cel(view, loop, cel)?.h ?? 0,
    0x11: ([view, loop, cel, x, y, priority = 0xffff, sx, sy]) => {
      let c = e.cel(view, loop, cel);
      if (sy !== undefined && sx && e.dialect === 'sci11') c = scaleCel(c, sx, sy);
      if (c) s.cel(c, signed(x) + ui.port.x, signed(y) + ui.port.y, signed(priority));
    },
    0x12: ([cast, ...extra]) => {
      ui.lift();
      if (extra.length === 6) {
        const [loop, index, x, y, priority, control] = extra.map(signed);
        const c = e.cel(cast, loop, index);
        if (c) {
          const left = ui.pic.x + x + c.dx - (c.w >> 1), top = ui.pic.y + y + c.dy - c.h + 1;
          const depth = priority < 0 ? priorityAt(y, e.bands) : priority;
          s.cel(c, left, top, depth);
          if (control >= 0) s.fill({ x: left, y: top, w: c.w, h: c.h }, -1, -1, control);
        }
      } else for (const o of byDepth(values(cast))) {
        const cel = celOf(o);
        if (!cel) continue;
        const r = place(o, cel);
        const depth = vm.gets(o, 'priority') < 0 ? priorityAt(vm.gets(o, 'y'), e.bands) : priorityOf(o);
        s.cel(cel, r.x + ui.pic.x, r.y + ui.pic.y, depth);
      }
      ui.drop();
    },
    0x13: args => {
      const [top, left, bottom, right] = args.map(signed);
      const bounds = args.length >= 13 ? args.slice(4, 8).map(signed) : undefined;
      const [title, type, priority = -1, fg = 0, bg = s.white] = args.slice(bounds ? 8 : 4);
      return ui.open(top, left, bottom, right, title ? text(title) : '', type, signed(priority), fg, bg, bounds);
    },
    0x14: () => ui.port.id,
    0x15: args => {
      if (args.length < 6) { ui.port = ui.ports.get(args[0]) ?? ui.wm; return; }
      const [top, left, bottom, right, y, x] = args.map(signed);
      if (bottom > top && right > left && y >= 0 && y < H) {
        Object.assign(ui.pic, { x, y, w: right - left, h: bottom - top });
        e.graphics.top = y;
        if (args.length > 6) e.bands = { top: 42, bottom: bottom - top };
      }
    },
    0x16: ([port]) => ui.close(port),
    0x17: ([control]) => ui.draw(control),
    0x18: ([control]) => ui.hilite(control),
    0x19: ([control, event]) => ui.edit(control, event),
    0x1a: ([dest, source, font, max = 0]) => {
      const size = ui.size(source ? text(source) : '', font, signed(max) < 0 ? 0 : max || 192);
      [0, 0, size.h, size.w].forEach((v, i) => heap.w16(dest + 2 * i, v));
    },
    0x1b: display,
    0x1c: getEvent,
    0x1d: ([event]) => move(event, -1),
    0x1e: ([event]) => move(event, 1),
    0x1f: ([event]) => {
      const dir = vm.get(event, 'type') === 4 ? DIRS[vm.get(event, 'message')] : undefined;
      if (dir !== undefined) { vm.set(event, 'type', 0x40); vm.set(event, 'message', dir); }
      return event;
    },
    0x20: ([on]) => { ui.menuOn = !!on; if (on) ui.drawBar(); else ui.status(null); },
    0x21: ([event]) => ui.select(event),
    0x22: ([title, content]) => ui.addMenu(text(title), text(content)),
    0x23: ([line, fg = 0, bg = s.white]) => ui.status(line ? text(line) : null, fg, bg),
    0x24: function* ([line, event]) {
      const r = parser.parse(heap.string(line));
      vm.set(event, 'claimed', +!r.ok);
      if (r.ok) { e.parsed = event; return 1; }
      const game = vm.export(0, 0);
      if (r.bad) { heap.put(e.scratch, r.bad); yield* vm.invoke(game, 'wordFail', e.scratch, line); }
      else yield* vm.invoke(game, 'syntaxFail', line);
      return 0;
    },
    0x25: ([spec]) => +e.said(spec),
    0x26: ([regions]) => {
      parser.synonyms.clear();
      for (const region of values(regions)) for (const [from, to] of vm.scripts.get(vm.get(region, 'number'))?.synonyms ?? []) parser.synonyms.set(from, to);
    },
    0x27: () => +(e.mouse.present || e.virtualMouse === true),
    0x28: ([cursor, visible]) => { e.cursor = visible === 0 ? null : cursor; },
    0x29: ([name, mode = 0]) => e.files.open(heap.string(name), mode),
    0x2a: ([handle, data]) => { e.files.write(handle, heap.string(data), true); },
    0x2b: ([dest, max, handle]) => { const line = e.files.line(handle, max); heap.put(dest, line ?? ''); return line === null ? 0 : dest; },
    0x2c: ([handle]) => e.files.close(handle),
    0x2d: ([game, slot, description, version]) => e.save(heap.string(game), slot, heap.string(description), version ? heap.string(version) : ''),
    0x2e: ([game, slot, version]) => e.restore(heap.string(game), slot, version ? heap.string(version) : ''),
    0x2f: () => e.restart(),
    0x30: args => { const was = e.restarting; if (args.length) e.restarting = 0; return was; },
    0x31: args => sound(args, args.length),
    0x32: () => heap.alloc(4),
    0x33: ([l]) => { for (const n of list(l)) heap.release(n); heap.release(l); },
    0x34: ([value, key]) => node(0, 0, key, value),
    0x35: ([l]) => l && heap.r16(l),
    0x36: ([l]) => l && heap.r16(l + 2),
    0x37: ([l]) => +(!l || !heap.r16(l)),
    0x38: ([n]) => n && heap.r16(n + 2),
    0x39: ([n]) => n && heap.r16(n),
    0x3a: ([n]) => n && heap.r16(n + 6),
    0x3b: ([l, after, n]) => {
      const next = heap.r16(after + 2);
      heap.w16(n, after); heap.w16(n + 2, next); heap.w16(after + 2, n);
      if (next) heap.w16(next, n); else heap.w16(l + 2, n);
      return n;
    },
    0x3c: ([l, n]) => { const first = heap.r16(l); heap.w16(n, 0); heap.w16(n + 2, first); heap.w16(l, n); if (first) heap.w16(first, n); else heap.w16(l + 2, n); },
    0x3d: ([l, n]) => { const last = heap.r16(l + 2); heap.w16(n, last); heap.w16(n + 2, 0); heap.w16(l + 2, n); if (last) heap.w16(last + 2, n); else heap.w16(l, n); },
    0x3e: ([l, key]) => findKey(l, key),
    0x3f: ([l, key]) => { const n = l && findKey(l, key); if (n) unlink(l, n); return +!!n; },
    0x40: ([a, b]) => { const lo = signed(a), hi = signed(b); return lo + Math.floor(e.random() * (Math.max(0, hi - lo) + 1)); },
    0x41: ([v]) => Math.abs(signed(v)),
    0x42: ([v]) => Math.floor(Math.sqrt(Math.abs(signed(v)))),
    0x43: ([x1, y1, x2, y2]) => degrees(signed(x2) - signed(x1), signed(y2) - signed(y1)),
    0x44: ([x1, y1, x2, y2, angle = 0]) => {
      const dy = (signed(y2) - signed(y1)) / Math.max(0.01, Math.cos(signed(angle) * RAD));
      return Math.floor(Math.hypot(signed(x2) - signed(x1), dy));
    },
    0x45: ([ticks]) => e.wait(ticks),
    0x46: ([kind]) => {
      if (!kind) return e.clockTick();
      const d = e.clock.date();
      if (e.dialect !== 'sci0' && kind === 2) return d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1;
      if (e.dialect !== 'sci0' && kind === 3) return (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
      return (d.getHours() % 12 || 12) << 12 | d.getMinutes() << 6 | d.getSeconds();
    },
    0x47: ([a]) => a + heap.string(a).length,
    0x48: ([a, b]) => { heap.put(a, heap.string(a) + heap.string(b)); return a; },
    0x49: ([a, b, n = 65535]) => { const x = heap.string(a, n), y = heap.string(b, n); return x === y ? 0 : x < y ? -1 : 1; },
    0x4a: ([a]) => heap.string(a).length,
    0x4b: ([a, b, n]) => {
      const max = n === undefined ? 65535 : signed(n);
      if (max < 0) for (let i = 0; i < -max; i++) heap.w8(a + i, heap.r8(b + i)); // a plain copy
      else { const t = heap.string(b, max); if (t.length < max) heap.put(a, t); else for (let i = 0; i < t.length; i++) heap.w8(a + i, t.charCodeAt(i)); }
      return a;
    },
    0x4c: format,
    0x4d: ([resource, index, dest]) => { heap.put(dest, text(resource, index)); return dest; },
    0x4e: ([a]) => { const t = heap.string(a).trim(); return (t[0] === '$' ? parseInt(t.slice(1), 16) : parseInt(t, 10)) || 0; },
    0x4f: ([obj]) => baseSetter(obj),
    0x50: ([obj, angle]) => {
      if (vm.get(obj, 'signal') & FIX_LOOP) return;
      const a = angle % 360, loops = e.view(vm.get(obj, 'view'))?.length ?? 0;
      const loop = a > 314 || a < 45 ? 3 : a < 135 ? 0 : a < 225 ? 2 : 1;
      if (loop < loops && (loops >= 4 || loop < 2)) vm.set(obj, 'loop', loop);
    },
    0x51: ([obj, cast = 0]) => e.dialect !== 'sci0' && vm.sel('cantBeHere') >= 0 ? blocker(obj, cast) : +!blocker(obj, cast),
    0x52: args => {
      const [map, x, y, x2, y2] = args.length % 2 ? args : [4, ...args];
      return onControl(map, { x: signed(x), y: signed(y), w: x2 === undefined ? 1 : signed(x2) - signed(x), h: y2 === undefined ? 1 : signed(y2) - signed(y) });
    },
    0x53: ([mover, scale = 1]) => initBresen(mover, scale),
    0x54: ([mover]) => doBresen(mover),
    0x55: ([avoider]) => doAvoider(avoider),
    0x56: ([mover, DX, DY, gravity]) => setJump(mover, signed(DX), signed(DY), signed(gravity)),
    0x57: nothing, 0x58: nothing, 0x59: nothing, 0x5a: nothing, 0x5b: nothing,
    0x5c: ([kind]) => [heap.available, heap.largest, 0x7fff, 0x7fff, 0x7fff][kind] ?? 0,
    0x5d: nothing, 0x5e: nothing,
    0x5f: ([id, what]) => { const it = ui.item(id); return it ? { 109: it.said, 110: it.address ?? 0, 111: it.key, 112: +it.enabled, 113: it.value }[what] ?? 0 : 0; },
    0x60: args => {
      const it = ui.item(args[0]);
      if (it) for (let i = 1; i + 1 < args.length + 1 && args[i] !== undefined; i += 2) {
        const [what, v] = [args[i], args[i + 1]];
        if (what === 109) it.said = v;
        else if (what === 110) { it.text = text(v); it.address = v; }
        else if (what === 111) { it.key = v; it.hint = v < 32 ? 'Ctrl-' + String.fromCharCode(v + 64) : v < 256 ? String.fromCharCode(v) : v >= 0x3b00 && v <= 0x4400 ? 'F' + ((v >> 8) - 0x3a) : ''; }
        else if (what === 112) it.enabled = !!v;
        else if (what === 113) it.value = v;
      }
    },
    0x61: ([game, names, slots]) => {
      const saves = e.saves(heap.string(game)).slice(0, 20);
      saves.forEach((save, i) => { heap.put(names + 36 * i, save.description.slice(0, 35)); heap.w16(slots + 2 * i, save.slot); });
      heap.w8(names + 36 * saves.length, 0);
      return saves.length;
    },
    0x62: ([a]) => { heap.put(a, 'C:\\GAME'); return a; },
    0x63: () => 1,
    0x64: () => 1,
    0x65: ([y]) => priorityAt(signed(y), e.bands),
    0x66: ([a, i, v]) => { const was = heap.r8(a + signed(i)); if (v !== undefined) heap.w8(a + signed(i), v); return was; },
    0x67: ([sub, a, b]) => { if (sub === 0 && b) { heap.put(b, 'C:'); return b; } if (sub === 1 && a) { heap.put(a, 'C:'); return a; } return sub === 2 ? 1 : 0; },
    0x68: () => e.saveDir,
    0x69: ([game, slot, version]) => +e.saves(heap.string(game)).some(x => x.slot === slot && (!version || x.version === heap.string(version))),
    0x6a: ([times, direction = 1]) => e.shake(times, direction),
    0x6b: nothing,
    0x6c: trig(Math.sin), 0x6d: trig(Math.cos), 0x6e: trig(Math.sin, true), 0x6f: trig(Math.cos, true),
    0x70: graph,
    0x71: () => 0,
  };

  // Try the straight direction, then turn 45 degrees at a time until something is free.
  function* doAvoider(avoider) {
    const client = vm.get(avoider, 'client'), mover = client && vm.get(client, 'mover');
    if (!mover) return 0xffff;
    if (yield* doBresen(mover)) return 0xffff;
    if (!(vm.get(client, 'signal') & BLOCKED)) return 0xffff;
    const x = vm.gets(client, 'x'), y = vm.gets(client, 'y'), sx = vm.gets(client, 'xStep'), sy = vm.gets(client, 'yStep');
    const want = degrees(vm.gets(mover, 'x') - x, vm.gets(mover, 'y') - y), at = Math.round(want / 45);
    for (const turn of [1, -1, 2, -2, 3, -3]) {
      const angle = (at + turn + 8) % 8 * 45;
      vm.set(client, 'x', x + Math.round(Math.sin(angle * RAD)) * sx);
      vm.set(client, 'y', y - Math.round(Math.cos(angle * RAD)) * sy);
      if (yield* vm.invoke(client, 'canBeHere')) return angle;
    }
    vm.set(client, 'x', x); vm.set(client, 'y', y);
    baseSetter(client);
    return 0xffff;
  }

  // Choose a launch speed that lands DX, DY away under this gravity (y grows downward).
  function setJump(mover, DX, DY, g) {
    if (!g) return;
    let best = null;
    for (let vy = 0; vy >= -60; vy--) {
      // height after n cycles: vy n + g n(n+1)/2
      const disc = (vy + g / 2) ** 2 + 2 * g * DY;
      if (disc < 0) continue;
      const n = Math.max(1, Math.round((-(vy + g / 2) + Math.sqrt(disc)) / g)), vx = Math.round(DX / n);
      const miss = Math.abs(vx * n - DX) * 2 + Math.abs(vy * n + g * n * (n + 1) / 2 - DY) + (Math.abs(vx) > Math.abs(vy) ? 3 : 0) + n / 4;
      if (!best || miss < best.miss) best = { vx, vy, miss };
    }
    if (best) { vm.set(mover, 'xStep', best.vx); vm.set(mover, 'yStep', best.vy); }
  }

  vm.kernel = e.dialect && e.dialect !== 'sci0' ? laterKernel(e, K, hunk, values) : Object.assign([], K);
  return { animate, priorityAt };
}
