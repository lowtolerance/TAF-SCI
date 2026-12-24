import test from 'node:test';
import assert from 'node:assert/strict';
import { unpack } from '../src/sci/unpack.js';
import { readView, drawPicture } from '../src/sci/art.js';
import { compileSaid, Parser } from '../src/sci/parser.js';
import { encodeSixel } from '../src/taf/sixel.js';
import { Resources } from '../src/sci/resources.js';
import { priorityAt } from '../src/sci/kernel.js';
import { Screen } from '@lowtolerance/taf/term/screen';
import { CellRenderer, COLORS } from '../src/taf/cells.js';
import { Heap } from '../src/sci/vm.js';

const sample = n => Uint8Array.from({ length: n }, (_, i) => i % 7 ? 'the quick brown fox '.charCodeAt((i * i >> 3) % 20) : i & 255);

function packLzw(data) {
  const out = [];
  let bit = 0, width = 9, limit = 0x1ff, next = 0x102, table = [];
  const put = code => { for (let i = 0; i < width; i++, bit++) out[bit >> 3] = (out[bit >> 3] ?? 0) | (code >> i & 1) << (bit & 7); };
  for (let at = 0; at < data.length;) {
    if (next > 4090) { put(0x100); width = 9; limit = 0x1ff; next = 0x102; table = []; }
    let best = data[at], length = 1;
    for (const [code, [start, n]] of table.entries()) {
      if (n <= length || at + n > data.length) continue;
      let same = true;
      for (let i = 0; i < n && same; i++) same = data[start + i] === data[at + i];
      if (same) { best = code + 0x102; length = n; }
    }
    put(best);
    if (next > limit && width < 12) { width++; limit = limit * 2 + 1; }
    if (next <= limit) { table.push([at, length + 1]); next++; }
    at += length;
  }
  put(0x101);
  return Uint8Array.from([...out, 0, 0]);
}

test('LZW unpacks through code growth and resets', () => {
  for (const size of [1, 300, 5000, 20000]) assert.deepEqual(unpack(packLzw(sample(size)), size, 1), sample(size));
});

test('Huffman unpacks tree values and escaped bytes', () => {
  // One root: left is the letter e, right with no link escapes to a literal byte.
  const data = [101, 101, 200, 101, 7], bits = [];
  for (const v of data) v === 101 ? bits.push(0) : bits.push(1, ...Array.from({ length: 8 }, (_, i) => v >> 7 - i & 1));
  bits.push(1, ...Array.from({ length: 8 }, (_, i) => 255 >> 7 - i & 1));
  const packed = [2, 255, 0, 0x10, 101, 0];
  for (let i = 0; i < bits.length; i += 8) packed.push(bits.slice(i, i + 8).reduce((n, b, k) => n | b << 7 - k, 0));
  assert.deepEqual([...unpack(Uint8Array.from(packed), data.length, 2)], data);
});

test('newer or missing resource files are refused clearly', () => {
  assert.throws(() => new Resources(new Map()), /No resource.map/);
  assert.throws(() => new Resources(new Map([['resource.map', Uint8Array.from([0x80, 6, 0, 0x81, 9, 0, 255, 9])]])), /SCI0/);
  assert.throws(() => unpack(new Uint8Array(4), 4, 3), /newer than SCI0/);
});

test('views decode runs and mirrored loops', () => {
  const cel = [3, 0, 2, 0, 1, 0, 15, 0x12, 0x2f, 0x33];
  const view = readView(Uint8Array.from([2, 0, 2, 0, 0, 0, 0, 0, 12, 0, 18, 0, 1, 0, 0, 0, 24, 0, 1, 0, 0, 0, 24, 0, ...cel]));
  assert.deepEqual([...view[0][0].px], [2, 15, 15, 3, 3, 3]);
  assert.deepEqual([...view[1][0].px], [15, 15, 2, 3, 3, 3]);
  assert.equal(view[1][0].dx, -1);
});

test('fills stop at lines and only cover blank pixels', () => {
  const vis = new Uint8Array(64000).fill(255), maps = { vis, pri: new Uint8Array(64000), ctl: new Uint8Array(64000), touched: new Uint8Array(64000) };
  const at = (x, y) => [x >> 8 << 4 | y >> 8, x & 255, y & 255];
  drawPicture(Uint8Array.from([0xf0, 0, 0xf2, 5, 0xf6, ...at(10, 10), ...at(30, 10), ...at(30, 30), ...at(10, 30), ...at(10, 10), 0xf0, 4, 0xf8, ...at(20, 20), 0xff]), maps);
  const px = (x, y) => vis[(y + 10) * 320 + x];
  assert.deepEqual([px(20, 20), px(10, 20), px(9, 20), px(31, 31)], [0x44, 0, 0xff, 0xff]);
  assert.equal(maps.pri[30 * 320 + 20], 5);
});

test('priority bands', () => assert.deepEqual([0, 41, 42, 189, 199].map(y => priorityAt(y)), [0, 0, 1, 14, 14]));

test('the heap reuses and merges freed memory', () => {
  const heap = new Heap(), total = heap.available, blocks = [10, 500, 33, 4].map(n => heap.alloc(n));
  for (const i of [1, 3, 0, 2]) heap.release(blocks[i]);
  assert.equal(heap.available, total);
  assert.equal(heap.free.length, 1);
});

