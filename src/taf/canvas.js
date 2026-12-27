// Browser hosts keep the original pixels. CSS supplies the 4:3 display
// aspect without introducing interpolated colors in the backing store.
import { EGA, W, H } from '../sci/surface.js';
import { dirtyRect } from './pixels.js';

export function createCanvasOutput(canvas) {
  canvas.width = W;
  canvas.height = H;
  if (canvas.style) {
    canvas.style.imageRendering = 'pixelated';
    canvas.style.aspectRatio = '4 / 3';
  }
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Canvas 2D output unavailable');
  const image = context.createImageData(W, H);
  let previous, colors;
  return {
    mode: 'canvas',
    point(clientX, clientY) {
      const { left, top, width, height } = canvas.getBoundingClientRect();
      const x = Math.floor((clientX - left) * W / width), y = Math.floor((clientY - top) * H / height);
      if (x >= 0 && x < W && y >= 0 && y < H) return { x, y };
    },
    present(map, palette = EGA) {
      if (colors !== palette) { previous = undefined; colors = palette; }
      const area = dirtyRect(previous, map);
      if (!area) return true;
      for (let y = area.y; y < area.y + area.h; y++) {
        for (let i = y * W + area.x, end = i + area.w; i < end; i++) {
          const rgb = palette[map[i]];
          image.data[4 * i] = rgb[0];
          image.data[4 * i + 1] = rgb[1];
          image.data[4 * i + 2] = rgb[2];
          image.data[4 * i + 3] = 255;
        }
      }
      context.putImageData(image, 0, 0, area.x, area.y, area.w, area.h);
      previous ??= new Uint8Array(W * H);
      previous.set(map);
      return true;
    },
    release() {
      previous = undefined;
      context.clearRect(0, 0, W, H);
    },
  };
}
