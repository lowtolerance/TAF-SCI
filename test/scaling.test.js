import test from 'node:test';
import assert from 'node:assert/strict';
import { scaleCel, scaledCel } from '../src/sci/scaling.js';
import { readView } from '../src/sci/art.js';
import { vgaFixture } from '../fixtures/vga.js';

const cel = { w: 4, h: 2, dx: -3, dy: 2, clear: 255, px: Uint8Array.of(1, 2, 3, 255, 4, 5, 6, 7) };
function vmFor(horizon = 90) {
  const room = { vanishingY: horizon };
  return {
    dialect: 'sci11',
    scripts: new Map([[0, { locals: 100, localCount: 3 }]]),
    heap: { r16: address => address === 104 && room },
    has: (obj, name) => name in obj, isObject: obj => obj === room,
    get: (obj, name) => obj[name] ?? 0, gets: (obj, name) => obj[name] ?? 0,
    set: (obj, name, value) => { obj[name] = value; },
  };
}

test('SCI1.1 scales sprite displacement and indices per axis without changing the cached cel', () => {
  const actor = { scaleSignal: 1, scaleX: 64, scaleY: 256 };
  const copy = scaledCel(vmFor(), actor, cel);
  assert.deepEqual(copy, { w: 2, h: 4, dx: -1, dy: 4, clear: 255, px: Uint8Array.of(1, 255, 1, 255, 4, 7, 4, 7) });
  assert.deepEqual([...cel.px], [1, 2, 3, 255, 4, 5, 6, 7]);
  assert.equal(scaleCel(cel), cel);
  assert.equal(scaleCel(cel, 0, 64).px.length, 0);
  assert.equal(scaleCel(cel, 32767, 32767).px.length, 320 * 200);
});

test('global scaling projects from room vanishingY and updates both scale selectors', () => {
  const actor = { scaleSignal: 3, maxScale: 256, y: 115 }, vm = vmFor();
  assert.equal(scaledCel(vm, actor, cel).h, 1);
  assert.deepEqual([actor.scaleX, actor.scaleY], [64, 64]);
  actor.y = 190;
  assert.equal(scaledCel(vm, actor, cel).h, 4);
  assert.deepEqual([actor.scaleX, actor.scaleY], [256, 256]);
  actor.y = 140;
  assert.equal(scaledCel(vm, actor, cel), cel);
  assert.equal(scaledCel(vmFor(190), actor, cel), cel);
});

test('earlier games, unscaled actors and fixed-size SCI1.1 VIEWs retain native pixels', () => {
  const actor = { scaleSignal: 1, scaleX: 64, scaleY: 64 }, vm = vmFor();
  for (const dialect of ['sci0', 'sci01', 'sci1']) assert.equal(scaledCel({ dialect }, actor, cel), cel);
  assert.equal(scaledCel(vm, {}, cel), cel);
  const view = vgaFixture('sci11').find(([kind]) => kind === 'view')[2];
  view[3] = 1;
  const fixed = readView(view, { version: 'sci11' })[0][0];
  assert.equal(scaledCel(vm, actor, fixed), fixed);
});
