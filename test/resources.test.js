import test from 'node:test';
import assert from 'node:assert/strict';
import { Resources, GAME_FILE } from '../src/sci/resources.js';
import { unpack } from '../src/sci/unpack.js';
import { buildResources } from '../fixtures/resources.js';

const bytes = (...a) => Uint8Array.from(a);
const word = n => [n & 255, n >> 8 & 255];
const end = new Array(6).fill(255);
const emptyWords = new Array(510).fill(0);

test('flat maps distinguish SCI01 words from SCI0 grammar, and allow ambiguous games to opt in', () => {
  const classic = buildResources('sci0', [['vocab', 900, [1, 0, 2, 0]]]);
  assert.equal(new Resources(classic).dialect, 'sci0');
  assert.equal(new Resources(classic, { dialect: 'sci01' }).dialect, 'sci01');
  const later = buildResources('sci01', [['vocab', 900, [...emptyWords, 0, 97, 0, 16, 0, 1]], ['script', 2, [7]]]);
  assert.equal(new Resources(later).dialect, 'sci01');
  assert.equal(new Resources(buildResources('sci01', [['vocab', 999, [65, 98, 0]]])).dialect, 'sci01');
  assert.throws(() => new Resources(classic, { dialect: 'sci32' }), /Unknown SCI dialect/);
});

test('early and middle SCI1 resolve the correct disk, including a missing first copy', () => {
  for (const [bits, era] of [[26, 'early'], [28, 'middle']]) {
    const id = word(11 << 11 | 4);
    const files = new Map([
      ['RESOURCE.MAP', bytes(...id, 0, 0, 0, 32, ...id, 1, 0, 0, 1 << (bits - 24), ...end)],
      ['RESOURCE.001', bytes(99, ...id, 6, 0, 2, 0, 0, 0, 10, 20)],
    ]);
    const r = new Resources(files);
    assert.equal(r.dialect, 'sci1');
    assert.equal(r.era, era);
    assert.deepEqual(r.get('palette', 4), bytes(10, 20));
    assert.equal(r.get('palette', 5), null);
    assert.deepEqual(r.list('palette'), [4]);
  }
});

test('directory tables disambiguate five and six byte entries, including 16-bit IDs and odd payloads', () => {
  for (const [dialect, count] of [['sci1', 5], ['sci11', 6]]) {
    const entries = Array.from({ length: count }, (_, i) => ['script', 65535 - i, i % 2 ? [i] : [i, 42]]);
    const files = buildResources(dialect, entries), r = new Resources(files);
    assert.equal(files.get('resource.map').length, 36);
    assert.equal(r.dialect, dialect);
    assert.equal(r.era, dialect === 'sci1' ? 'late' : 'sci11');
    for (const [, n, data] of entries) assert.deepEqual(r.get('script', n), bytes(...data));
    assert.equal(r.get('script', 65535), r.get('script', 65535));
    assert.deepEqual(r.list('script'), entries.map(e => e[1]).reverse());
  }
});

test('a final numeric ID of 65535 does not turn a directory into a flat map', () => {
  const files = buildResources('sci1', [['map', 65535, [7]]]);
  const resources = new Resources(files);
  assert.equal(resources.dialect, 'sci1');
  assert.deepEqual(resources.get('map', 65535), bytes(7));
  assert.equal(resources.get('map', 65536), null);
});

test('SCI1 detects EGA or VGA from a view and defaults to VGA without one', () => {
  const from = entries => new Resources(buildResources('sci1', entries));
  for (const flags of [0, 128, 192]) {
    const resources = from([['view', 11, [1, flags, 0, 0, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0]]]);
    assert.equal(resources.vga, !!flags);
  }
  assert.equal(from([['script', 0, [1]]]).vga, true);
});

