import { WIDTH, HEIGHT, priorityAt } from './art.js';

export const directions = [0, 0x4800, 0x4900, 0x4d00, 0x5100, 0x5000, 0x4f00, 0x4b00, 0x4700];
const dx = [0, 0, 1, 1, 1, 0, -1, -1, -1], dy = [0, -1, -1, 0, 1, 1, 1, 0, -1];
const signed = n => n << 24 >> 24;

export function objects() {
  return Array.from({ length: 256 }, () => ({
    x: 0, y: 0, dir: 0, view: 0, loop: 0, cel: 0, step: 1, interval: 1, rate: 1,
    moving: true, cycling: true, update: true, stepWait: 0, cycleWait: 0,
  }));
}

export function actorAction(vm, op, [a, b, c, d, e]) {
  const { objects: list, v, f } = vm, o = list[a];
  switch (op) {
    case 33: o.active = o.update = o.cycling = o.moving = true; break;
    case 34: for (const item of list) item.active = item.draw = false; break;
    case 35: o.draw = o.active = true; break;
    case 36: o.draw = false; break;
    case 37: case 147: o.x = b; o.y = c; break;
    case 38: case 148: o.x = v[b]; o.y = v[c]; break;
    case 39: v[b] = o.x; v[c] = o.y; break;
    case 40: o.x += signed(v[b]); o.y += signed(v[c]); break;
    case 41: case 42: o.view = op === 41 ? b : v[b]; o.cel = o.loop = 0; break;
    case 43: case 44: o.loop = op === 43 ? b : v[b]; o.cel = 0; break;
    case 45: case 46: o.fixed = op === 45; break;
    case 47: case 48: o.cel = op === 47 ? b : v[b]; o.cycling = false; break;
    case 49: v[b] = vm.cel(o).count - 1; break;
    case 50: v[b] = o.cel; break;
    case 51: v[b] = o.loop; break;
    case 52: v[b] = o.view; break;
    case 53: v[b] = vm.cel(o).loops; break;
    case 54: case 55: o.priority = op === 54 ? b : v[b]; break;
    case 56: o.priority = undefined; break;
    case 57: v[b] = o.priority ?? priorityAt(o.y); break;
    case 58: case 59: o.update = op === 59; break;
    case 60: break; // The compositor redraws all changed actors.
    case 61: case 62: o.ignoreHorizon = op === 61; break;
    case 63: vm.horizon = a; break;
    case 64: case 65: case 66: o.terrain = op; break;
    case 67: case 68: o.ignoreObjects = op === 67; break;
    case 69: {
      const other = list[b];
      if (!o.draw || !other.draw) { v[c] = 255; break; }
      const distance = Math.abs(o.x + (vm.cel(o).w >> 1) - other.x - (vm.cel(other).w >> 1)) + Math.abs(o.y - other.y);
      v[c] = Math.min(254, distance);
      break;
    }
    case 70: case 71: o.cycling = op === 71; break;
    case 72: case 73: case 74: case 75:
      o.cycling = true; o.reverse = op >= 74; o.last = op & 1 ? b : undefined;
      if (o.last !== undefined) f[b] = 0;
      break;
    case 76: o.rate = v[b] || 1; break;
    case 77: case 78:
      o.moving = op === 78; o.target = null; o.dir = 0;
      if (!a) { vm.player = o.moving; v[6] = 0; }
      break;
    case 79: o.step = v[b] || 1; break;
    case 80: o.interval = v[b] || 1; break;
    case 81: case 82:
      o.target = { x: op === 81 ? b : v[b], y: op === 81 ? c : v[c], step: op === 81 ? d : v[d], flag: e };
      o.moving = true; f[e] = 0;
      if (!a) vm.player = false;
      break;
    case 83: o.target = { follow: true, distance: b, flag: c }; f[c] = 0; break;
    case 84: o.target = { wander: true }; break;
    case 85: o.target = null; break;
    case 86: o.dir = v[b] % 9; if (!a) v[6] = o.dir; break;
    case 87: v[b] = o.dir; break;
    case 88: case 89: o.ignoreBlocks = op === 88; break;
    case 90: vm.block = [a, b, c, d]; break;
    case 91: vm.block = null; break;
  }
}

