// The 320x200 EGA or indexed VGA screen with its priority and control maps.
//
// Text is kept twice: as pixels in vis, and as a list of glyphs. bare is the same screen
// without the text pixels, and before dithering: each byte is a pair of colors, high and low. A client with real pixels shows vis. A terminal
// shows bare and prints the glyphs as characters, so text stays readable at 80x25.
export const W = 320, H = 200;

export const EGA = [
  [0, 0, 0], [0, 0, 170], [0, 170, 0], [0, 170, 170], [170, 0, 0], [170, 0, 170], [170, 85, 0], [170, 170, 170],
  [85, 85, 85], [85, 85, 255], [85, 255, 85], [85, 255, 255], [255, 85, 85], [255, 85, 255], [255, 255, 85], [255, 255, 255],
];

export function clip({ x, y, w, h }) {
  const left = Math.max(0, x), top = Math.max(0, y);
  return { x: left, y: top, w: Math.max(0, Math.min(W, x + w) - left), h: Math.max(0, Math.min(H, y + h) - top) };
}

export class Surface {
  vis = new Uint8Array(W * H);
  bare = new Uint8Array(W * H);
  pri = new Uint8Array(W * H);
  ctl = new Uint8Array(W * H);
  glyphs = [];
  caret = null;
  version = 0;
  #line = 0;
  get white() { return this.palette ? 255 : 15; }
  flat(c) { return this.palette ? c : c * 17; }

  #inside(g, r) {
    const x = g.x + g.w / 2, y = g.y + g.h / 2;
    return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
  }

  fill(rect, color, priority = -1, control = -1) {
    const r = clip(rect);
    this.version++;
    for (let y = r.y; y < r.y + r.h; y++) {
      const a = y * W + r.x, b = a + r.w;
      if (color >= 0) { this.vis.fill(color, a, b); this.bare.fill(this.flat(color), a, b); }
      if (priority >= 0) this.pri.fill(priority, a, b);
      if (control >= 0) this.ctl.fill(control, a, b);
    }
    if (color >= 0) this.glyphs = this.glyphs.filter(g => !this.#inside(g, r));
  }

  frame({ x, y, w, h }, color) {
    this.fill({ x, y, w, h: 1 }, color); this.fill({ x, y: y + h - 1, w, h: 1 }, color);
    this.fill({ x, y, w: 1, h }, color); this.fill({ x: x + w - 1, y, w: 1, h }, color);
  }

  line(x0, y0, x1, y1, color, priority, control) {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= n; i++)
      this.fill({ x: Math.round(x0 + (x1 - x0) * i / n), y: Math.round(y0 + (y1 - y0) * i / n), w: 1, h: 1 }, color, priority, control);
  }

  invert(rect, a, b) {
    const r = clip(rect);
    this.version++;
    for (const [map, a1, b1] of [[this.vis, a, b], [this.bare, this.flat(a), this.flat(b)]])
      for (let y = r.y; y < r.y + r.h; y++)
        for (let i = y * W + r.x, end = i + r.w; i < end; i++)
          map[i] = map[i] === a1 ? b1 : map[i] === b1 ? a1 : map[i];
    for (const g of this.glyphs) if (this.#inside(g, r)) g.fg = g.fg === a ? b : g.fg === b ? a : g.fg;
  }

  save(rect) {
    const r = clip(rect), n = r.w * r.h;
    const saved = { rect: r, glyphs: this.glyphs.filter(g => this.#inside(g, r)).map(g => ({ ...g })) };
    for (const name of ['vis', 'bare', 'pri', 'ctl']) {
      const copy = saved[name] = new Uint8Array(n);
      for (let y = 0; y < r.h; y++) copy.set(this[name].subarray((r.y + y) * W + r.x, (r.y + y) * W + r.x + r.w), y * r.w);
    }
    return saved;
  }

  restore(saved) {
    const { rect: r } = saved;
    this.version++;
    for (const name of ['vis', 'bare', 'pri', 'ctl'])
      for (let y = 0; y < r.h; y++) this[name].set(saved[name].subarray(y * r.w, y * r.w + r.w), (r.y + y) * W + r.x);
    this.glyphs = this.glyphs.filter(g => !this.#inside(g, r)).concat(saved.glyphs.map(g => ({ ...g })));
  }

  /** Draw a sprite. It shows wherever its priority is at least the background's. */
  cel(cel, x, y, priority) {
    this.version++;
    for (let j = Math.max(0, -y); j < cel.h && y + j < H; j++)
      for (let i = Math.max(0, -x); i < cel.w && x + i < W; i++) {
        const c = cel.px[j * cel.w + i], at = (y + j) * W + x + i;
        if (c === cel.clear || priority >= 0 && this.pri[at] > priority) continue;
        this.vis[at] = c; this.bare[at] = this.flat(c);
        if (priority >= 0) this.pri[at] = priority;
      }
  }

  /** One line of text. Bytes in text are character codes. */
  text(text, x, y, font, color, { gray = false, align = 0, styles } = {}) {
    const line = ++this.#line, first = x;
    let index = 0, total = 0;
    if (styles) total = styles.reduce((n, glyph) => n + glyph.w, 0);
    else for (const ch of text) total += font.get(ch.charCodeAt(0)).w;
    this.version++;
    for (const ch of text) {
      if (styles) { font = styles[index].font; color = styles[index].ink; }
      const code = ch.charCodeAt(0), g = font.get(code);
      // Fonts use the low codes for gauges and logos, which have no character to print.
      const picture = code < 32 && (code < 24 || code > 27);
      for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w; i++) {
        const px = x + i, py = y + j;
        if (g.bit(i, j) && !(gray && px + py & 1) && px >= 0 && px < W && py >= 0 && py < H) { this.vis[py * W + px] = color; if (picture) this.bare[py * W + px] = this.flat(color); }
      }
      if (!picture) this.glyphs.push({ x, y, w: g.w, h: font.height, ch, fg: gray ? 8 : color, line, index, first, total, count: text.length, align });
      index++;
      x += g.w;
    }
    return x;
  }
}