test('six-byte tables can reference multiple disks or transitional SCI1.1 volumes', () => {
  const files = buildResources('sci1', [['heap', 0, [67]], ['script', 0, [45]]]);
  const volume = files.get('resource.000');
  files.set('resource.003', volume);
  files.delete('resource.000');
  const map = files.get('resource.map');
  map[14] |= 0x30;
  map[20] |= 0x30;
  volume[3] -= 4;
  volume[13] -= 4;
  const r = new Resources(files);
  assert.equal(r.dialect, 'sci11');
  assert.deepEqual(r.get('heap', 0), bytes(67));
  assert.deepEqual(r.get('script', 0), bytes(45));
});

test('separate message archives and loose patches override volumes in order', () => {
  const files = buildResources('sci11', [['message', 7, [0]], ['script', 2, [1]]]);
  const messages = buildResources('sci11', [['message', 7, [5]], ['message', 8, [6]]]);
  files.set('MESSAGE.MAP', messages.get('resource.map'));
  files.set('RESOURCE.MSG', messages.get('resource.000'));
  files.set('7.MSG', bytes(143, 2, 90, 91, 44));
  files.set('script.002', bytes(130, 0, 3));
  files.set('65535.MAP', bytes(144, 0, 7));
  files.set('7.CUR', bytes(136, 0, 12));
  files.set('0.HEP', bytes(145, 0, 8));
  files.set('4.AUD', bytes(141, 7, 83, 79, 76, 0, 0, 32, 0, 99));
  files.set('5.aud', bytes(82, 73, 70, 70, 2, 0, 0, 0));
  const r = new Resources(files);
  assert.deepEqual(r.get('message', 7), bytes(44));
  assert.deepEqual(r.get('message', 8), bytes(6));
  assert.deepEqual(r.get('script', 2), bytes(3));
  assert.deepEqual(r.get('map', 65535), bytes(7));
  assert.deepEqual(r.get('cursor', 7), bytes(12));
  assert.deepEqual(r.get('heap', 0), bytes(8));
  assert.deepEqual(r.get('audio', 4), files.get('4.AUD'));
  assert.deepEqual(r.get('audio', 5), files.get('5.aud'));
  for (const name of [...files.keys(), 'resource.aud', 'RESOURCE.SFX', '#0010101.011', '@0010101.011', '1.V56', '0001.p56'])
    assert.ok(GAME_FILE.test(name), name);
  for (const name of ['notes.txt', '../0.hep', '1.sav', '0.scr.tmp']) assert.ok(!GAME_FILE.test(name), name);
});

test('invalid directory boundaries, resource IDs and lengths fail before yielding partial data', () => {
  const game = () => buildResources('sci1', [['script', 1, [23]]]);
  const files = game();
  files.get('resource.map')[4]--;
  assert.throws(() => new Resources(files), /resource.map/);
  const missing = game();
  missing.delete('resource.000');
  assert.throws(() => new Resources(missing), /volumes/);
  for (const [field, error] of [[1, /header/], [3, /Truncated/], [5, /ends early/]]) {
    const files = game();
    files.get('resource.000')[field] += 5;
    assert.throws(() => new Resources(files).get('script', 1), error);
  }
});

test('SCI1.1 graphics patches accept long and short prefixes', () => {
  const files = buildResources('sci11', [['script', 0, [1]]]);
  files.set('2.V56', bytes(128, 128, 0, 2, ...new Array(24).fill(0), 14, 0, 1));
  files.set('3.P56', bytes(129, 0, 38, 0, 1));
  files.set('4.PAL', bytes(139, 128, 0, 1, 0, 50, 60, 70));
  const r = new Resources(files);
  assert.deepEqual(r.get('view', 2), bytes(14, 0, 1));
  assert.deepEqual(r.get('pic', 3), bytes(38, 0, 1));
  assert.deepEqual(r.get('palette', 4), bytes(50, 60, 70));
});

