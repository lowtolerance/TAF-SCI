import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { captureApp, createTestClock } from '@lowtolerance/taf/testing';
import { Screen } from '@lowtolerance/taf/term/screen';
import { adventure, Engine, createPlayer, createRecording, findGames, readGame, libraryBank,
  createCanvasOutput, CellRenderer, encodeSixel, memoryStorage } from '../src/index.js';
import { createDisplay } from '../src/taf/display.js';
import { priorityAt } from '../src/sci/kernel.js';

const games = ['sci01', 'sci1', 'sci11'].map(d => [d, adventure(d)]);
function launch(files, options = {}) {
  let tick = 0;
  const clock = { now: () => tick * 1000 / 60, date: () => new Date(0) };
  const e = new Engine(files, { clock, ...options });
  e.run();
  return { e, advance(n = 1) { tick += n; e.run(); } };
}

for (const [dialect, files] of games) {
  test(dialect + ' executes DOS resources, draws text and a sprite, handles input and restores', () => {
    const { e, advance } = launch(files), obj = e.vm.export(0, 0);
    assert.equal(e.dialect, dialect);
    assert.equal(e.title, 'Starlight');
    const frame = e.frame(), start = frame.vis.slice();
    assert.equal(!!frame.palette, dialect !== 'sci01');
    assert.equal(e.vm.kernel[0x6c]([2]), dialect === 'sci01' ? 16 : 256);
    assert.equal(priorityAt(135, e.bands), 10);
    assert.match(frame.glyphs.map(g => g.ch).join(''), /LEFT OR RIGHT TO SAIL/);
    if (dialect === 'sci01') assert.equal(e.parser.lookup('star')[0].group, 1);
    else assert.ok(new Set(start).size > 100);
    e.key(0x4b00);
    advance();
    assert.equal(e.vm.get(obj, 'claimed'), 121);
    assert.notDeepEqual(e.frame().vis, start);
    for (let i = 0; i < 40; i++) { e.click(80 + i, 134); advance(); }
    assert.equal(e.vm.get(obj, 'claimed'), 98);
    assert.ok(e.events.length <= 1);
    const addr = e.vm.heap.alloc(64);
    e.vm.heap.put(addr, 'before');
    assert.equal(e.save('host', 3, 'first save', 'v'), 1);
    e.vm.heap.put(addr, 'after');
    e.vm.kernel[0x41] = () => e.restore('host', 3, 'v');
    advance();
    assert.equal(e.restarting, 2);
    assert.equal(e.vm.heap.string(addr), 'before');
    assert.deepEqual(e.frame().vis, start);
    assert.equal(e.vm.name(e.vm.export(0, 0)), 'Starlight');
  });

  test(dialect + ' TAF 1.6 keyboard, pointer, replay and classic terminal fallback', async () => {
    const record = createRecording(), clock = createTestClock();
    const live = await captureApp(createPlayer({ files, record }), { profile: 'ansi', clock,
      steps: [{advance:100}, {key:'left'}, {key:'ctrl-o'}, {key:'right'}, {key:'enter'}, {advance:100}] });
    assert.match(live.text, /STARLIGHT/);
    assert.ok(record.events.some(e => e[1] === 'click'));
    const wire = Buffer.from(live.wireBase64, 'base64').toString('latin1');
    assert.doesNotMatch(wire, /\x1b(?:_G|P|\[\?10(?:00|02|06)h)|\x1b\[[0-9;]*(38|48);(2|5);/);
    const replay = await captureApp(createPlayer({ files, replay: record }), { profile: 'modern', clock: createTestClock(),
      steps: [{advance:100},{advance:100}] });
    assert.equal(replay.result.reason, 'replayed');
    assert.match(replay.text, /STARLIGHT/);
    const reader = await captureApp(createPlayer({ files }), { plain: true, profile:'modern', clock:createTestClock(), steps:[{advance:100}] });
    assert.match(reader.text, /CLICK TO MOVE/);
  });
}

test('library picks up case-insensitive maps, heaps, audio and explicit settings', t => {
  const dir = mkdtempSync(join(tmpdir(), 'taf-vga-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [file, bytes] of games[2][1]) writeFileSync(join(dir, file.toUpperCase()), bytes);
  writeFileSync(join(dir, 'taf-sci.json'), JSON.stringify({ dialect: 'sci11', vga: true, name: 'Demo' }));
  const library = findGames(dir);
  assert.equal(library[0].dialect, 'sci11');
  assert.equal(library[0].vga, true);
  assert.ok(readGame(dir).has('resource.aud'));
  assert.deepEqual(libraryBank(library).ids, ['g0.a1.1.1.0.1']);
});

test('save format rejects cross-dialect loads and preserves classic slot data', () => {
  const storage = memoryStorage();
  const { e } = launch(games[1][1], { storage });
  const other = launch(games[2][1], { storage }).e;
  assert.equal(e.save('common', 1, 'Demo', ''), 1);
  assert.equal(other.restore('common', 1, ''), 0);
  assert.equal(e.saves('common').length, 1);
});

test('palette-only changes refresh TAF Bitmap, Canvas, Sixel and block cells', () => {
  const { e } = launch(games[2][1]);
  const images = [];
  const canvas = createCanvasOutput({ getContext: () => ({
    createImageData: (w, h) => ({ data: new Uint8Array(w * h * 4) }),
    putImageData(image) { images.push([...image.data.slice(0, 3)]); },
  }) });
  const bitmap = createDisplay({ services: { graphics: { mode:'kitty' } } });
  const screen = new Screen(40, 15), cells = new CellRenderer();
  e.surface.fill({x:0,y:0,w:320,h:200}, 204);
  const colors = [], pixels = [];
  for (const rgb of [[255,0,0], [0,255,0]]) {
    const pal = []; pal[204] = rgb; e.palette.merge(pal);
    const frame = e.frame();
    assert.equal(frame.bare[0], 204);
    canvas.present(frame.vis, frame.palette);
    canvas.present(frame.vis, frame.palette);
    pixels.push(bitmap.bitmap(frame).pixels[0]);
    cells.draw(screen, frame);
    colors.push(screen.get(4, 4).bg);
    assert.match(encodeSixel(frame.vis, 1, frame.palette), /#204!/);
  }
  assert.deepEqual(images, [[255,0,0],[0,255,0]]);
  assert.deepEqual(pixels, [0xf800,0x07e0]);
  assert.notEqual(colors[0], colors[1]);
});

test('VGA palette calls, view cursor overlay, mouse bounds and control planes stay independent', () => {
  const { e } = launch(games[2][1]), k = e.vm.kernel, s = e.surface;
  const original = s.palette, handle = k[0x6f]([7]);
  assert.equal(k[0x6f]([5, ...original[143]]), 143);
  k[0x6f]([4, 0, 256, 0]);
  assert.deepEqual(s.palette[143], [0,0,0]);
  k[0x6f]([8, handle]);
  assert.deepEqual(s.palette, original);
  k[0x6f]([6, 140, 144, 1]);
  assert.deepEqual(s.palette[140], original[141]);
  const vis = s.vis.slice(), pri = s.pri.slice();
  e.mouse.present = true;
  k[0x28]([1,0,0,0,0]);
  k[0x28]([10,20,180,260]);
  e.moveMouse(8, 2);
  assert.equal(e.mouse.x, 20);
  assert.equal(e.mouse.y, 10);
  assert.notDeepEqual(e.frame().vis, vis);
  assert.deepEqual(s.vis, vis);
  assert.deepEqual(s.pri, pri);
  k[0x28]([0]);
  assert.deepEqual(e.frame().vis, vis);
  k[9]([2]);
  assert.equal(e.frame().palette, undefined);
});

test('SCI1 kernel table supports list, memory, file and resource operations', () => {
  const { e } = launch(games[1][1]), k = e.vm.kernel, h = e.vm.heap;
  const p = k[0x72]([1, 32]), q = k[0x72]([2, 32]);
  k[0x72]([6, p, 0xfa34]);
  k[0x72]([4, q, p, 2]);
  assert.equal(k[0x72]([5, q]), 0xfa34);
  h.put(p, 'demo.dat');
  const file = k[0x74]([0, p, 2]);
  k[0x74]([3, file, q, 2]);
  k[0x74]([1, file]);
  const read = k[0x74]([0, p, 1]);
  assert.equal(k[0x74]([2, read, p, 2]), 2);
  assert.equal(h.r16(p), 0xfa34);
  assert.equal(k[0x7f]([0x81, 1]), 1);
  const list = k[0x2e]([]), node = k[0x30]([4, 9]);
  k[0x39]([list, node]);
  assert.equal(k[0x31]([list]), node);
  assert.equal(k[0x36]([node]), 4);
  k[0x2f]([list]);
  k[0x72]([3, p]);
  assert.equal(h.used.has(p), false);
});
