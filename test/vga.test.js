import test from 'node:test';
import assert from 'node:assert/strict';
import { drawPicture, readPalette, readView } from '../src/sci/art.js';
import { Resources } from '../src/sci/resources.js';
import { buildResources } from '../fixtures/resources.js';
import { vgaFixture } from '../fixtures/vga.js';

function maps() {
  return { vis: new Uint8Array(64000).fill(255), pri: new Uint8Array(64000),
    ctl: new Uint8Array(64000), touched: new Uint8Array(64000) };
}
const xy = (x, y) => (y + 10) * 320 + x;

test('palette readers preserve holes, explicit black and high indices', () => {
  const old = new Uint8Array(1284);
  old.set([0, 1, 2]);
  old.set([1, 0, 0, 0, 0, 4, 5, 6, 3, 200, 100, 255], 1272);
  const sparse = new Uint8Array(37 + 12);
  sparse[25] = 253;
  sparse[29] = 3;
  sparse.set(old.subarray(1272), 37);
  const pal = readPalette(sparse);
  assert.equal(pal.length, 256);
  assert.equal(254 in pal, false);
  assert.deepEqual(pal[253], [0, 0, 0]);
  assert.deepEqual(pal[255], [200, 100, 255]);
  assert.deepEqual(pal, readPalette(old));

  sparse[32] = 1;
  const fixed = readPalette(sparse);
  assert.deepEqual(fixed[253], [1, 0, 0]);
  assert.deepEqual(fixed[254], [0, 0, 4]);
  assert.deepEqual(fixed[255], [5, 6, 3]);
  sparse[25] = 254;
  assert.throws(() => readPalette(sparse), /range/);
  assert.throws(() => readPalette(old.subarray(0, -1)), /palette colors/);
});

test('SCI1 views support interleaved runs, repeats, skips, raw images and embedded palettes', () => {
  const view = Uint8Array.of(2, 128, 2, 0, 0, 0, 33, 0, 12, 0, 12, 0,
    1, 0, 0, 0, 18, 0, 3, 0, 2, 0, 255, 170, 35, 0,
    2, 90, 99, 0x82, 33, 0xc2, 0, ...new Uint8Array(37), 50, 180, 200);
  view[33 + 25] = 99;
  view[33 + 29] = 1;
  view[33 + 32] = 1;
  const loops = readView(view, { version: 'sci1' });
  assert.deepEqual(loops[0][0], { w: 3, h: 2, dx: -1, dy: 170, clear: 35, px: Uint8Array.of(90, 99, 33, 33, 35, 35) });
  assert.deepEqual([...loops[1][0].px], [33, 99, 90, 35, 35, 33]);
  assert.deepEqual(loops[1][0].dx, 1);
  assert.deepEqual(loops.palette[99], [50, 180, 200]);
  view[1] |= 64;
  assert.deepEqual([...readView(view)[0][0].px], [2, 90, 99, 130, 33, 194]);
});

function splitView() {
  // Padded loop and cel records exercise sizes read from the header, with
  // a chain of two mirrored loops referring to the only physical sprite.
  const view = new Uint8Array(119);
  view.set([14, 0, 3, 0, 1, 0, 1, 0, 0, 0, 0, 0, 20, 36]);
  view.set([255, 0, 1], 16);
  view[28] = 76;
  view[36] = 0;
  view[56] = 1;
  view.set([6, 0, 1, 0, 251, 255, 5, 0, 253], 76);
  view[100] = 112;
  view[104] = 115;
  view.set([2, 0xc1, 0x83, 17, 255, 246], 112);
  return view;
}

test('SCI1.1 views have separate control and literal streams, loop references and raw variants', () => {
  const view = splitView(), loops = readView(view, { version: 'sci11' });
  assert.deepEqual(loops[0][0], { w: 6, h: 1, dx: -5, dy: 5, clear: 253, px: Uint8Array.of(17, 255, 253, 246, 246, 246) });
  assert.deepEqual([...loops[2][0].px], [246, 246, 246, 253, 255, 17]);
  assert.deepEqual(loops[1][0], loops[2][0]);
  assert.equal(loops[2][0].dx, 5);
  view[104] = 0;
  assert.deepEqual([...readView(view)[0][0].px], [2, 193, 131, 17, 255, 246]);
  view[100] = 0;
  view[104] = 112;
  assert.deepEqual([...readView(view)[0][0].px], [2, 193, 131, 17, 255, 246]);
});

test('malformed offsets, cyclic mirrors, oversized sprites and corrupt runs stop decoding', () => {
  const bad = (at, value, re) => {
    const view = splitView();
    view[at] = value;
    assert.throws(() => readView(view, { version: 'sci11' }), re);
  };
  bad(13, 8, /records/);
  bad(36, 2, /mirrored/);
  bad(28, 247, /cel table/);
  bad(79, 255, /dimensions/);
  bad(107, 255, /literal offset/);
  bad(112, 127, /run exceeds/);
  bad(114, 3, /cel literals/);
  const pic = (bytes, re) => assert.throws(() => drawPicture(Uint8Array.from(bytes), maps(), 0, { vga: true }), re);
  pic([254, 1, 0, 0, 0, 250, 0], /embedded cel/);
  pic([254, 3, 0, 0, 0, 0], /range/);
  pic([254, 4, 99], /priorities/);
  pic([246, 0, 0], /coordinate/);
  pic([38, 0], /header/);
});

