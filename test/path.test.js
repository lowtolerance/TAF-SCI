import test from 'node:test';
import assert from 'node:assert/strict';
import { avoidPath, mergePoly } from '../src/sci/path.js';
import { Heap, signed } from '../src/sci/vm.js';

function setup() {
  const heap = new Heap(), objects = new Map();
  const vm = { heap, isObject: a => objects.has(a), get: (a, name) => objects.get(a)[name],
    set: (a, name, value) => { objects.get(a)[name] = value; } };
  const call = (...args) => avoidPath({ vm }, args, () => [...objects.keys()]);
  function polygon(type, vertices) {
    const id = objects.size + 1, points = heap.alloc(vertices.length * 4);
    vertices.flat().forEach((v, i) => heap.w16(points + i * 2, v));
    objects.set(id, { type, size: vertices.length, points });
    return id;
  }
  function route(x, y, u, v, level = 1) {
    const before = heap.available, address = call(x, y, u, v, 1, objects.size, level), path = [];
    assert.ok(address);
    for (let i = address; i < address + heap.used.get(address); i += 4) {
      const pair = [signed(heap.r16(i)), signed(heap.r16(i + 2))];
      if (i === address + heap.used.get(address) - 4) assert.deepEqual(pair, [0x7777, 0x7777]);
      else path.push(pair);
    }
    heap.release(address);
    assert.equal(heap.available, before);
    return path;
  }
  const merge = address => mergePoly({ vm }, [address, 1, objects.size], () => [...objects.keys()]);
  function union(vertices) {
    const source = heap.alloc(vertices.length * 4 + 4);
    [...vertices.flat(), 0x7777, 0x7777].forEach((v, i) => heap.w16(source + 2 * i, v));
    const result = merge(source), shape = [];
    assert.ok(result && result !== source);
    for (let i = result; i < result + heap.used.get(result); i += 4)
      shape.push([signed(heap.r16(i)), signed(heap.r16(i + 2))]);
    assert.deepEqual(shape.pop(), [0x7777, 0x7777]);
    heap.release(result); heap.release(source);
    return shape;
  }
  return { heap, polygon, call, route, objects, merge, union };
}

const box = [[10, 10], [30, 10], [30, 30], [10, 30]];

test('AvoidPath point tests include edges and vertices, respect concavity and ignore access type', () => {
  const { polygon, call } = setup();
  const shape = polygon(3, [[-2, 0], [20, 0], [20, 5], [5, 5], [5, 20], [-2, 20]]);
  for (const [x, y] of [[-2, 0], [0, 8], [8, 0], [5, 5], [5, 19]]) assert.equal(call(x, y, shape), 1);
  for (const [x, y] of [[6, 6], [21, 0], [-3, 8]]) assert.equal(call(x, y, shape), 0);
  assert.equal(call(0, 0, 99), 0);
});

test('AvoidPath avoids a barred polygon, shortens paths and clips an unreachable destination', () => {
  const { route, polygon } = setup();
  assert.deepEqual(route(-1, 20, 40, 20), [[-1, 20], [40, 20]]);
  polygon(2, box);
  const path = route(0, 20, 40, 20);
  assert.deepEqual(path[0], [0, 20]);
  assert.deepEqual(path.at(-1), [40, 20]);
  assert.ok(path.length > 2 && path.length < 10);
  assert.ok(path.some(([, y]) => y <= 10 || y >= 30));
  for (let i = 1; i < path.length; i++) {
    const [x, y] = path[i - 1], [u, v] = path[i];
    for (let j = 0; j <= 40; j++) {
      const px = Math.round(x + (u - x) * j / 40), py = Math.round(y + (v - y) * j / 40);
      assert.ok(px <= 10 || px >= 30 || py <= 10 || py >= 30);
    }
  }
  assert.deepEqual(route(0, 20, 11, 20).at(-1), [10, 20]);
  assert.deepEqual(route(0, 5, 40, 5), [[0, 5], [40, 5]]);
});

test('AvoidPath distinguishes contained, nearest, total and keyboard movement', () => {
  const { polygon, objects, route } = setup();
  const id = polygon(3, box);
  assert.deepEqual(route(20, 20, 40, 20).at(-1), [30, 20]);
  objects.get(id).type = 1;
  assert.deepEqual(route(0, 20, 12, 20).slice(-2), [[10, 20], [12, 20]]);
  objects.get(id).type = 0;
  assert.deepEqual(route(0, 20, 12, 20), [[0, 20], [12, 20]]);
  assert.ok(route(0, 20, 40, 20).length > 2);
  assert.deepEqual(route(0, 20, 40, 20, 0), [[0, 20], [40, 20]]);
});

test('AvoidPath reports no progress for separated regions and rejects stale or oversized inputs', () => {
  const { heap, polygon, call, route, objects } = setup();
  const id = polygon(2, [[10, -5], [20, -5], [20, 195], [10, 195]]);
  assert.deepEqual(route(5, 5, 25, 5), [[5, 5], [5, 5]]);
  objects.get(id).size = 65535;
  assert.equal(call(5, 5, 25, 5, 1, 1), 0);
  objects.get(id).size = 4;
  heap.release(objects.get(id).points);
  assert.equal(call(15, 50, id), 0);
  assert.equal(call(5, 5, 25, 5, 1, 1), 0);
});

test('MergePoly forms a concave outline and flags only intersecting polygons', () => {
  const { polygon, union, objects } = setup();
  const overlap = polygon(2, [[20, 20], [20, 40], [40, 40], [40, 20]]); // opposite winding
  const disjoint = polygon(3, [[60, 50], [70, 50], [70, 60], [60, 60]]);
  const points = union(box);
  assert.deepEqual(new Set(points), new Set([[10, 10], [30, 10], [30, 20], [40, 20],
    [40, 40], [20, 40], [20, 30], [10, 30]]));
  assert.equal(objects.get(overlap).type, 0x12);
  assert.equal(objects.get(disjoint).type, 3);
});

test('MergePoly handles coincident edges and contained polygons', () => {
  const { polygon, union, objects } = setup();
  const adjacent = polygon(1, [[-5, 10], [10, 10], [10, 30], [-5, 30]]);
  const inside = polygon(0, [[12, 12], [15, 12], [12, 15]]);
  const points = union(box);
  assert.deepEqual(new Set(points), new Set([[-5, 10], [30, 10], [30, 30], [-5, 30]]));
  assert.equal(objects.get(adjacent).type, 0x11);
  assert.equal(objects.get(inside).type, 0x10);
});

test('MergePoly stops at allocation bounds and leaves the input unchanged on failure', () => {
  const { heap, polygon, merge, objects } = setup();
  const id = polygon(2, box), data = objects.get(id).points;
  assert.equal(merge(data), 0); // point array has no terminator
  assert.equal(objects.get(id).type, 2);
  heap.release(data);
  assert.equal(merge(data), 0);
});