// Emit literal-only runs, with the 9/10/11/12-bit transitions counted
// independently by the number of data codes since clear.
function msb(codes) {
  const bytes = [];
  let bit = 0, n = 0;
  for (const code of codes) {
    const width = n < 254 ? 9 : n < 766 ? 10 : n < 1790 ? 11 : 12;
    for (let i = width - 1; i >= 0; i--, bit++) bytes[bit >> 3] |= (code >> i & 1) << (7 - (bit & 7));
    n = code === 256 ? 0 : n + 1;
  }
  return Uint8Array.from(bytes);
}

test('MSB LZW grows to 12 bits, expands overlapping copies and clears', () => {
  const stream = Array.from({ length: 4100 }, (_, i) => i & 255);
  const packed = msb([256, ...stream, 256, 65, 258, 259, 257]);
  assert.deepEqual(unpack(packed, stream.length + 6, 2, 'sci1'), bytes(...stream, 65, 65, 65, 65, 65, 65));
  assert.throws(() => unpack(msb([256, 258]), 1, 2, 'sci1'), /LZW/);
  assert.throws(() => unpack(msb([256, 65, 257]), 2, 2, 'sci1'), /LZW/);
  const huffman = bytes(2, 255, 0, 0x10, 65, 0, 0);
  for (const [version, method] of [['sci01', 2], ['sci1', 1]])
    assert.deepEqual(unpack(huffman, 2, method, version), bytes(65, 65));
  assert.throws(() => unpack(bytes(1, 255, 0, 0x20, 0), 1, 1, 'sci1'), /Huffman link/);
});

test('method 3 rebuilds loop tables, shared mirrored loops and interleaved VGA cel data', () => {
  const cel = [6, 0, 1, 0, 0, 0, 255];
  const fields = [18, 0, 2, 1, 2, 0, 0, 0, 0, 0, 1, 0, 1, ...cel, 6, 0];
  const packed = msb([...fields, 2, 130, 194, 10, 20, 30, 257]);
  assert.deepEqual(unpack(packed, 32, 3, 'sci1'), bytes(
    2, 128, 2, 0, 0, 0, 0, 0, 12, 0, 12, 0, 1, 0, 0, 0, 18, 0, ...cel, 0, 2, 10, 20, 130, 30, 194));
  assert.throws(() => unpack(msb([...fields, 19, 257]), 32, 3, 'sci1'), /graphics/);
});

test('method 4 restores the palette and both sides of a VGA picture bitmap', () => {
  const cel = [2, 0, 1, 0, 0, 0, 255];
  const colors = Array.from({ length: 1024 }, (_, i) => i & 255);
  const packed = msb([3, 0, ...word(1288), 2, 0, ...cel, ...colors, 0xf0, 9, 0xff, 10, 20, 2, 257]);
  const out = unpack(packed, 1307, 4, 'sci1');
  assert.deepEqual(out.subarray(0, 5), bytes(254, 2, 0, 1, 2));
  assert.deepEqual(out.subarray(262, 1286), bytes(...colors));
  assert.deepEqual(out.subarray(1286), bytes(0xf0, 9, 254, 1, 0, 0, 0, 11, 0, ...cel, 0, 2, 10, 20, 255));
  assert.throws(() => unpack(packed, 1290, 4, 'sci1'), /graphics/);
});

test('PKWARE DCL decodes both literal modes and rejects out-of-range history', () => {
  for (const method of [18, 19, 20]) {
    // Two literal bytes, then eleven bytes copied at distance two.
    const out = unpack(bytes(0, 4, 0x82, 0x24, 0x25, 0x8f, 0x80, 0x7f), 13, method, 'sci11');
    assert.equal(new TextDecoder().decode(out), 'AIAIAIAIAIAIA');
    assert.deepEqual(unpack(bytes(1, 6, 0x62), 1, method, 'sci11'), bytes(65));
  }
  assert.throws(() => unpack(bytes(0, 4, 255, 0), 4, 18, 'sci11'), /DCL copy/);
  assert.throws(() => unpack(bytes(1, 3), 1, 19, 'sci11'), /DCL header/);
  assert.throws(() => unpack(bytes(0, 4), 1, 20, 'sci11'), /ends early/);
});