test('VGA PIC vectors use direct color and equidistant priorities, including status port clipping', () => {
  const s = maps();
  const pic = Uint8Array.of(254, 3, 40, 0, 180, 0, 240, 249, 242, 5, 251, 7,
    246, 0, 1, 1, 0, 3, 1, 0, 3, 3, 0, 1, 3, 0, 1, 1,
    240, 113, 248, 0, 2, 2, 255);
  const { bands } = drawPicture(pic, s, 0, { version: 'sci1' });
  assert.deepEqual(bands, Array.from({ length: 14 }, (_, i) => 40 + 10 * i));
  assert.equal(s.vis[xy(1, 1)], 249);
  assert.equal(s.vis[xy(2, 2)], 113);
  assert.equal(s.pri[xy(2, 2)], 5);
  assert.equal(s.ctl[xy(2, 2)], 7);
  assert.equal(s.vis[xy(0, 0)], 255);
  assert.equal(s.touched[2 * 320 + 2], 0);
  drawPicture(pic, s, 0, { version: 'sci1', top: 0 });
  assert.equal(s.vis[2 * 320 + 2], 113);
});

test('SCI1 overlay cels honor transparency, priority, right edge and original destination', () => {
  const s = maps();
  s.vis.fill(42);
  s.pri[xy(317, 5)] = 7;
  drawPicture(Uint8Array.of(242, 6, 254, 1, 16, 61, 5, 14, 0,
    5, 0, 1, 0, 0, 0, 251, 0, 5, 16, 251, 17, 18, 19, 255), s, 0, { vga: true, overlay: true });
  const at = xy(317, 5);
  assert.deepEqual([...s.vis.slice(at, at + 5)], [42, 42, 17, 42, 42]);
  assert.deepEqual([...s.pri.slice(at, at + 5)], [7, 0, 6, 0, 0]);
  assert.deepEqual([...s.touched.slice(at, at + 5)], [0, 0, 1, 0, 0]);
});

test('SCI01, SCI1 and SCI1.1 harbor records decode through disk maps with matching priority and control planes', () => {
  let vga;
  for (const version of ['sci01', 'sci1', 'sci11']) {
    const resources = new Resources(buildResources(version, vgaFixture(version)));
    const s = maps(), { palette, bands } = drawPicture(resources.get('pic', 1), s, 0, { version });
    const boat = readView(resources.get('view', 1), { version })[0][0];
    assert.deepEqual(bands, Array.from({ length: 14 }, (_, i) => 42 + 10 * i));
    assert.deepEqual([boat.w, boat.h, boat.px[0]], [42, 33, boat.clear]);
    assert.equal(s.ctl[xy(0, 98)], 2);
    assert.equal(s.ctl[xy(275, 157)], 4);
    assert.equal(s.pri[xy(275, 157)], 15);
    assert.equal(s.pri[xy(253, 157)], 0);
    assert.equal(s.vis[xy(100, -1)], 255);
    if (version === 'sci01') {
      assert.equal(palette, undefined);
      assert.ok(s.vis.every(value => value % 17 === 0));
      assert.ok(boat.px.every(value => value < 16));
    } else {
      assert.ok(new Set(s.vis).size > 120);
      assert.deepEqual(palette, readPalette(resources.get('palette', 999)));
      assert.deepEqual(palette[s.vis[xy(201, 74)]], [255, 246, 201]);
      if (vga) assert.deepEqual({ s, palette, boat }, vga);
      vga = { s, palette, boat };
    }
  }
});

test('seven-bit SCI1 literal lengths and disabled priority overlays preserve indexed color', () => {
  const s = maps();
  s.pri.fill(14);
  const pic = Uint8Array.of(254, 1, 0, 0, 0, 136, 0, 127, 0, 1, 0, 0, 0, 255, 0,
    127, ...Array.from({ length: 127 }, (_, i) => 120 + i), 255);
  drawPicture(pic, s, 0, { version: 'sci1', overlay: true, era: 'early' });
  assert.equal(s.vis[xy(126, 0)], 255);
  drawPicture(pic, s, 0, { version: 'sci1', overlay: true, era: 'late' });
  assert.equal(s.vis[xy(126, 0)], 246);
  assert.equal(s.pri[xy(126, 0)], 14);
});

test('SCI1.1 raw PIC respects header priority, white transparency and vector ordering', () => {
  const pic = new Uint8Array(116);
  pic.set([38, 0, 0, 14, 1]);
  pic[16] = 105;
  pic[32] = 70;
  pic[68] = 6;
  pic.set([3, 0, 1, 0], 70);
  pic[98] = 102;
  pic.set([42, 255, 71], 102);
  pic.set([240, 244, 246, 0, 2, 0, 0, 3, 0, 255], 105);
  const s = maps();
  s.vis.fill(56);
  drawPicture(pic, s, 0, { version: 'sci11', overlay: true });
  const left = xy(0, 0);
  assert.deepEqual([...s.vis.slice(left, left + 4)], [42, 56, 244, 244]);
  assert.deepEqual([...s.pri.slice(left, left + 4)], [6, 0, 6, 0]);
});