function allowed(vm, id, x, y, w) {
  const o = vm.objects[id];
  if (o.priority === 15) return true;
  if (!o.ignoreBlocks && vm.block) {
    const [l, t, r, b] = vm.block;
    const inside = (x, y) => x > l && x < r && y > t && y < b;
    if (inside(x, y) !== inside(o.x, o.y)) return false;
  }
  if (!o.ignoreObjects) for (const other of vm.objects) {
    if (other === o || !other.draw || other.ignoreObjects || other.y !== y) continue;
    if (x + w > other.x && other.x + vm.cel(other).w > x) return false;
  }
  let water = true, signal = false;
  for (let k = 0; k < w; k++) {
    const priority = vm.picture.pri[y * WIDTH + x + k];
    if (priority === 0 || (priority === 1 && !o.ignoreBlocks)) return false;
    water &&= priority === 3;
    signal ||= priority === 2;
  }
  if ((o.terrain === 64 && !water) || (o.terrain === 65 && water)) return false;
  if (!id) { vm.f[0] = +water; vm.f[3] = +signal; }
  return true;
}

export function advance(vm) {
  const { objects: list, v, f } = vm;
  v[2] = v[4] = v[5] = 0;
  for (const [id, o] of list.entries()) {
    if (!o.draw || !o.active || !o.update) continue;
    if (!id) o.dir = v[6] % 9;
    let cel = vm.cel(o);
    const target = o.target, step = target?.step || o.step;
    if (target?.wander) {
      if (!o.dir || vm.random() < 0.08) o.dir = 1 + Math.floor(vm.random() * 8);
    } else if (target) {
      const { x, y } = target.follow ? list[0] : target;
      const xsign = Math.abs(x - o.x) < step ? 0 : Math.sign(x - o.x);
      const ysign = Math.abs(y - o.y) < step ? 0 : Math.sign(y - o.y);
      o.dir = dx.findIndex((s, i) => s === xsign && dy[i] === ysign);
      if (!o.dir || (target.follow && Math.abs(x - o.x) + Math.abs(y - o.y) <= target.distance)) {
        if (target.flag != null) f[target.flag] = 1;
        o.target = null; o.dir = 0;
        if (!id) vm.player = true;
      }
    }
    if (!o.fixed && o.dir) {
      const loop = dx[o.dir] > 0 ? 0 : dx[o.dir] < 0 ? 1 : o.dir === 1 ? 3 : 2;
      if (loop < cel.loops && loop !== o.loop) {
        o.loop = loop; o.cel = 0; cel = vm.cel(o); vm.dirty = true;
      }
    }
    if (o.cycling && --o.cycleWait <= 0) {
      o.cycleWait = o.rate;
      o.cel = (o.cel + (o.reverse ? -1 : 1) + cel.count) % cel.count;
      if (o.last !== undefined && o.cel === (o.reverse ? 0 : cel.count - 1)) {
        f[o.last] = 1; o.cycling = false; o.last = undefined; o.dir = 0;
      }
      if (cel.count > 1) vm.dirty = true;
    }
    if (o.moving && o.dir && --o.stepWait <= 0) {
      o.stepWait = o.interval;
      const x = o.x + dx[o.dir] * step, y = o.y + dy[o.dir] * step;
      const edge = y < cel.h - 1 || (!o.ignoreHorizon && y <= vm.horizon) ? 1 :
        x + cel.w > WIDTH ? 2 : y >= HEIGHT ? 3 : x < 0 ? 4 : 0;
      if (edge) {
        if (!id) v[2] = edge;
        else { v[4] = id; v[5] = edge; }
      } else if (allowed(vm, id, x, y, cel.w)) {
        o.x = x; o.y = y; vm.dirty = true;
      }
    }
    if (!id) v[6] = o.dir;
  }
}
