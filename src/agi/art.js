import { word } from './resources.js';

export const WIDTH = 160, HEIGHT = 168;
const size = WIDTH * HEIGHT;
export const blank = () => ({ vis: new Uint8Array(size).fill(15), pri: new Uint8Array(size).fill(4) });

// Decode the two picture planes together. Each line and fill consumes a finite
// pixel budget, independent of the number of bytes in a compressed picture.
export function drawPicture(data, picture = blank()) {
  const { vis, pri } = picture;
  let cursor = 0, color = -1, priority = -1, brush = 0, work = 2_000_000;
  function read() {
    if (cursor >= data.length) throw new Error('Truncated AGI picture');
    return data[cursor++];
  }
  function put(x, y) {
    if (--work < 0) throw new Error('AGI picture exceeds drawing budget');
    if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return;
    const p = y * WIDTH + x;
    if (color >= 0) vis[p] = color;
    if (priority >= 0) pri[p] = priority;
  }
  let queue;
  function fill(x, y) {
    if (color < 0 ? priority < 0 || priority === 4 : color === 15) return;
    queue ??= new Uint16Array(size);
    let head = 0, tail = 0;
    function visit(x, y) {
      if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return;
      const p = y * WIDTH + x;
      if (color < 0 ? pri[p] !== 4 : vis[p] !== 15) return;
      put(x, y); queue[tail++] = p;
    }
    visit(x, y);
    while (head < tail) {
      const p = queue[head++], x = p % WIDTH, y = Math.floor(p / WIDTH);
      visit(x - 1, y); visit(x + 1, y); visit(x, y - 1); visit(x, y + 1);
    }
  }
  for (;;) {
    const op = read();
    if (op === 255) return picture;
    if (op === 240) color = read() & 15;
    else if (op === 241) color = -1;
    else if (op === 242) priority = read() & 15;
    else if (op === 243) priority = -1;
    else if (op >= 244 && op <= 247) {
      let x = read(), y = read(), vertical = op === 244;
      put(x, y);
      while (data[cursor] < 240) {
        let a = x, b = y;
        if (op <= 245) {
          if (vertical) b = read(); else a = read();
          vertical = !vertical;
        } else if (op === 246) { a = read(); b = read(); }
        else {
          const d = read();
          a += (d & 128 ? -1 : 1) * (d >> 4 & 7);
          b += (d & 8 ? -1 : 1) * (d & 7);
        }
        const steps = Math.max(Math.abs(x - a), Math.abs(y - b));
        for (let i = 1; i <= steps; i++)
          put(x + Math.sign(a - x) * Math.round(Math.abs(a - x) * i / steps),
            y + Math.sign(b - y) * Math.round(Math.abs(b - y) * i / steps));
        x = a; y = b;
      }
    } else if (op === 248) {
      while (data[cursor] < 240) fill(read(), read());
    } else if (op === 249) brush = read();
    else if (op === 250) {
      const r = brush & 7;
      while (data[cursor] < 240) {
        const seed = brush & 32 ? read() : 0, x = read(), y = read();
        for (let j = -r; j <= r; j++) for (let i = 0; i <= r; i++) {
          if (!(brush & 16) && (2 * i - r) ** 2 + j * j > (r + 0.5) ** 2) continue;
          if (!(brush & 32) || ((seed + i * 7 + j * 13) & 3) === 0) put(x + i - (r >> 1), y + j);
        }
      }
    } else throw new Error('Unsupported AGI picture command ' + op);
  }
}

export function readCel(data, loop, cel) {
  const loops = data[2];
  if (!(loop < loops)) throw new Error('Invalid AGI view loop ' + loop);
  const base = word(data, 5 + loop * 2), count = data[base];
  if (!(cel < count)) throw new Error('Invalid AGI cel ' + cel);
  let at = base + word(data, base + 1 + cel * 2);
  const w = data[at++], h = data[at++], flags = data[at++];
  if (!w || !h || w > WIDTH || h > HEIGHT) throw new Error('Invalid AGI view size');
  const clear = flags & 15, mirror = (flags & 128) && (flags >> 4 & 7) !== loop;
  const px = new Uint8Array(w * h).fill(clear);
  for (let y = 0; y < h; y++) {
    let x = 0;
    for (;;) {
      if (at >= data.length) throw new Error('Truncated AGI cel');
      const run = data[at++];
      if (!run) break;
      const length = run & 15;
      if (!length || x + length > w) throw new Error('Invalid AGI cel run');
      const p = y * w + (mirror ? w - x - length : x);
      px.fill(run >> 4, p, p + length); x += length;
    }
  }
  return { w, h, clear, px, count, loops };
}

export function priorityAt(y) { return Math.max(4, Math.min(15, Math.floor(y / 12) + 1)); }

// A control pixel takes its visual occlusion from the next priority pixel below.
export function stamp({ vis, pri }, cel, x, y, priority, permanent = false) {
  for (let j = 0; j < cel.h; j++) for (let i = 0; i < cel.w; i++) {
    const color = cel.px[j * cel.w + i], px = x + i, py = y - cel.h + 1 + j;
    if (color === cel.clear || px < 0 || px >= WIDTH || py < 0 || py >= HEIGHT) continue;
    const p = py * WIDTH + px;
    let q = p;
    while (q < size && pri[q] < 4) q += WIDTH;
    if (priority < (pri[q] ?? 4)) continue;
    vis[p] = color;
    if (permanent && pri[p] >= 4) pri[p] = priority;
  }
}

export function paint(surface, { vis, pri }, top) {
  for (let i = 0, p = top * 320; i < size; i++, p += 2) {
    surface.vis[p] = surface.vis[p + 1] = vis[i];
    surface.bare[p] = surface.bare[p + 1] = vis[i] * 17;
    surface.pri[p] = surface.pri[p + 1] = pri[i];
  }
}
