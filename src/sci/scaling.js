// PC SCI1.1 actors express both scale factors in 1/128 units. Resample
// indices directly so transparency and subsequent palette changes still work.
import { W, H } from './surface.js';

const UNIT = 128;
const scaled = (n, factor) => Math.trunc(n * factor / UNIT) || 0;
const sample = (i, source, size) => size > 1 ? Math.round(i * (source - 1) / (size - 1)) : 0;

export function scaleCel(cel, scaleX = UNIT, scaleY = UNIT) {
  if (!cel || cel.scalable === false || scaleX === UNIT && scaleY === UNIT) return cel;
  const width = Math.max(0, scaled(cel.w, scaleX)), height = Math.max(0, scaled(cel.h, scaleY));
  const w = Math.min(width, W), h = Math.min(height, H);
  const px = new Uint8Array(w * h);
  const columns = Uint16Array.from({ length: w }, (_, x) => sample(x, cel.w, width));
  for (let y = 0; y < h; y++) {
    const row = sample(y, cel.h, height) * cel.w;
    for (let x = 0; x < w; x++) px[y * w + x] = cel.px[row + columns[x]];
  }
  return { ...cel, w, h, dx: scaled(cel.dx, scaleX), dy: scaled(cel.dy, scaleY), px };
}

export function scaledCel(vm, obj, cel) {
  if (!cel || cel.scalable === false || vm.dialect !== 'sci11') return cel;
  const signal = vm.get(obj, 'scaleSignal');
  if (!(signal & 1)) return cel;

  if (signal & 2) {
    // Global 2 is the current room. Perspective uses the distance from
    // its vanishing line to the bottom edge of the 190-line picture port.
    const globals = vm.scripts.get(0);
    const room = globals?.localCount > 2 && vm.heap.r16(globals.locals + 4);
    if (room && vm.isObject(room) && vm.has(room, 'vanishingY') && vm.has(obj, 'maxScale')) {
      const horizon = vm.gets(room, 'vanishingY'), depth = H - 10 - horizon;
      if (depth > 0 && cel.h > 0) {
        const maxHeight = scaled(cel.h, vm.gets(obj, 'maxScale'));
        const y = Math.max(1, vm.gets(obj, 'y') - horizon);
        const height = Math.trunc(y * maxHeight / depth);
        const factor = Math.min(32767, Math.max(0, Math.trunc(UNIT * height / cel.h)));
        vm.set(obj, 'scaleX', factor);
        vm.set(obj, 'scaleY', factor);
      }
    }
  }
  return scaleCel(cel, vm.gets(obj, 'scaleX'), vm.gets(obj, 'scaleY'));
}