// ---- parser ----
const tree = (verb, dobj, iobj, mods = []) => ({ role: 0x141, kids: [
  { role: 0x141, kids: [{ role: 0x141, kids: [{ group: verb }] }, ...mods.map(m => ({ role: 0x144, kids: [{ group: m }] }))] },
  ...(dobj ? [{ role: 0x142, kids: [{ role: 0x141, kids: [{ group: dobj }] }] }] : []),
  ...(iobj ? [{ role: 0x143, kids: [{ role: 0x141, kids: [{ group: iobj }] }] }] : []),
] });
const LOOK = 1, OPEN = 2, TURN = 3, DOOR = 0x10, ROCK = 0x11, KEY = 0x12, AT = 0x20, ON = 0x21;
const OPS = { ',': 0xf0, '/': 0xf2, '(': 0xf3, ')': 0xf4, '[': 0xf5, ']': 0xf6, '<': 0xf8, '>': 0xf9 };
const WORDS = { look: LOOK, open: OPEN, turn: TURN, door: DOOR, rock: ROCK, key: KEY, at: AT, on: ON, any: 0xfff, none: 0xffe };
const spec = text => Uint8Array.from([...text.match(/\w+|\W/g).flatMap(t => OPS[t] ? [OPS[t]] : [WORDS[t] >> 8, WORDS[t] & 255]), 0xff]);
const said = (text, t) => { const p = Object.create(Parser.prototype); p.tree = t; return p.said(spec(text)); };

test('Said specs match the way games rely on', () => {
  const yes = [['look', tree(LOOK)], ['look/door', tree(LOOK, DOOR)], ['look[/door]', tree(LOOK)], ['look,open/door', tree(OPEN, DOOR)],
    ['look<at/door', tree(LOOK, DOOR, 0, [AT])], ['look/door', tree(LOOK, DOOR, 0, [AT])], ['open/door/key', tree(OPEN, DOOR, KEY)],
    ['open,(turn<on)/door', tree(TURN, DOOR, 0, [ON])], ['look/any', tree(LOOK, ROCK)], ['look>', tree(LOOK, ROCK)], ['/door', tree(LOOK, DOOR)],
    ['look[<at]/door', tree(LOOK, DOOR)], ['look[/none]', tree(LOOK)]];
  const no = [['look', tree(OPEN)], ['look', tree(LOOK, DOOR)], ['look/rock', tree(LOOK, DOOR)], ['look/door', tree(LOOK)], ['look[/door]', tree(LOOK, ROCK)],
    ['open,(turn<on)/door', tree(TURN, DOOR)], ['open/door', tree(OPEN, DOOR, KEY)], ['look<on/door', tree(LOOK, DOOR, 0, [AT])], ['look[/none]', tree(LOOK, DOOR)]];
  for (const [s, t] of yes) assert.equal(said(s, t).match, true, s);
  for (const [s, t] of no) assert.equal(said(s, t).match, false, 'not ' + s);
  assert.equal(said('look>', tree(LOOK)).claim, false);
  assert.equal(said('look', tree(LOOK)).claim, true);
  assert.equal(compileSaid(spec('open/door/key')).parts.length, 3);
});

test('Sixel output decodes back to the same pixels', () => {
  const map = Uint8Array.from({ length: 64000 }, (_, i) => (i % 320 >> 3) + (i / 320 >> 2) & 15);
  for (const scale of [1, 2]) {
    const text = encodeSixel(map, scale), out = new Uint8Array(320 * scale * 200 * scale).fill(99);
    let x = 0, y = 0, color = 0;
    const body = text.slice(text.lastIndexOf('#15;2;')).replace(/^#15;2;\d+;\d+;\d+/, '').replace('\x1b\\', '');
    for (const [, set, n, ch] of body.matchAll(/#(\d+)|(?:!(\d+))?([?-~$-])/g)) {
      if (set) color = +set;
      else if (ch === '$') x = 0;
      else if (ch === '-') { x = 0; y += 6; }
      else for (let k = 0; k < (+n || 1); k++, x++) for (let j = 0; j < 6; j++) if (ch.charCodeAt(0) - 63 >> j & 1) out[(y + j) * 320 * scale + x] = color;
    }
    for (let i = 0; i < out.length; i++) if (out[i] !== map[Math.floor(i / (320 * scale) / scale) * 320 + Math.floor(i % (320 * scale) / scale)]) assert.fail(`pixel ${i} at scale ${scale}`);
  }
});

test('cells keep hard edges and true colors in every block set', () => {
  // A vertical edge through the middle of a cell, red on the left and white on the right.
  const bare = new Uint8Array(64000).fill(0x44);
  for (let y = 0; y < 200; y++) bare.fill(0xff, y * 320 + 162, y * 320 + 320);
  const frame = { bare, glyphs: [], caret: null, shift: { x: 0, y: 0 } };
  for (const options of [{ blocks: 'half' }, { blocks: 'quadrant' }, { blocks: 'sextant' }, { exact: true }]) {
    const screen = new Screen(80, 25);
    new CellRenderer().draw(screen, frame, options);
    const { ch, fg, bg } = screen.get(40, 12);
    assert.ok(ch === '▌' && fg === COLORS[4] && bg === COLORS[15] || ch === '▐' && fg === COLORS[15] && bg === COLORS[4], JSON.stringify(options) + ch);
    for (let x = 0; x < 80; x++) for (const c of [screen.get(x, 12).fg, screen.get(x, 12).bg]) assert.ok([COLORS[0], COLORS[4], COLORS[15]].includes(c));
  }
  // A dithered area becomes shade on a classic terminal, and one flat color elsewhere.
  const dithered = { ...frame, bare: new Uint8Array(64000).fill(0x2e) }, a = new Screen(80, 25), b = new Screen(80, 25);
  new CellRenderer().draw(a, dithered, { exact: true });
  new CellRenderer().draw(b, dithered, { blocks: 'sextant' });
  assert.deepEqual([a.get(9, 9).ch, a.get(9, 9).fg, a.get(9, 9).bg], ['▒', COLORS[14], COLORS[2]]);
  assert.equal(b.get(9, 9).ch, ' ');
});
