import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgiEngine, AGI_FILE, isAgiGame } from '../src/agi/engine.js';
import { agiFixture } from '../src/agi/fixture.js';
import { drawPicture, readCel, stamp } from '../src/agi/art.js';
import { inventory, parse, readLogic, readResource, vocabulary } from '../src/agi/resources.js';
import { memoryStorage } from '../src/sci/engine.js';

function play(files = agiFixture(), storage = memoryStorage()) {
  let now = 0;
  const vm = new AgiEngine(files, { clock: { now: () => now }, storage, random: () => .5 });
  function run(elapsed = 100) { now += elapsed; return vm.run(); }
  function text() { return vm.frame().glyphs.map(g => g.ch).join(''); }
  function enter(line = '') {
    for (const char of line + '\r') vm.key(char.charCodeAt());
    run();
    return text();
  }
  run(0);
  return { vm, text, enter, run };
}

// No messages or other resources. Small programs exercise opcodes independently
// from the game assembler and the UI.
function program(...code) {
  return new Map([
    ['logdir', Uint8Array.of(0, 0, 0)],
    ['vol.0', Uint8Array.of(0x12, 0x34, 0, code.length + 5, 0, code.length, 0, ...code, 0, 2, 0)],
  ]);
}

test('AGI PC v2 discovery handles disk names and maps, preserving SCI precedence', () => {
  assert.equal(isAgiGame(['LOGDIR', 'VOL.0']), true);
  assert.equal(isAgiGame(['logdir', 'vol.0', 'RESOURCE.MAP']), false);
  assert.equal(isAgiGame(['prefixdir', 'prefixvol.0']), false);
  assert.equal(isAgiGame(['logdir']), false);
  assert.equal(AGI_FILE.test('VOL.15'), true);
  assert.equal(AGI_FILE.test('VOL.16'), false);
  assert.equal(AGI_FILE.test('../object'), false);
  const files = new Map(Array.from(agiFixture(), ([name, data]) => [name.toUpperCase(), data]));
  assert.equal(isAgiGame(files), true);
  assert.match(play(files).text(), /LOCK ROOM/);
});

test('AGI two-room adventure runs parser, dialog, inventory, sound flag and room logic', () => {
  const files = agiFixture(), { vm, text, enter, run } = play(files);
  assert.equal(vm.v[0], 1);
  assert.match(text(), /LOCK ROOM/);
  assert.equal(vm.frame().vis.length, 320 * 200);
  assert.ok(vm.frame().vis.some((pixel, i) => pixel * 17 !== vm.frame().bare[i]));
  assert.match(enter('Open the Door!'), /locked/);
  enter();
  assert.match(enter('look'), /brass key/i);
  vm.click(10, 10); run();
  assert.match(enter('take key'), /take the key/);
  assert.equal(vm.rooms[0], 255);
  assert.equal(vm.songs.top.number, 0);
  run(99);
  assert.equal(vm.f[40], 0);
  run(1);
  assert.equal(vm.f[40], 1);
  assert.equal(vm.songs.top, null);
  enter();
  assert.match(enter('open door'), /escaped/i);
  assert.deepEqual([...vm.v.slice(0, 2)], [2, 1]);
  assert.equal(play(files).vm.rooms[0], 1);
});

test('AGI actor movement uses the game clock, PC scan codes and scaled pointer targets', () => {
  const { vm, run } = play();
  const ego = vm.objects[0], x = ego.x, y = ego.y, version = vm.surface.version;
  vm.key(0x4d00); run(99);
  assert.equal(ego.x, x); assert.equal(vm.surface.version, version);
  run(1); assert.equal(ego.x, x + 1);
  vm.key(0x4d00); run(); assert.equal(ego.x, x + 1);
  vm.click(2 * (x + 2 + (vm.cel(ego).w >> 1)), y + 8);
  run(); run();
  assert.equal(ego.x, x + 2);
  assert.equal(ego.y, y);
  assert.equal(ego.dir, 0);
});

