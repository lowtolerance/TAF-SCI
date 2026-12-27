// The VM reuses its visual plane. Compare with the last *accepted* frame,
// so a dropped write never makes later updates depend on missing pixels.
import { W, H } from '../sci/surface.js';

export function dirtyRect(previous, map) {
  if (!previous) return { x: 0, y: 0, w: W, h: H };
  let left = W, right = -1, top = H, bottom = -1;
  for (let y = 0; y < H; y++) {
    const start = y * W;
    let x = 0;
    while (x < W && previous[start + x] === map[start + x]) x++;
    if (x === W) continue;
    top = Math.min(top, y);
    bottom = y;
    left = Math.min(left, x);
    x = W - 1;
    while (x > right && previous[start + x] === map[start + x]) x--;
    right = Math.max(right, x);
  }
  if (right >= 0) return { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}
