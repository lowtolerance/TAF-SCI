// Palette changes affect pixels already on screen. Publish a fresh color table
// only on change, so every output backend can invalidate its own cached frame.
import { EGA } from './surface.js';
import { readPalette } from './vga.js';
import { signed } from './vm.js';

export class Palette {
  base = Array.from({ length: 256 }, (_, i) => EGA[i] ?? [i, i, i]);
  levels = Array(256).fill(100);
  flags = Array(256).fill(0);
  cycles = new Map();
  constructor(engine) {
    this.e = engine;
    const pal = engine.resources.get('palette', 999);
    if (pal) this.merge(readPalette(pal));
    this.publish();
  }
  publish() {
    const s = this.e.surface;
    const next = this.base.map((rgb, i) => this.levels[i] === 100 ? rgb :
      rgb.map(v => Math.min(255, Math.floor(v * this.levels[i] / 100))));
    if (!s.palette || next.some((rgb, i) => rgb.some((v, j) => s.palette[i][j] !== v))) {
      s.palette = next;
      s.version++;
    }
  }
  merge(pal) {
    if (!pal) return;
    pal.forEach((rgb, i) => { if (rgb && !(this.flags[i] & 2)) this.base[i] = rgb; });
    this.publish();
  }
  save() { return { base: this.base.slice(), flags: this.flags.slice(), levels: this.levels.slice() }; }
  restore(saved) {
    if (!saved) return;
    Object.assign(this, saved);
    this.publish();
  }
  cycle(first, end, speed) {
    if (first >= end - 1 || end > 256) return;
    const now = this.e.ticks(), last = this.cycles.get(first);
    if (last !== undefined && ((now - last) & 65535) < Math.abs(speed)) return;
    this.cycles.set(first, now);
    if (speed < 0) this.base.splice(first, 0, ...this.base.splice(end - 1, 1));
    else this.base.splice(end - 1, 0, ...this.base.splice(first, 1));
  }
  vary([op, x, y, step, direction = 1]) {
    const v = this.animation;
    if (op === 2) return v?.current ?? 0;
    if (op === 3) { this.animation = null; return 0; }
    if (op === 0 || op === 4) {
      const bytes = this.e.resources.get('palette', x);
      if (!bytes) return 0;
      const target = readPalette(bytes);
      if (op === 0) {
        this.animation = { from: this.base.slice(), target, current: 0, end: Math.min(64, step ?? 64),
          direction: signed(direction) || 1, period: y || 1, last: this.e.ticks() };
      } else if (v) v.target = target;
      return 65535;
    }
    if (!v) return 0;
    if (op === 1) {
      v.end = Math.min(64, y ?? 0);
      v.direction = signed(step ?? -1) || -1;
      if (x !== undefined) v.period = x || 1;
    }
    if (op === 5) v.period = x || 1;
    if (op === 6) v.paused = !!x;
    return v.current;
  }
  tick(now) {
    const v = this.animation;
    if (!v) return;
    if (v.paused || v.current === v.end) { v.last = now; return; }
    const frames = Math.floor(((now - v.last) & 65535) / v.period);
    if (!frames) return;
    v.last = (v.last + frames * v.period) & 65535;
    const next = v.current + frames * v.direction;
    v.current = v.direction > 0 ? Math.min(v.end, next) : Math.max(v.end, next);
    this.base = v.from.map((rgb, i) => !v.target[i] ? rgb :
      rgb.map((c, j) => Math.round(c + (v.target[i][j] - c) * v.current / 64)));
    this.publish();
  }
  kernel([op, ...a], hunk) {
    const [x, y, z] = a;
    switch (op) {
      case 1: {
        const data = this.e.resources.get('palette', x);
        if (data) this.merge(readPalette(data));
        return +!!data;
      }
      case 2: case 3: case 4:
        for (let i = x; i < Math.min(256, y); i++) {
          if (op === 4) this.levels[i] = Math.min(255, z);
          else this.flags[i] = op === 2 ? this.flags[i] | z : this.flags[i] & ~z;
        }
        break;
      case 5: {
        let best = 0, dist = Infinity;
        this.e.surface.palette.forEach(([r, g, b], i) => {
          const d = (x-r)**2 + (y-g)**2 + (z-b)**2;
          if (d < dist) { best = i; dist = d; }
        });
        return best;
      }
      case 6:
        for (let i = 0; i + 2 < a.length; i += 3) this.cycle(a[i], a[i+1], signed(a[i+2]));
        break;
      case 7: return hunk({ palette: this.save() });
      case 8: {
        const saved = this.e.hunk.get(x)?.palette;
        if (saved) { this.restore(saved); this.e.hunk.delete(x); }
        return +!!saved;
      }
      default: return 0;
    }
    this.publish();
    return 1;
  }
}
