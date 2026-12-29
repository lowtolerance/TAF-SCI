// The same interpreter frame drives TAF Bitmap, indexed graphics and cells.
// Transport permissions and byte encoders live only on the host.
import { EGA, W, H } from '../sci/surface.js';
import { BLOCKS, CellRenderer, layout } from './cells.js';
import { fits, hint } from './guide.js';

const HEIGHT = 240; // EGA's 320x200 pixels were displayed on a 4:3 screen.
const makeTable = palette => palette.map(([r, g, b]) =>
  Math.round(r * 31 / 255) << 11 | Math.round(g * 63 / 255) << 5 | Math.round(b * 31 / 255));

function pixels({ vis, shift }, pointer) {
  const dx = shift?.x || 0, dy = shift?.y || 0;
  if (!dx && !dy && !pointer?.on) return vis;
  const out = new Uint8Array(W * H);
  const x0 = Math.max(0, -dx), x1 = Math.min(W, W - dx);
  for (let y = Math.max(0, -dy); y < Math.min(H, H - dy); y++)
    out.set(vis.subarray(y * W + x0, y * W + x1), (y + dy) * W + x0 + dx);
  if (pointer?.on) {
    const { x, y } = pointer;
    for (let d = -4; d <= 4; d++) {
      if (x + d >= 0 && x + d < W) out[y * W + x + d] ^= 15;
      if (d && y + d >= 0 && y + d < H) out[(y + d) * W + x] ^= 15;
    }
  }
  return out;
}

// Match TAF's Bitmap placement (two vertical samples per cell, one spare
// terminal row for native output). A rejected frame uses half blocks.
function bitmapArea(cols, rows, fallback) {
  const fit = Math.min(cols / W, (rows - Number(!fallback)) * 2 / HEIGHT);
  const w = Math.max(1, Math.round(W * fit));
  const units = fallback ? 2 : 1;
  const h = Math.max(1, Math.round(HEIGHT * fit * units / 2)) / units;
  return { x: Math.floor((cols - w) / 2), y: Math.floor((rows - h) * units / 2) / units, w, h };
}

export function createDisplay(ui, { glyphs, flush = () => ui.flush() } = {}) {
  const cells = new CellRenderer(), service = ui.services.graphics;
  const classic = ui.services.colors === 16 || ui.capabilities?.encoding === 'cp437' || ui.capabilities?.color === 16;
  let blocks = BLOCKS.includes(ui.services.blocks) ? ui.services.blocks : 'half';
  let active, area, rejected, bitmapFrame, prepared, palette, rgb565;
  const dimensions = () => [ui.cols, ui.rows].join('/');
  const cellArea = () => layout(ui.cols, ui.rows - 1);

  function release() {
    ui.services.capture?.(undefined);
    if (active) service.release?.();
    active = area = prepared = undefined;
  }

  function enabled() {
    if (!service || classic) return false;
    const quality = ui.capabilities?.linkQuality;
    if (active && service.status === 'oversize') {
      rejected = dimensions();
      release();
    }
    if (quality === 'slow') {
      release();
      return false;
    }
    if (rejected === dimensions()) return false;
    rejected = undefined;
    return true;
  }

  function rgbFrame(frame, pointer) {
    const map = pixels(frame, pointer);
    if (!rgb565 || palette !== frame.palette) {
      palette = frame.palette;
      rgb565 = makeTable(palette ?? EGA);
    }
    bitmapFrame ??= { width: W, height: HEIGHT, pixels: new Uint16Array(W * HEIGHT) };
    for (let y = 0; y < HEIGHT; y++) {
      const row = Math.floor(y * H / HEIGHT) * W;
      for (let x = 0; x < W; x++) bitmapFrame.pixels[y * W + x] = rgb565[map[row + x]];
    }
    return bitmapFrame;
  }

  function bitmap(frame, pointer) {
    active = 'kitty';
    return rgbFrame(frame, pointer);
  }

  function paint(frame, pointer) {
    const s = ui.screen;
    if (enabled() && service.mode !== 'kitty') {
      active = service.mode || 'pixels';
      if (prepared !== dimensions()) {
        prepared = dimensions();
        s.clear();
        s.hideCursor();
        // Clear the previous menu before writing an out-of-band image.
        // A runView flush after the write must not erase that image.
        if (active !== 'canvas') ui.flush();
      }
      if (service.present(pixels(frame, pointer), frame.palette)) {
        area = service.viewport ?? { x: 0, y: 0, w: ui.cols, h: ui.rows };
        return true;
      }
      if (service.status !== 'oversize') return false;
      rejected = dimensions();
      release();
      s.invalidate();
    }
    if (!fits(s)) return false;
    area = cells.draw(s, frame, { exact: classic, blocks, glyphs, footer: true });
    // runView restores its own cursor after render. Keep a visible in-band
    // caret on input fields without obscuring the character under it.
    if (s.cursor.visible) {
      const { x, y } = s.cursor, { ch, fg, bg } = s.get(x, y);
      if (ch === ' ' || ch === '█' || fg === bg) s.set(x, y, '_', 15, 0);
      else s.set(x, y, ch, bg, fg);
      s.hideCursor();
    }
    if (pointer?.on) {
      const x = area.x + Math.min(area.w - 1, Math.floor(pointer.x * area.w / W));
      const y = area.y + Math.min(area.h - 1, Math.floor(pointer.y * area.h / H));
      s.set(x, y, '+', 15, 4);
    }
    hint(s, !!pointer?.on);
    if (!classic && ui.services.capture) ui.services.capture(rgbFrame(frame, pointer));
    flush();
    return true;
  }

  return {
    get graphics() { return enabled(); },
    get bitmap() { return service?.mode === 'kitty' && enabled() ? bitmap : undefined; },
    get viewport() {
      if (active === 'kitty') return bitmapArea(ui.cols, ui.rows, service.status === 'oversize');
      return area ?? cellArea();
    },
    cycleBlocks() { blocks = BLOCKS[(BLOCKS.indexOf(blocks) + 1) % BLOCKS.length]; },
    paint, close: release,
  };
}
