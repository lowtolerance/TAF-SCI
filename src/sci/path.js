// SCI1 / SCI1.1 AvoidPath. Compute a route in the 320 x 190 playfield,
// regardless of the display resolution or terminal cell dimensions.
import { signed } from './vm.js';

const WIDTH = 320, HEIGHT = 190, AREA = WIDTH * HEIGHT;
const TOTAL = 0, NEAREST = 1, CONTAINED = 3;
const END = 0x7777, MAX_POINTS = 2048, MAX_POLYGONS = 64;
const point = (x, y) => ({ x: signed(x), y: signed(y) });
const unpack = i => ({ x: i % WIDTH, y: Math.floor(i / WIDTH) });

function readPoints(heap, address, count) {
  if (!address || count < 3 || count > MAX_POINTS) return;
  // Both arrays within a script and stand-alone heap allocations are legal.
  let end = 0;
  for (const [base, length] of heap.used)
    if (address >= base && address < base + length) { end = base + length; break; }
  const vertices = [];
  for (let i = address; i + 4 <= end && vertices.length <= MAX_POINTS; i += 4) {
    const x = heap.r16(i);
    if (count === undefined && x === END) return vertices.length >= 3 ? vertices : undefined;
    vertices.push(point(x, heap.r16(i + 2)));
    if (vertices.length === count) return vertices;
  }
}

function polygon(vm, obj) {
  if (!vm.isObject(obj)) return;
  const kind = vm.get(obj, 'type'), type = kind & ~0x10;
  if (type > CONTAINED) return;
  const vertices = readPoints(vm.heap, vm.get(obj, 'points'), vm.get(obj, 'size'));
  if (vertices) return { vertices, type, merged: !!(kind & 0x10) };
}

// The point test includes edges. A half-open y interval counts each crossing once.
function contains(vertices, p) {
  let inside = false, a = vertices.at(-1);
  for (const b of vertices) {
    const cross = (p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x);
    if (!cross && (p.x - a.x) * (p.x - b.x) <= 0 && (p.y - a.y) * (p.y - b.y) <= 0) return true;
    if ((a.y > p.y) !== (b.y > p.y) && (cross < 0) === (b.y > a.y)) inside = !inside;
    a = b;
  }
  return inside;
}

// Scan-convert each polygon independently. Preserve its boundary as a
// walkable edge so movers can approach a wall or follow its perimeter.
function raster(vertices, contained, blocked, row) {
  const crossings = [];
  for (let y = 0; y < HEIGHT; y++) {
    crossings.length = 0;
    let a = vertices.at(-1);
    for (const b of vertices) {
      if ((a.y > y) !== (b.y > y)) crossings.push(a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y));
      a = b;
    }
    if (!crossings.length && !contained) continue;
    row.fill(0);
    crossings.sort((a, b) => a - b);
    for (let i = 1; i < crossings.length; i += 2) {
      const left = Math.max(0, Math.ceil(crossings[i - 1])), right = Math.min(WIDTH, Math.floor(crossings[i]) + 1);
      if (left < right) row.fill(1, left, right);
    }
    for (const b of vertices) {
      if (a.y === y && b.y === y) {
        const left = Math.max(0, Math.min(a.x, b.x)), right = Math.min(WIDTH, Math.max(a.x, b.x) + 1);
        if (left < right) row.fill(2, left, right);
      } else if (a.y !== b.y && (a.y - y) * (b.y - y) <= 0) {
        const x = a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y);
        if (Number.isInteger(x) && x >= 0 && x < WIDTH) row[x] = 2;
      }
      a = b;
    }
    for (let x = 0; x < WIDTH; x++) if (row[x] === (contained ? 0 : 1)) blocked[y * WIDTH + x] = 1;
  }
}

function closest(p, blocked) {
  let best = -1, distance = Infinity;
  for (let i = 0; i < AREA; i++) {
    if (blocked[i]) continue;
    const d = (i % WIDTH - p.x) ** 2 + (Math.floor(i / WIDTH) - p.y) ** 2;
    if (d < distance) { best = i; distance = d; }
    if (!d) break;
  }
  return best;
}

