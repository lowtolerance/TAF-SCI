// Show the 320x200 screen on a TAF cell grid. A cell has only two colors, so for each one we
// pick the two colors and the block character that best match its pixels. Colors are never
// averaged, which keeps edges and outlines sharp. The game's text is printed on top as real
// characters, so 80x25 is enough to read and play.
import { EGA, W, H } from '../sci/surface.js';
import { rgb } from '@lowtolerance/taf/term/screen';
import { decodeCP437 } from '@lowtolerance/taf/term/cp437';

// 0-15 are the EGA colors. After them, one flat shade for each pair the games dither with.
const SHADES = [...EGA], PAIR = new Uint8Array(256);
const linear = v => (v / 255) ** 2.2;
for (let a = 0; a < 16; a++) {
  PAIR[a * 17] = a;
  for (let b = a + 1; b < 16; b++) {
    PAIR[a * 16 + b] = PAIR[b * 16 + a] = SHADES.length;
    SHADES.push(EGA[a].map((v, i) => Math.round(((linear(v) + linear(EGA[b][i])) / 2) ** (1 / 2.2) * 255)));
  }
}
const N = SHADES.length;
export const COLORS = SHADES.map(c => rgb(...c));
const HALVES = Array(N); // shade -> the two EGA colors in it
for (let a = 0; a < 16; a++) for (let b = a; b < 16; b++) HALVES[PAIR[a * 16 + b]] = [a, b];
const toLab = c => { // Oklab, where distance matches what the eye sees
  const [r, g, b] = c.map(linear);
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.026 * l + 0.7828 * m - 0.8087 * s];
};
const LAB = SHADES.map(toLab);
const FAR = new Float32Array(N * N);
for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) FAR[i * N + j] = Math.hypot(...LAB[i].map((v, k) => v - LAB[j][k]));

// Characters by which parts take the foreground color: bit 0 top left, then across, then down.
const QUADRANTS = " ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█";
const SEXTANTS = Array.from({ length: 64 }, (_, k) => k === 0 ? ' ' : k === 63 ? '█' : k === 21 ? '▌' : k === 42 ? '▐' :
  String.fromCodePoint(0x1fb00 + k - 1 - (k > 21) - (k > 42)));
const ALL = n => Array.from({ length: n }, (_, k) => k);
const SHAPES = {
  half: { down: 2, chars: QUADRANTS, masks: [0, 3, 5, 10, 12, 15] }, // in every font, and in CP437
  quadrant: { down: 2, chars: QUADRANTS, masks: ALL(16) },
  sextant: { down: 3, chars: SEXTANTS, masks: ALL(64) },
};
export const BLOCKS = Object.keys(SHAPES);
const LOW = ' ☺☻♥♦♣♠•◘○◙♂♀♪♫☼►◄↕‼¶§▬↨↑↓→←∟↔▲▼';
const glyph = ch => ch < ' ' ? LOW[ch.charCodeAt(0)] : decodeCP437(Uint8Array.of(ch.charCodeAt(0)));

/** The largest 4:3-ish area that fits, centered. */
export function layout(cols, rows) {
  const w = Math.min(cols, Math.round(rows * 3.4)), h = Math.min(rows, Math.max(1, Math.round(cols / 2.9)));
  return { x: cols - w >> 1, y: rows - h >> 1, w, h };
}

