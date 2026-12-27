import test from 'node:test';
import assert from 'node:assert/strict';
import { VM, GameError } from '../src/sci/vm.js';
import { Resources } from '../src/sci/resources.js';
import { buildResources } from '../fixtures/resources.js';
import { vmFixture, vmField, vmSelector } from '../fixtures/vm.js';

const word = value => [value & 255, value >> 8 & 255];
const load = (dialect, entries, options) => new VM(new Resources(buildResources(dialect, entries), options));
const start = (dialect, ...program) => load(dialect, vmFixture(dialect, program));
function invoke(vm, obj, selector = 'play', ...args) {
  const result = vm.invoke(obj, selector, ...args).next();
  assert.equal(result.done, true);
  return result.value;
}

for (const dialect of ['sci0', 'sci01', 'sci1', 'sci11']) {
  test(dialect + ' resolves methods, relocated locals and writable fields through the class', () => {
    const vm = start(dialect, 0x87, 1, 0x65, vmField(dialect, 'x'), 0x6b, vmField(dialect, 'x'), 0x48);
    assert.equal(vm.resources.dialect, dialect);
    const game = vm.export(0, 0), cls = vm.classAddress(0);
    assert.equal(vm.parent(game), cls);
    assert.equal(vm.name(game), 'Starlight');
    assert.equal(vm.heap.r16(vm.load(0).locals), vm.get(game, 'name'));
    assert.equal(vm.method(game, vm.sel('play')), vm.export(0, 1));
    assert.equal(invoke(vm, game, 'play', 41), 42);
    assert.equal(vm.get(game, 'x'), 42);
    const clone = vm.clone(game), fromClass = vm.clone(cls);
    assert.equal(vm.parent(fromClass), cls);
    assert.equal(vm.info(fromClass), 1);
    assert.equal(invoke(vm, fromClass, 'replay', 1), 2);
    assert.equal(invoke(vm, clone, 'replay', 19), 20);
    assert.equal(invoke(vm, clone, 'x'), 20);
    assert.equal(vm.get(game, 'x'), 42);
    assert.equal(vm.isObject(clone), true);
    vm.disposeClone(clone);
    assert.equal(vm.isObject(clone), false);
  });
}

for (const dialect of ['sci01', 'sci1', 'sci11']) {
  test(dialect + ' keeps static code outside the heap and calls local procedures', () => {
    // link 1, push0, call +1, ret. The procedure returns the receiver.
    const vm = start(dialect, 0x3f, 1, 0x76, 0x41, 1, 0, 0x48, 0x5c, 0x48, ...new Uint8Array(50000));
    const raw = vm.resources.get('script', 0), before = raw.slice();
    const available = vm.heap.available, game = vm.export(0, 0);
    assert.ok(available - vm.heap.available < 128);
    assert.equal(invoke(vm, game), game);
    assert.deepEqual(raw, before);
  });

  test(dialect + ' decodes lofsa and lofss, debug records, self sends and an external kernel', () => {
    const debug = [0x7d, 65, 0, 0x7e, 1, 0], program = [...debug, 0x7a, 0x7c];
    const address = () => dialect === 'sci11' ? 74 : dialect === 'sci1' ? 4 : 4 - (66 + program.length + 3);
    program.push(0x74, ...word(address())); // lofss name
    program.push(0x43, 1, 4);               // callk 1, self, name
    program.push(0x39, vmSelector(dialect, 'message'), 0x76, 0x54, 4);
    program.push(0xa1, 1);                   // sag 1
    program.push(0x72, ...word(address()), 0x48);
    const vm = start(dialect, ...program), game = vm.export(0, 0);
    vm.kernel[1] = ([event, name]) => {
      assert.equal(event, game);
      assert.equal(vm.heap.string(name), 'Starlight');
      vm.set(event, 'message', 23);
    };
    assert.equal(invoke(vm, game), vm.get(game, 'name'));
    assert.equal(vm.heap.r16(vm.load(0).locals + 2), 23);
  });

  test(dialect + ' preserves method lookup in a fresh VM after serializing loaded scripts and clones', () => {
    const source = start(dialect, 0x63, vmField(dialect, 'y'), 0x48);
    const game = source.export(0, 0), clone = source.clone(game);
    source.set(clone, 'y', 27);
    const state = JSON.parse(JSON.stringify({
      scripts: [...source.scripts], classes: source.classes, clones: [...source.clones], fields: source.dumpFields(),
    }));
    const vm = new VM(source.resources);
    vm.heap.bytes.set(source.heap.bytes);
    vm.scripts = new Map(state.scripts);
    vm.classes = state.classes;
    vm.clones = new Set(state.clones);
    vm.loadFields(state.fields);
    assert.equal(invoke(vm, clone, 'replay'), 27);
  });
}

test('early SCI1 uses relative operands with narrow exports', () => {
  const vm = load('sci1', vmFixture('sci01', [0x72, ...word(4 - 69), 0x48]), { era: 'early' });
  const game = vm.export(0, 0);
  assert.equal(vm.heap.string(invoke(vm, game)), 'Starlight');
  assert.equal(vm.method(game, vm.sel('play')), vm.export(0, 1));
});