function clear(a, b, blocked) {
  const dx = b.x - a.x, dy = b.y - a.y, steps = Math.max(Math.abs(dx), Math.abs(dy));
  let x = a.x, y = a.y;
  for (let i = 1; i <= steps; i++) {
    const nx = a.x + Math.round(dx * i / steps), ny = a.y + Math.round(dy * i / steps);
    if (blocked[ny * WIDTH + nx] || blocked[y * WIDTH + nx] || blocked[ny * WIDTH + x]) return false;
    x = nx; y = ny;
  }
  return true;
}

// Each pixel enters the queue at most once. Keep only waypoints where the
// mover would lose its line of sight to the remaining route.
function route(from, to, blocked) {
  const start = unpack(from), end = unpack(to);
  if (clear(start, end, blocked)) return [start, end];
  const queue = new Uint16Array(AREA), prior = new Int32Array(AREA).fill(-1);
  let head = 0, tail = 0;
  queue[tail++] = prior[from] = from;
  while (head < tail && prior[to] < 0) {
    const index = queue[head++], x = index % WIDTH;
    for (let dy = -WIDTH; dy <= WIDTH; dy += WIDTH) {
      for (let dx = -1; dx <= 1; dx++) {
        const next = index + dx + dy;
        if (x + dx < 0 || x + dx >= WIDTH || next < 0 || next >= AREA || prior[next] >= 0) continue;
        if (blocked[next] || blocked[index + dx] || blocked[index + dy]) continue;
        prior[next] = index;
        queue[tail++] = next;
      }
    }
  }
  if (prior[to] < 0) return [start, start];
  const reverse = [];
  for (let i = to; i !== from; i = prior[i]) reverse.push(unpack(i));
  const result = [start];
  for (let i = reverse.length - 2; i >= 0; i--) {
    if (!clear(result.at(-1), reverse[i], blocked)) result.push(reverse[i + 1]);
  }
  result.push(end);
  return result;
}

function writePath(heap, points) {
  const address = heap.alloc((points.length + 1) * 4);
  if (!address) return 0;
  let dest = address;
  for (const { x, y } of points) {
    heap.w16(dest, x); heap.w16(dest + 2, y);
    dest += 4;
  }
  heap.w16(dest, END); heap.w16(dest + 2, END);
  return address;
}

export function avoidPath({ vm }, args, values) {
  const start = point(args[0], args[1]);
  if (args.length === 3) {
    const poly = polygon(vm, args[2]);
    return poly ? +contains(poly.vertices, start) : 0;
  }
  if (args.length < 6 || args.length > 8) return 0;
  const end = point(args[2], args[3]), list = args[4] ? values(args[4]) : [];
  if (!list.length) return writePath(vm.heap, [start, end]);
  if (list.length > MAX_POLYGONS) return 0;
  const blocked = new Uint8Array(AREA), row = new Uint8Array(WIDTH);
  let appendEnd = false, remaining = MAX_POINTS;
  for (const obj of list) {
    const poly = polygon(vm, obj);
    if (!poly || (remaining -= poly.vertices.length) < 0) return 0;
    if (poly.merged) continue;
    const { vertices } = poly;
    let type = poly.type;
    if (args[6] === 0) { // keyboard movement
      if (type === TOTAL) continue;
      if (type === NEAREST) type = TOTAL;
    }
    if (type === TOTAL && (contains(vertices, start) || contains(vertices, end))) continue;
    if (type === NEAREST && contains(vertices, end)) appendEnd = true;
    raster(vertices, type === CONTAINED, blocked, row);
  }
  const from = closest(start, blocked), to = closest(end, blocked);
  if (from < 0 || to < 0) return writePath(vm.heap, [start, start]);
  const path = route(from, to, blocked);
  const differs = (a, b) => a.x !== b.x || a.y !== b.y;
  if (appendEnd && differs(path.at(-1), end) && !differs(path.at(-1), unpack(to))) path.push(end);
  if (differs(path[0], start)) path.unshift(start);
  return writePath(vm.heap, path);
}