test('AGI single-slot checkpoint is caller scoped, cancelable, and survives a new interpreter', () => {
  const storage = memoryStorage(), files = agiFixture(), first = play(files, storage);
  first.enter('take key'); first.enter();
  first.enter('save'); first.vm.key(27); first.run();
  assert.deepEqual(storage.list(), []);
  first.enter('save'); assert.match(first.enter(), /Game saved/);
  assert.equal(storage.list().length, 1);
  const second = play(files, storage);
  second.enter('restore'); assert.match(second.enter(), /Game restored/);
  second.enter();
  assert.equal(second.vm.rooms[0], 255);
  assert.match(second.enter('open door'), /escaped/i);
  const third = play(files, storage);
  storage.write(storage.list()[0], '{"format":"TAF AGI 1","title":"AGI v2","elapsed":0}');
  third.enter('restore'); assert.match(third.enter(), /Could not restore/);
  assert.equal(third.vm.rooms[0], 1);
});

test('AGI lexical data handles shared prefixes, multi-word groups, ignored words and object records', () => {
  const dict = vocabulary(agiFixture().get('words.tok'));
  dict.set('pick up', 2);
  assert.deepEqual(parse('Pick up the key.', dict).groups, [2, 3]);
  assert.equal(parse('take bike', dict).unknown, 2);
  const bytes = Uint8Array.of(...new Uint8Array(52), 0, 30, 157, 1, 0, 1, 156, 0, 7);
  assert.deepEqual([...vocabulary(bytes)], [['ab', 256], ['ac', 7]]);
  const data = Uint8Array.of(3, 0, 2, 3, 0, 255, 70, 111, 120, 0);
  for (const b of [data, data.map((n, i) => n ^ 'Avis Durgan'.charCodeAt(i))]) {
    const { names, rooms } = inventory(b);
    assert.deepEqual(names, ['Fox']); assert.equal(rooms[0], 255);
  }
});

test('AGI condition groups, negation, flags, arithmetic and controller binding', () => {
  const { vm, run } = play(program(
    3, 31, 250, 5, 31, 10,
    255, 252, 1, 31, 3, 1, 31, 4, 252, 253, 7, 32, 255, 2, 0, 12, 33,
    121, 0, 59, 10, 255, 12, 10, 255, 2, 0, 12, 34, 0));
  assert.equal(vm.v[31], 4);
  assert.equal(vm.f[33], 1);
  assert.equal(vm.f[34], 0);
  vm.key(0x3b00); run();
  assert.equal(vm.f[34], 1);
});

test('AGI picture and sprite planes handle fills, control lines, mirrors and priority occlusion', () => {
  const picture = drawPicture(Uint8Array.of(
    240, 3, 246, 0, 2, 159, 2, 240, 5, 248, 0, 0,
    241, 242, 10, 246, 1, 4, 3, 4, 255));
  assert.equal(picture.vis[0], 5);
  assert.equal(picture.vis[320], 3);
  assert.equal(picture.vis[480], 15);
  const view = Uint8Array.of(1, 1, 2, 0, 0, 9, 0, 9, 0, 1, 3, 0, 2, 1, 128, 17, 33, 0);
  const a = readCel(view, 0, 0), b = readCel(view, 1, 0);
  assert.deepEqual([...a.px], [1, 2]); assert.deepEqual([...b.px], [2, 1]);
  stamp(picture, b, 0, 4, 4);
  assert.deepEqual([...picture.vis.slice(640, 642)], [2, 15]);
});

test('AGI malformed data, recursion, and infinite loops fail within explicit budgets', () => {
  assert.throws(() => readResource(agiFixture(), 'log', 250), /directory entry/);
  assert.throws(() => readLogic(Uint8Array.of(255, 255)), /logic message/);
  assert.throws(() => readCel(Uint8Array.of(0, 0, 1), 0, 0), /word offset/);
  assert.throws(() => drawPicture(Uint8Array.of(246, 0)), /Truncated/);
  assert.throws(() => play(program(22, 0, 0)), /stack full/);
  assert.throws(() => play(program(254, 253, 255)), /cycle budget/);
  assert.throws(() => play(program(18, 0)), /room loop/);
  assert.throws(() => play(program(250)), /truncated AGI action/);
});