test('SCI1.1 can call exported code in another script and release that script', () => {
  const entries = vmFixture('sci11', [0x76, 0x47, 2, 0, 0, 0x48]); // calle 2 0
  entries.push(['script', 2, new Uint8Array([...word(14), 0, 0, 0, 0, 1, 0, 10, 0, 0x35, 97, 0x48, 0, 0, 0])]);
  entries.push(['heap', 2, new Uint8Array([6, 0, 0, 0, 0, 0, 0, 0])]);
  const vm = load('sci11', entries), game = vm.export(0, 0), available = vm.heap.available;
  assert.equal(invoke(vm, game), 97);
  vm.dispose(2);
  vm.reclaim();
  assert.equal(vm.heap.available, available);
  assert.equal(invoke(vm, game), 97);
});

test('SCI1.1 rejects unpaired scripts and invalid object or relocation tables before allocating', () => {
  const entries = vmFixture('sci11');
  assert.throws(() => load('sci11', entries.slice(0, -1)).load(0), /heap 0.*missing/);
  for (const [type, at, value] of [['heap', 2, 255], ['heap', 14, 0], ['heap', 86, 255], ['script', 42, 255]]) {
    const altered = vmFixture('sci11');
    altered.find(([name]) => name === type)[2][at] = value;
    const vm = load('sci11', altered), available = vm.heap.available;
    assert.throws(() => vm.load(0), GameError);
    assert.equal(vm.scripts.size, 0);
    assert.equal(vm.heap.available, available);
  }
});

test('SCI1.1 loads superclass methods from another script and keeps referenced classes alive', () => {
  const entries = vmFixture('sci11');
  const words = (...values) => values.flatMap(word);
  entries.find(([name]) => name === 'vocab')[2] = new Uint8Array(words(0, 1, 0, 0));
  const hep = entries.find(([name]) => name === 'heap')[2];
  hep[22] = 1; // Move the class in heap 0 to index 1. Game still inherits class 0.
  const play = vmSelector('sci11', 'play');
  entries.push(['script', 1, new Uint8Array([
    ...words(48, 0, 0, 0, ...Array.from({ length: 15 }, (_, n) => n), 1, play, 44),
    0x35, 96, 0x48, 0, 0, 0,
  ])]);
  entries.push(['heap', 1, new Uint8Array(words(36, 0,
    0x1234, 15, 8, 38, 0, 0, 0xffff, 0x8000, 0, 0, 0, 0, 0, 0, 0, 0, 0))]);
  const vm = load('sci11', entries), game = vm.export(0, 0);
  assert.equal(vm.parent(game), vm.classAddress(0));
  assert.equal(vm.scripts.size, 2);
  vm.dispose(1); vm.reclaim();
  assert.ok(vm.scripts.has(1));
  assert.equal(invoke(vm, game), 96);
});

test('SCI1.1 distinguishes equal SCR and HEP offsets and preserves a cloned instance until disposal', () => {
  const entries = vmFixture('sci11', [0x76, 0x47, 2, 1, 0, 0x48]);
  const words = (...values) => values.flatMap(word);
  // Only slot 8 is relocated. Both exports use offset 14.
  entries.push(['script', 2, new Uint8Array([
    ...words(18, 0, 0, 2, 14, 14, 0), 0x35, 77, 0x48, 0, ...words(1, 8),
  ])]);
  entries.push(['heap', 2, new Uint8Array(words(46, 5, 0, 0, 0, 0, 0,
    0x1234, 15, 0, 12, 0, 0xffff, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0))]);
  const vm = load('sci11', entries), game = vm.export(0, 0);
  assert.equal(invoke(vm, game), 77);
  const clone = vm.clone(vm.export(2, 0));
  vm.dispose(2); vm.reclaim();
  assert.ok(vm.scripts.has(2));
  vm.set(clone, 'x', 87);
  assert.equal(invoke(vm, clone, 'x'), 87);
  vm.disposeClone(clone); vm.reclaim();
  assert.equal(vm.scripts.has(2), false);
});

test('SCI01 and SCI1 expose a live class address through the species selector', () => {
  for (const dialect of ['sci01', 'sci1']) {
    const vm = start(dialect, 0x63, 0, 0x48), game = vm.export(0, 0);
    assert.equal(invoke(vm, game), vm.classAddress(0));
    assert.equal(invoke(vm, game, 'species'), vm.classAddress(0));
  }
});

test('a failed class lookup rolls back the script, fields and heap allocation', () => {
  const entries = vmFixture('sci11');
  entries.find(([name]) => name === 'heap')[2][54] = 37; // unknown class in game.superClass
  const vm = load('sci11', entries), available = vm.heap.available;
  assert.throws(() => vm.load(0), /unknown class 37/);
  assert.equal(vm.scripts.size, 0);
  assert.equal(vm.heap.available, available);
  assert.equal(vm.classes[0].address, 0);
  assert.deepEqual(vm.dumpFields(), []);
});

test('SCI1 accepts a wide table whose count includes the upper words', () => {
  const entries = vmFixture('sci1', [0x35, 17, 0x48]);
  const script = entries.find(([name]) => name === 'script')[2];
  for (let p = 0; p + 4 <= script.length; p += script[p + 2] + script[p + 3] * 256) {
    if (script[p] !== 7) continue;
    script[p + 4] = 4;
    break;
  }
  const vm = load('sci1', entries), game = vm.export(0, 0);
  assert.equal(invoke(vm, game), 17);
  assert.equal(vm.export(0, 1), vm.method(game, vm.sel('play')));
});