const cross = (u, v) => u.x * v.y - u.y * v.x;
const delta = (a, b) => ({ x: b.x - a.x, y: b.y - a.y });
const area = ring => ring.reduce((sum, p, i) => sum + cross(p, ring[(i + 1) % ring.length]), 0);
const key = p => Math.round(p.x * 1e6) + ',' + Math.round(p.y * 1e6);

// Split edge a-b at its crossings with the other polygon. For collinear
// edges the two endpoints are potential cuts, including shared boundaries.
function cuts(a, b, other) {
  const dir = delta(a, b), points = new Set([0, 1]);
  const add = t => { if (t > 0 && t < 1) points.add(t); };
  let c = other.at(-1);
  for (const d of other) {
    const edge = delta(c, d), gap = delta(a, c);
    const det = cross(dir, edge);
    if (det) {
      const u = cross(gap, dir) / det;
      if (u >= 0 && u <= 1) add(cross(gap, edge) / det);
    } else if (!cross(gap, dir)) {
      for (const p of [c, d]) add(dir.x ? (p.x - a.x) / dir.x : (p.y - a.y) / dir.y);
    }
    c = d;
  }
  return [...points].sort((x, y) => x - y).map(t => ({ x: a.x + dir.x * t, y: a.y + dir.y * t }));
}

// A segment belongs to the union's boundary when a point just outside it
// also lies outside the other polygon. Stitch the surviving directed edges
// into a single outline. Leave disjoint or multi-ring shapes separate.
function combine(first, second, budget) {
  const sign = Math.sign(area(first)), edges = new Map();
  if (sign !== Math.sign(area(second))) second.reverse();
  for (const [ring, other] of [[first, second], [second, first]]) {
    let a = ring.at(-1);
    for (const b of ring) {
      if (key(a) === key(b)) continue;
      const { x, y } = delta(a, b), epsilon = sign * 1e-5 / Math.hypot(x, y);
      const parts = cuts(a, b, other);
      budget.left -= parts.length * other.length;
      if (budget.left < 0) return null;
      for (let i = 1; i < parts.length; i++) {
        const p = parts[i - 1], q = parts[i], start = key(p);
        if (start === key(q)) continue;
        if (contains(other, { x: (p.x + q.x) / 2 + y * epsilon, y: (p.y + q.y) / 2 - x * epsilon })) continue;
        if (edges.has(start) && key(edges.get(start)) !== key(q)) return first;
        edges.set(start, q);
        if (edges.size > MAX_POINTS) return null;
      }
      a = b;
    }
  }
  const outline = [];
  const origin = edges.keys().next().value;
  let at = origin;
  while (edges.has(at)) {
    const p = edges.get(at);
    edges.delete(at);
    at = key(p);
    const rounded = { x: Math.round(p.x), y: Math.round(p.y) };
    if (!outline.length || key(outline.at(-1)) !== key(rounded)) outline.push(rounded);
  }
  if (edges.size || at !== origin || outline.length < 3) return first;
  if (key(outline[0]) === key(outline.at(-1))) outline.pop();
  const simple = outline.filter((p, i) =>
    cross(delta(outline.at(i - 1), p), delta(p, outline[(i + 1) % outline.length])));
  return simple.length < 3 ? first : simple;
}

export function mergePoly({ vm }, [data, list], values) {
  let ring = readPoints(vm.heap, data);
  if (!ring || !area(ring)) return 0;
  const objects = list ? values(list) : [];
  if (objects.length > MAX_POLYGONS) return 0;
  const budget = { left: 4000000 }, merged = [];
  let remaining = MAX_POINTS - ring.length;
  for (const obj of objects) {
    const poly = polygon(vm, obj);
    if (!poly || (remaining -= poly.vertices.length) < 0) return 0;
    if (poly.merged || !area(poly.vertices)) continue;
    const result = combine(ring, poly.vertices, budget);
    if (!result) return 0;
    if (result !== ring) merged.push([obj, poly.type]);
    ring = result;
  }
  const address = writePath(vm.heap, ring);
  if (address) for (const [obj, type] of merged) vm.set(obj, 'type', type | 0x10);
  return address;
}
