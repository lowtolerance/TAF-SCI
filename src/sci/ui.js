// Ports, windows, controls, menus and text layout: everything drawn on top of the picture.
import { W, H } from './surface.js';

export class Ui {
  constructor(engine) {
    this.e = engine;
    this.heap = engine.vm.heap;
    this.s = engine.surface;
    this.fonts = new Map();
    this.menus = [];
    this.menuOn = false;
    // Two built-in ports: the whole screen below the menu bar, and the picture.
    const port = () => ({ id: this.heap.alloc(4), x: 0, y: 10, w: W, h: H - 10, cx: 0, cy: 0, fg: 0, bg: this.s.white, font: 0 });
    this.wm = port();
    this.pic = port();
    this.ports = new Map([[this.wm.id, this.wm], [this.pic.id, this.pic]]);
    this.windows = []; // bottom to top
    this.port = this.pic;
  }

  font(number) {
    if (!this.fonts.has(number)) {
      const list = this.e.resources.list('font');
      if (!list.length) throw new Error('The game has no fonts.');
      this.fonts.set(number, this.e.readFont(list.includes(number) ? number : list[0]));
    }
    return this.fonts.get(number);
  }

  // ---- text ----
  width(text, font) { let n = 0; for (const c of text) n += font.get(c.charCodeAt(0)).w; return n; }
  wrap(text, font, max) {
    const lines = [];
    for (const paragraph of text.split(/\r\n|\r|\n/)) {
      let rest = paragraph;
      while (max > 0 && this.width(rest, font) > max) {
        let n = 1;
        while (n < rest.length && this.width(rest.slice(0, n + 1), font) <= max) n++;
        const space = rest.lastIndexOf(' ', n);
        const cut = space > 0 ? space : n;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(space > 0 ? cut + 1 : cut);
      }
      lines.push(rest);
    }
    return lines;
  }
  // SCI1.1 embeds switches into message strings. Wrap the visible glyphs
  // together so a color change does not split a word or a terminal line.
  #styled(text, number, color, max) {
    if (this.e.dialect !== 'sci11' || !text.includes('|')) return;
    const initial = this.font(number), rows = [];
    let font = initial, ink = color, row = [], width = 0, space = -1;
    function finish(count = row.length, gap = 0) {
      const styles = row.slice(0, count);
      rows.push({ styles, text: styles.map(c => c.ch).join(''),
        height: styles.reduce((h, c) => Math.max(h, c.font.height), initial.height),
        width: styles.reduce((w, c) => w + c.w, 0) });
      row = row.slice(count + gap);
      width = row.reduce((w, c) => w + c.w, 0);
      space = -1;
    }
    for (const [ch, kind, index] of text.matchAll(/\|([cf])(\d*)\||\|r\||\r\n|[\s\S]/g)) {
      if (kind === 'c') { ink = index === '' ? color : this.colors?.[+index] ?? ink; continue; }
      if (kind === 'f') {
        if (index === '') font = initial;
        else if (this.textFonts?.[+index] !== undefined) font = this.font(this.textFonts[+index]);
        continue;
      }
      if (ch === '|r|') continue;
      if (ch[0] === '\r' || ch === '\n') { finish(); continue; }
      const w = font.get(ch.charCodeAt(0)).w;
      if (max > 0 && width + w > max && row.length) {
        if (ch === ' ') { finish(); continue; }
        if (space > 0) finish(space, 1);
        if (width + w > max && row.length) finish();
      }
      if (ch === ' ') space = row.length;
      row.push({ ch, font, ink, w });
      width += w;
    }
    finish();
    return rows;
  }
  size(text, fontNumber, max) {
    if (!text) return { w: 0, h: 0 };
    const styled = this.#styled(text, fontNumber, 0, max);
    if (styled) return styled.reduce(({w,h}, line) => ({ w: Math.max(w, line.width), h: h + line.height }), { w:0, h:0 });
    const font = this.font(fontNumber), lines = this.wrap(text, font, max);
    return { w: Math.max(...lines.map(l => this.width(l, font))), h: lines.length * font.height };
  }
  /** Draw wrapped text at a screen position. align: 0 left, 1 center, -1 right. */
  box(text, x, y, w, fontNumber, color, { align = 0, gray = false, max = w } = {}) {
    const font = this.font(fontNumber);
    const styled = this.#styled(text, fontNumber, color, max);
    if (styled) {
      for (const line of styled) {
        const left = align === 1 ? x + (w - line.width >> 1) : align === -1 ? x + w - line.width : x;
        this.s.text(line.text, left, y, font, color, { gray, align, styles: line.styles });
        y += line.height;
      }
      return;
    }
    for (const line of this.wrap(text, font, max)) {
      const lw = this.width(line, font);
      this.s.text(line, align === 1 ? x + (w - lw >> 1) : align === -1 ? x + w - lw : x, y, font, color, { gray, align });
      y += font.height;
    }
  }

  // ---- windows ----
  // The picture is animated underneath open windows, so they are lifted off and put back.
  lift() {
    for (const w of this.windows.toReversed()) { w.over = this.s.save(w.outer); if (w.under) this.s.restore(w.under); }
  }
  drop() {
    for (const w of this.windows) { w.under = this.s.save(w.outer); this.s.restore(w.over); w.over = null; }
  }

  open(top, left, bottom, right, title, type, priority, fg, bg, bounds) {
    let x = left + this.wm.x, y = top + this.wm.y;
    const w = right - left, h = bottom - top;
    const frame = !(type & 2) && !(type & 0x80) && type !== 8, bar = type & 4 ? 10 : 0;
    x = Math.max(1, Math.min(x, W - w - 2)); y = Math.max(bar + 1, Math.min(y, H - h - 2));
    let outer = frame ? { x: x - 1, y: y - 1 - bar, w: w + 3, h: h + 3 + bar } : { x, y: y - bar, w, h: h + bar };
    if (bounds) {
      const [t, l, b, r] = bounds;
      if (r > l && b > t) outer = { x: l + this.wm.x, y: t + this.wm.y, w: r - l, h: b - t };
    }
    const win = { id: this.heap.alloc(4), x, y, w, h, cx: 0, cy: 0, fg: fg & this.s.white, bg: bg & this.s.white, font: 0, outer, under: this.s.save(outer) };
    if (!win.id) win.id = this.wm.id;
    const pri = priority < 0 ? -1 : priority & 15;
    if (!(type & 0x80) && type !== 8) {
      if (frame) {
        if (!(type & 1)) {
          this.s.fill({ x: x + 1, y: y + h + 1, w: w + 1, h: 1 }, 0, pri);
          this.s.fill({ x: x + w + 1, y: y - bar, w: 1, h: h + bar + 2 }, 0, pri);
        }
        this.s.frame({ x: x - 1, y: y - 1 - bar, w: w + 2, h: h + 2 + bar }, 0);
      }
      if (bar) {
        this.s.fill({ x, y: y - bar, w, h: bar }, 8, pri);
        if (frame) this.s.fill({ x, y: y - 1, w, h: 1 }, 0, pri);
        this.box(title, x, y - bar + 1, w, 0, this.s.white, { align: 1, max: 0 });
      }
      this.s.fill({ x, y, w, h }, type & 1 ? -1 : win.bg, pri);
    }
    this.windows.push(win);
    this.ports.set(win.id, win);
    this.port = win;
    return win.id;
  }
  close(id) {
    const i = this.windows.findIndex(w => w.id === id);
    if (i < 0) return;
    const above = this.windows.splice(i + 1);
    for (const w of above.toReversed()) { w.over = this.s.save(w.outer); this.s.restore(w.under); }
    const win = this.windows.pop();
    this.s.restore(win.under);
    for (const w of above) { w.under = this.s.save(w.outer); this.s.restore(w.over); this.windows.push(w); }
    this.ports.delete(id);
    this.heap.release(id);
    this.s.caret = null;
    this.port = this.windows.at(-1) ?? this.pic;
  }

  // ---- controls ----
  control(o) {
    const { vm } = this.e, get = n => vm.gets(o, n);
    const x = get('nsLeft') + this.port.x, y = get('nsTop') + this.port.y;
    return { type: vm.get(o, 'type'), state: vm.get(o, 'state'), x, y, w: get('nsRight') - get('nsLeft'), h: get('nsBottom') - get('nsTop'),
      font: vm.get(o, 'font'), text: vm.get(o, 'text') };
  }
  grow(r, n) { return { x: r.x - n, y: r.y - n, w: r.w + 2 * n, h: r.h + 2 * n }; }

  draw(o, caretOn = false) {
    const { vm, surface: s } = this.e, c = this.control(o), { fg, bg } = this.port;
    const on = c.state & 1, selected = c.state & 8;
    const text = c.type !== 6 && c.text ? this.e.text(c.text) : '';
    if (c.type === 1) {
      s.fill(this.grow(c, 1), bg);
      if (on) s.frame(this.grow(c, 1), fg);
      const lines = this.size(text, c.font, 0);
      this.box(text, c.x, c.y + Math.max(0, c.h - lines.h + 1 >> 1), c.w, c.font, fg, { align: 1, gray: !on, max: 0 });
      if (selected) s.frame(c, fg);
    } else if (c.type === 2) {
      s.fill(this.grow(c, 1), bg);
      this.box(text, c.x, c.y, c.w, c.font, fg, { align: vm.gets(o, 'mode') });
      if (selected) s.frame(this.grow(c, 1), fg);
    } else if (c.type === 3) {
      s.fill(this.grow(c, 1), bg);
      s.frame(this.grow(c, 1), fg);
      this.box(text, c.x, c.y, c.w, c.font, fg, { max: 0 });
      s.caret = null;
      if (caretOn) {
        const font = this.font(c.font), at = this.width(text.slice(0, vm.get(o, 'cursor')), font);
        s.fill({ x: c.x + at, y: c.y + font.height - 1, w: 4, h: 1 }, fg);
        s.caret = { x: c.x, y: c.y + font.height / 2, chars: vm.get(o, 'cursor') };
      }
    } else if (c.type === 4) {
      const cel = this.e.cel(vm.get(o, 'view'), vm.get(o, 'loop'), vm.get(o, 'cel'));
      if (cel) s.cel(cel, c.x, c.y, -1);
      if (selected) s.frame(c, fg);
    } else if (c.type === 6) {
      s.fill(this.grow(c, 1), bg);
      s.frame(this.grow(c, 1), fg);
      const step = vm.get(o, 'x'), font = this.font(c.font), cursor = vm.get(o, 'cursor');
      s.fill({ x: c.x, y: c.y + 9, w: c.w, h: 1 }, fg);
      s.fill({ x: c.x, y: c.y + c.h - 10, w: c.w, h: 1 }, fg);
      this.box('\x18', c.x, c.y + 1, c.w, 0, fg, { align: 1, max: 0 });
      this.box('\x19', c.x, c.y + c.h - 9, c.w, 0, fg, { align: 1, max: 0 });
      let at = vm.get(o, 'lsTop');
      for (let y = c.y + 10; y + font.height <= c.y + c.h - 10 && this.heap.r8(at); y += font.height, at += step) {
        this.box(this.heap.string(at, step), c.x + 1, y, c.w, c.font, fg, { max: 0 });
        if (at === cursor) s.invert({ x: c.x, y, w: c.w, h: font.height }, fg, bg);
      }
    }
  }
  hilite(o) {
    const c = this.control(o);
    this.s.invert(c.type === 1 ? c : this.grow(c, 1), this.port.fg, this.port.bg);
  }

  /** The kernel's line editor. */
  edit(o, event) {
    const { vm } = this.e;
    if (!o || vm.get(o, 'type') !== 3) return;
    const at = vm.get(o, 'text'), max = vm.get(o, 'max');
    let text = this.heap.string(at), cursor = Math.min(vm.get(o, 'cursor'), text.length);
    if (event && vm.get(event, 'type') === 4) {
      const key = vm.get(event, 'message');
      if (key === 8) { if (cursor) { text = text.slice(0, cursor - 1) + text.slice(cursor); cursor--; } }
      else if (key === 0x5300) text = text.slice(0, cursor) + text.slice(cursor + 1);
      else if (key === 3) { text = ''; cursor = 0; }
      else if (key === 0x4700) cursor = 0;
      else if (key === 0x4f00) cursor = text.length;
      else if (key === 0x4b00) cursor = Math.max(0, cursor - 1);
      else if (key === 0x4d00) cursor = Math.min(text.length, cursor + 1);
      else if (key >= 32 && key < 256 && text.length < max) {
        const next = text.slice(0, cursor) + String.fromCharCode(key) + text.slice(cursor);
        if (this.width(next, this.font(vm.get(o, 'font'))) <= this.control(o).w + 8) { text = next; cursor++; }
      } else if (this.s.caret) return;
      this.heap.put(at, text);
      vm.set(o, 'cursor', cursor);
    } else if (event && this.s.caret) return; // nothing happened: do not redraw every tick
    this.draw(o, !!event);
  }

  // ---- menus and status line ----
  status(text, fg = 0, bg = this.s.white) {
    this.s.fill({ x: 0, y: 0, w: W, h: 10 }, text === null ? 0 : bg);
    if (text) this.box(text, 0, 1, W, 0, fg, { max: 0 });
  }
  addMenu(title, content) {
    const items = content.split(':').map(raw => {
      const [label, rest = ''] = raw.split('`');
      const item = { text: label, key: 0, hint: '', enabled: true, said: 0, value: 0 };
      if (/^-+!/.test(label)) return { ...item, text: '', separator: true, enabled: false };
      const m = /^(#\d|\^.|@.|.)/.exec(rest)?.[0];
      if (m) Object.assign(item, this.shortcut(m));
      const value = /=(\d+)$/.exec(rest.slice(m?.length ?? 0));
      if (value) item.value = +value[1];
      return item;
    });
    this.menus.push({ title, items });
  }
  shortcut(m) {
    if (m.length === 2 && m[0] === '#') { const n = +m[1] || 10; return { key: 0x3a00 + (n << 8), hint: 'F' + n }; }
    if (m.length === 2 && m[0] === '^') return { key: m.toUpperCase().charCodeAt(1) & 31, hint: 'Ctrl-' + m[1].toUpperCase() };
    if (m.length === 2 && m[0] === '@') return { key: ALT[m[1].toLowerCase()] ?? 0, hint: 'Alt-' + m[1].toUpperCase() };
    return { key: m.charCodeAt(0), hint: m };
  }
  item(id) { return this.menus[(id >> 8) - 1]?.items[(id & 255) - 1]; }
  titles() { let x = 7; const font = this.font(0); return this.menus.map(m => { const w = this.width(m.title, font), r = { x, w }; x += w; return r; }); }
  drawBar(open = -1) {
    this.s.fill({ x: 0, y: 0, w: W, h: 10 }, this.s.white);
    this.titles().forEach((t, i) => {
      // The first menu is Sierra's logo character, which may be missing from a font.
      this.box(this.menus[i].title, t.x, 1, t.w, 0, 0, { max: 0 });
      if (i === open) this.s.invert({ x: t.x, y: 1, w: t.w, h: 8 }, 0, this.s.white);
    });
  }

  /** Shortcut keys, typed commands, or the pull-down menus. Returns menu << 8 | item. */
  *select(event) {
    const { vm } = this.e, type = vm.get(event, 'type'), key = vm.get(event, 'message');
    if (vm.get(event, 'claimed')) return 0;
    const pick = (m, i) => { vm.set(event, 'claimed', 1); return m + 1 << 8 | i + 1; };
    for (const [m, menu] of this.menus.entries()) for (const [i, item] of menu.items.entries()) {
      if (!item.enabled) continue;
      if (type === 4 && item.key && item.key === key) return pick(m, i);
      if (type === 0x80 && item.said && this.e.said(item.said)) return pick(m, i);
    }
    if (type !== 4 || key !== 27 || !this.menus.length) return 0;

    vm.set(event, 'claimed', 1);
    const bar = this.s.save({ x: 0, y: 0, w: W, h: 10 });
    let m = 0, i = -1, chosen = 0;
    const first = () => this.menus[m].items.findIndex(x => x.enabled);
    i = first();
    for (let done = false; !done;) {
      this.drawBar(m);
      const under = this.pull(m, i);
      const ev = yield* this.e.waitKey();
      this.s.restore(under);
      const { items } = this.menus[m], move = d => { for (let n = 0; n < items.length; n++) { i = (i + d + items.length) % items.length; if (items[i].enabled) return; } };
      if (ev === 27) done = true;
      else if (ev === 13) { if (i >= 0) { chosen = m + 1 << 8 | i + 1; } done = true; }
      else if (ev === 0x4b00 || ev === 0x4d00) { m = (m + (ev === 0x4d00 ? 1 : -1) + this.menus.length) % this.menus.length; i = first(); }
      else if (ev === 0x4800) move(-1);
      else if (ev === 0x5000) move(1);
    }
    this.s.restore(bar);
    return chosen;
  }
  pull(m, current) {
    const font = this.font(0), { items } = this.menus[m], row = font.height;
    const label = Math.max(...items.map(x => this.width(x.text, font))), hint = Math.max(...items.map(x => this.width(x.hint, font)));
    const w = label + hint + 24, x = Math.min(this.titles()[m].x, W - w - 2), h = items.length * row + 2;
    const outer = { x: x - 1, y: 9, w: w + 3, h: h + 3 }, under = this.s.save(outer);
    this.s.fill({ x, y: 10, w: w + 2, h: h + 2 }, 0);
    this.s.fill({ x, y: 10, w, h }, this.s.white);
    this.s.frame({ x: x - 1, y: 9, w: w + 2, h: h + 2 }, 0);
    items.forEach((it, i) => {
      const y = 11 + i * row;
      if (it.separator) return this.s.fill({ x, y: y + (row >> 1), w, h: 1 }, 8);
      this.box(it.text, x + 6, y, w, 0, 0, { max: 0, gray: !it.enabled });
      this.box(it.hint, x + 6, y, w - 12, 0, 0, { align: -1, max: 0, gray: !it.enabled });
      if (i === current) this.s.invert({ x, y, w, h: row }, 0, this.s.white);
    });
    return under;
  }
}

export const ALT = Object.fromEntries([['q', 'qwertyuiop', 0x10], ['a', 'asdfghjkl', 0x1e], ['z', 'zxcvbnm', 0x2c]]
  .flatMap(([, keys, base]) => [...keys].map((k, i) => [k, base + i << 8])));
