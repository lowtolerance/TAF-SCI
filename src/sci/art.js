// SCI0 through SCI1.1 PC views, fonts and pictures.
import { W, H } from './surface.js';
import { readLoops, celBudget, checkSpan, readPalette, pictureHeader, readPictureCel } from './vga.js';
export { readPalette };
const u16 = (b, i) => b[i] | b[i + 1] << 8;
const s8 = v => v << 24 >> 24;

export function readView(b, { version, vga } = {}) {
  const hasHeader = [14, 16].includes(u16(b, 0)) && b[12] >= 16 && b[13] >= 32;
  const extended = version === 'sci11' || (!version && hasHeader);
  return readLoops(b, { extended, vga: extended || (vga ?? (version === 'sci1' || !!(b[1] & 128))) });
}

export function readFont(b) {
  const glyphs = [];
  for (let c = 0; c < u16(b, 2); c++) {
    const at = u16(b, 6 + 2 * c), w = b[at], h = b[at + 1], stride = w + 7 >> 3;
    glyphs.push({ w, h, bit: (x, y) => b[at + 2 + y * stride + (x >> 3)] >> 7 - (x & 7) & 1 });
  }
  return { height: u16(b, 4), glyphs, get: code => glyphs[code] ?? glyphs[0] };
}

const PALETTE = [
  0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0x88, 0x88, 0x01, 0x02, 0x03,
  0x04, 0x05, 0x06, 0x88, 0x88, 0xf9, 0xfa, 0xfb, 0xfc, 0xfd, 0xfe, 0xff, 0x08, 0x91, 0x2a, 0x3b, 0x4c, 0x5d, 0x6e, 0x88,
];
// Round brushes, and a fixed speckle for textured ones. The speckle is this
// interpreter's own, so textured foliage has the right density, not Sierra's exact dots.
const BRUSH = Array.from({ length: 8 }, (_, r) => Array.from({ length: 2 * r + 1 }, (_, i) =>
  Math.floor(Math.sqrt(r * r - (i - r) ** 2) + 0.4)));
const SPECKLE = (() => {
  let seed = 0x2c9277b5;
  return Uint8Array.from({ length: 4096 }, () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 9) % 100 < 45;
  });
})();

/**
 * vis holds EGA color pairs or VGA indices. White (0xff) is the boundary
 * check for blank pixels in both formats. Coordinates are picture-relative.
 */