const classic = { pair: PAIR, lab: LAB, colors: COLORS, distance: (i, j) => FAR[i * N + j] };
function indexed(palette, exact) {
  const lab = palette.map(toLab);
  const pair = new Uint8Array(256);
  const diff = (a, b) => Math.sqrt((a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2);
  if (exact) {
    for (let i = 0; i < 256; i++) {
      let best = Infinity;
      for (let j = 0; j < 16; j++) {
        const d = diff(lab[i], LAB[j]);
        if (d < best) { pair[i] = j; best = d; }
      }
    }
    return { ...classic, pair };
  }
  // Only measure color pairs sharing a cell, even when a palette cycles.
  const cache = new Float32Array(65536);
  for (let i = 0; i < 256; i++) pair[i] = i;
  return { pair, lab, colors: palette.map(c => rgb(...c)), distance(i, j) {
    if (i === j) return 0;
    const k = i * 256 + j;
    return cache[k] || (cache[k] = diff(lab[i], lab[j]));
  } };
}

export class CellRenderer {
  #palette;
  #profile = classic;
  #exact;
  #key = '';
  #cells = [];
  #last = new Uint8Array(W * H);

  #resize(w, h, down, key) {
    if (this.#key === key) return;
    this.#key = key;
    const edges = (n, of) => Array.from({ length: n + 1 }, (_, i) => Math.round(i * of / n));
    this.xs = edges(w * 2, W); this.ys = edges(h * down, H);
    this.#cells = [];
  }

  /** The most frequent color in a block, for the background behind text. */
  #common(map, x0, x1, y0, y1) {
    const counts = new Uint16Array(256);
    let best = 0;
    for (let y = y0; y < Math.max(y1, y0 + 1); y++) for (let x = x0; x < Math.max(x1, x0 + 1); x++) {
      const c = this.#profile.pair[map[y * W + x]];
      if (++counts[c] > counts[best]) best = c;
    }
    return best;
  }

  // Drawn outlines are one dark pixel wide. Give them more say, or scaling loses them.
  #weight(map, x, y) {
    const i = y * W + x, light = this.#profile.lab[this.#profile.pair[map[i]]][0] + 0.12;
    const across = x > 0 && x < W - 1 && this.#profile.lab[this.#profile.pair[map[i - 1]]][0] > light && this.#profile.lab[this.#profile.pair[map[i + 1]]][0] > light;
    const upright = y > 0 && y < H - 1 && this.#profile.lab[this.#profile.pair[map[i - W]]][0] > light && this.#profile.lab[this.#profile.pair[map[i + W]]][0] > light;
    return across || upright ? 1.7 : 1;
  }

  #cell(map, cx, cy, { down, chars, masks }, exact) {
    const parts = 2 * down, sums = Array.from({ length: parts }, () => new Map()), total = new Map();
    for (let j = 0; j < down; j++) for (let i = 0; i < 2; i++) {
      const x0 = Math.min(W - 1, this.xs[2 * cx + i]), y1 = this.ys[down * cy + j + 1], sum = sums[2 * j + i];
      let y0 = Math.min(H - 1, this.ys[down * cy + j]);
      if (y0 < 10 && y1 > 10) y0 = 10; // do not mix the status line into the picture
      for (let y = y0; y < Math.max(y1, y0 + 1); y++) for (let x = x0; x < Math.max(this.xs[2 * cx + i + 1], x0 + 1); x++) {
        const c = this.#profile.pair[map[y * W + x]], w = this.#weight(map, x, y);
        sum.set(c, (sum.get(c) ?? 0) + w); total.set(c, (total.get(c) ?? 0) + w);
      }
    }
    const top = [...total].sort((a, b) => b[1] - a[1]).slice(0, 7).map(c => c[0]);
    const cost = (sum, c) => { let e = 0; for (const [k, w] of sum) e += this.#profile.distance(k, c) * w; return e; };
    if (!exact && top.length === 1) return [' ', top[0], top[0]];
    const colors = exact ? [...new Set(top.flatMap(c => HALVES[c]))] : top;
    const costs = colors.map(c => sums.map(sum => cost(sum, c)));
    let best = [' ', 7, 0], least = Infinity;
    for (let b = 0; b < colors.length; b++) {
      if (exact && colors[b] > 7) continue; // classic terminals have no bright backgrounds
      for (let f = 0; f < colors.length; f++) for (const mask of masks) {
        let e = 0;
        for (let p = 0; p < parts && e < least; p++) e += costs[mask >> p & 1 ? f : b][p];
        if (e < least) { least = e; best = [chars[mask], colors[f], colors[b]]; }
      }
    }
    if (exact) for (const c of [...top, ...(least === Infinity ? colors : [])]) { // dither with ▒, or fill with █
      const [a, b] = HALVES[c], [bg, fg] = a <= b ? [a, b] : [b, a];
      const e = sums.reduce((n, sum) => n + cost(sum, c), 0) + (a === b ? 0 : 0.02);
      if (e < least && (a === b || bg <= 7)) { least = e; best = a === b ? ['█', c, 0] : ['▒', fg, bg]; }
    }
    return best;
  }

  /** exact: classic terminals, with 16 colors and CP437. blocks: one of BLOCKS. */
  draw(screen, frame, { exact = false, blocks = 'half', glyphs: names = {}, footer = false } = {}) {
    const at = layout(screen.cols, screen.rows - Number(footer === true)), { bare, shift } = frame, shape = SHAPES[exact ? 'half' : blocks] ?? SHAPES.half;
    if (this.#palette !== frame.palette || this.#exact !== exact) {
      this.#cells = [];
      this.#palette = frame.palette;
      this.#exact = exact;
      this.#profile = frame.palette ? indexed(frame.palette, exact) : classic;
    }
    const { colors, pair } = this.#profile;
    const { down } = shape;
    this.#resize(at.w, at.h, down, [at.w, at.h, exact, shape.chars.length, shape.masks.length].join());
    const { xs, ys } = this;
    const dx = Math.round(shift.x * at.w / W), dy = Math.round(shift.y * at.h / H);
    screen.clear({ bg: COLORS[0] });
    // Most of a scene stands still, so only cells whose pixels changed are worked out again.
    const old = this.#last, changed = (x0, x1, y0, y1) => {
      for (let y = Math.max(0, y0 - 1); y <= Math.min(H - 1, y1); y++)
        for (let i = y * W + Math.max(0, x0 - 1), end = y * W + Math.min(W - 1, x1); i <= end; i++) if (bare[i] !== old[i]) return true;
      return false;
    };
    for (let y = 0; y < at.h; y++) for (let x = 0; x < at.w; x++) {
      const n = y * at.w + x;
      if (!this.#cells[n] || changed(xs[2 * x], xs[2 * x + 2], ys[down * y], ys[down * y + down])) this.#cells[n] = this.#cell(bare, x, y, shape, exact);
      const [ch, fg, bg] = this.#cells[n];
      screen.set(at.x + x + dx, at.y + y + dy, ch, colors[fg], colors[bg]);
    }
    old.set(bare);

    const lines = new Map();
    for (const g of frame.glyphs) { if (!lines.has(g.line)) lines.set(g.line, []); lines.get(g.line).push(g); }
    // Text rows of one paragraph must not land on the same terminal row.
    let last = null;
    for (const glyphs of lines.values()) {
      const g0 = glyphs[0];
      let row = Math.floor((g0.y + g0.h / 2) * at.h / H);
      const sameBlock = last && g0.y > last.y && g0.y - last.y <= g0.h + 2 && Math.abs(g0.first - last.first) < 160;
      // Within one, keep even spacing even where the font height is not a whole row.
      if (sameBlock) row = last.row + Math.max(1, Math.round((g0.y - last.y) * at.h / H));
      last = { y: g0.y, row, first: g0.first };
      const count = g0.count;
      let col = g0.first * at.w / W;
      if (g0.align === 1) col += (g0.total * at.w / W - count) / 2;
      else if (g0.align === -1) col += g0.total * at.w / W - count;
      col = Math.max(0, Math.min(at.w - count, Math.round(col)));
      if (row >= at.h) continue;
      for (const g of glyphs) {
        const x = col + g.index;
        if (x < 0 || x >= at.w) continue;
        const bg = this.#common(bare, xs[2 * x], xs[2 * x + 2], ys[down * row], ys[down * row + down]);
        const ink = frame.palette ? pair[g.fg] : g.fg;
        const fg = colors[ink] !== colors[bg] ? ink : this.#profile.lab[bg][0] > .5 ? 0 : frame.palette && !exact ? 255 : 7;
        screen.set(at.x + x + dx, at.y + row + dy, names[g.ch] ?? glyph(g.ch), colors[fg], colors[bg]);
      }
    }
    if (frame.caret) {
      const { x, y, chars } = frame.caret;
      screen.showCursor(at.x + Math.min(at.w - 1, Math.round(x * at.w / W) + chars), at.y + Math.min(at.h - 1, Math.floor(y * at.h / H)));
    } else screen.hideCursor();
    return at;
  }
}