export function drawPicture(b, { vis, pri, ctl, touched }, daypart = 0, options = {}) {
  const { version, top: TOP = 10, overlay = false } = options;
  const extended = u16(b, 0) === 0x26;
  const vga = extended || (options.vga ?? (version === 'sci1' || version === 'sci11'));
  const palettes = [0, 1, 2, 3].map(() => PALETTE.slice());
  const charge = celBudget(), header = extended ? pictureHeader(b, charge) : null;
  let palette = header?.palette, bands, work = 8 * 1024 * 1024;
  let color = 0, priority = -1, control = -1, showColor = true, pattern = 0, texture = 0, p = 0, x = 0, y = 0;

  function bitmap({ w, h, px, clear }, left, top, layer) {
    const mask = overlay ? clear : vga ? 255 : 15;
    const depth = vga && layer >= 0;
    for (let row = 0; row < h && top + TOP + row < H; row++)
      for (let col = 0; col < w && left + col < W; col++) {
        const index = px[row * w + col], i = (top + TOP + row) * W + left + col;
        if (index === mask || (depth && pri[i] > layer)) continue;
        if (depth) pri[i] = layer;
        vis[i] = vga ? index : index * 17;
        touched[i] = 1;
      }
  }

  if (header) {
    if (header.image) bitmap(header.image, 0, 0, overlay ? header.priority : 0);
    p = header.vector;
  }

  function plot(px, py) {
    if (--work < 0) throw new Error('SCI picture drawing limit exceeded');
    if (px < 0 || px >= W || py < 0 || py >= H - TOP) return;
    const i = (py + TOP) * W + px;
    if (showColor) { vis[i] = color; touched[i] = 1; }
    if (priority >= 0) pri[i] = priority;
    if (control >= 0) ctl[i] = control;
  }
  function line(x1, y1) {
    const dx = Math.abs(x1 - x) * 2, dy = Math.abs(y1 - y) * 2, sx = x1 < x ? -1 : 1, sy = y1 < y ? -1 : 1;
    let cx = x, cy = y;
    plot(cx, cy);
    if (dx > dy) {
      for (let f = dy - (dx >> 1); cx !== x1;) { if (f >= 0) { cy += sy; f -= dx; } cx += sx; f += dy; plot(cx, cy); }
    } else {
      for (let f = dx - (dy >> 1); cy !== y1;) { if (f >= 0) { cx += sx; f -= dy; } cy += sy; f += dx; plot(cx, cy); }
    }
    x = x1; y = y1;
  }
  function brush() {
    const r = pattern & 7, left = Math.max(0, Math.min(W - 2 * r - 2, x - r)), top = Math.max(0, Math.min(H - TOP - 2 * r - 1, y - r));
    let n = texture * 31;
    for (let j = 0; j <= 2 * r; j++) {
      const reach = pattern & 16 ? r : BRUSH[r][j];
      for (let i = r - reach; i <= r + 1 + reach; i++)
        if (!(r === 0 && !(pattern & 16) && i > 0) && (!(pattern & 32) || SPECKLE[n++ & 4095])) plot(left + i, top + j);
    }
  }
  function fill() {
    // The first enabled screen is the boundary, and only blank pixels are filled.
    const map = showColor ? vis : priority >= 0 ? pri : control >= 0 ? ctl : null;
    if (!map) return;
    const blank = showColor ? 0xff : 0, paint = showColor ? color : priority >= 0 ? priority : control;
    const open = (px, py) => px >= 0 && px < W && py >= 0 && py < H - TOP && map[(py + TOP) * W + px] === blank;
    if (paint === blank || !open(x, y)) return;
    const stack = [x, y];
    while (stack.length) {
      const py = stack.pop();
      let px = stack.pop();
      if (!open(px, py)) continue;
      while (open(px - 1, py)) px--;
      for (let up = false, down = false; open(px, py); px++) {
        plot(px, py);
        if (open(px, py - 1) !== up && (up = !up)) stack.push(px, py - 1);
        if (open(px, py + 1) !== down && (down = !down)) stack.push(px, py + 1);
      }
    }
  }
  const more = () => p < b.length && b[p] < 0xf0;
  function absolute() { checkSpan(b, p, 3, 'picture coordinate'); const hi = b[p++]; const ax = b[p++] | (hi & 0xf0) << 4, ay = b[p++] | (hi & 15) << 8; return [ax, ay]; }
  function near() { const v = b[p++], ax = v >> 4 & 7, ay = v & 7; return [x + (v & 128 ? -ax : ax), y + (v & 8 ? -ay : ay)]; }
  function medium() { checkSpan(b, p, 2, 'picture delta'); const v = b[p++]; const ny = y + (v & 128 ? -(v & 127) : v); return [x + s8(b[p++]), ny]; }
  const speck = () => { if (pattern & 32) texture = b[p++] >> 1 & 127; };
  const lines = step => { [x, y] = absolute(); while (more()) line(...step()); };
  const dabs = step => { speck(); [x, y] = absolute(); brush(); while (more()) { speck(); [x, y] = step(); brush(); } };

  while (p < b.length) {
    const op = b[p++];
    switch (op) {
      case 0xf0: {
        const code = b[p++], set = Math.floor(code / 40) || daypart;
        color = vga ? code : palettes[set & 3][code % 40]; showColor = true;
        break;
      }
      case 0xf1: showColor = false; break;
      case 0xf2: priority = b[p++] & 15; break;
      case 0xf3: priority = -1; break;
      case 0xf4: dabs(near); break;
      case 0xf5: lines(medium); break;
      case 0xf6: lines(absolute); break;
      case 0xf7: lines(near); break;
      case 0xf8: while (more()) { [x, y] = absolute(); fill(); } break;
      case 0xf9: pattern = b[p++] & 0x37; break;
      case 0xfa: dabs(absolute); break;
      case 0xfb: control = b[p++] & 15; break;
      case 0xfc: control = -1; break;
      case 0xfd: dabs(medium); break;
      case 0xfe: {
        const sub = b[p++];
        if (sub === (vga ? 1 : 7)) {
          const [left, top] = absolute();
          checkSpan(b, p, 2, 'embedded cel length');
          const len = u16(b, p);
          p += 2;
          checkSpan(b, p, len, 'embedded cel');
          const image = readPictureCel(b.subarray(p, p + len), 0, charge, vga);
          bitmap(image, left, top, overlay && options.era !== 'early' ? priority : 0);
          p += len;
        } else if (sub === (vga ? 4 : 8)) {
          checkSpan(b, p, 14, 'picture priorities');
          bands = Array.from(b.subarray(p, p + 14));
          p += 14;
        } else if (vga && sub === 3) {
          checkSpan(b, p, 4, 'priority range');
          const start = u16(b, p), end = u16(b, p + 2);
          if (end <= start) throw new Error('Invalid SCI priority range');
          bands = Array.from({ length: 14 }, (_, i) => start + Math.ceil(i * (end - start) / 14));
          p += 4;
        } else if (vga && sub === 2) {
          palette = Object.assign(palette ?? new Array(256), readPalette(b, p, true));
          p += 1284;
        } else if (vga && sub === 0) {
          while (more()) p++; // unused palette mapping
        } else if (vga) throw new Error('Unknown VGA picture subcommand ' + sub);
        else if (sub === 0) while (more()) { const i = b[p++], c = b[p++]; palettes[Math.floor(i / 40) & 3][i % 40] = c; }
        else if (sub === 1) { const i = b[p++] & 3; for (let k = 0; k < 40; k++) palettes[i][k] = b[p++]; }
        else if (sub === 2) p += 41; // monochrome tables
        else if (sub < 7) while (more()) p++;
        else throw new Error('Unknown EGA picture subcommand ' + sub);
        break;
      }
      case 0xff: return { palette, bands: header?.bands ?? bands };
      default: break; // stray data between commands
    }
    if (p > b.length) throw new Error('Truncated SCI picture command');
  }
  return { palette, bands: header?.bands ?? bands };
}
