import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn, setTimeout as delay } from 'node:timers/promises';
import { inflateSync } from 'node:zlib';
import { Bitmap, createElement as h, runView } from '@lowtolerance/taf';
import { runApp } from '@lowtolerance/taf/runtime';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { clientDiagnostics } from '@lowtolerance/taf/term/client';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { Screen } from '@lowtolerance/taf/term/screen';
import { AgiEngine } from '../src/agi/engine.js';
import { agiFixture } from '../src/agi/fixture.js';
import { playSession } from '../src/taf/player.js';
import { createDisplay } from '../src/taf/display.js';
import { createCanvasOutput } from '../src/taf/canvas.js';
import { openGameSession } from '../src/taf/client.js';

const frame = () => ({ vis: new Uint8Array(64000), bare: new Uint8Array(64000), glyphs: [], shift: { x: 0, y: 0 } });
const take = wire => Buffer.concat(wire.take()).toString();
const settle = async () => { for (let i = 0; i < 4; i++) await turn(); };

test('negotiation prefers verified Kitty over Sixel while retaining typed input and mouse', async t => {
  const wire = new MemoryTransport();
  const pending = openGameSession(wire, { detect: true });
  await turn();
  assert.equal(take(wire), '\x1b[c');
  const da = '\x1b[?62;4c';
  wire.send(da);
  await turn();
  const [, id] = take(wire).match(/_Gi=(\d+),/);
  wire.send('a\x1b_Gi=' + id + ';OK\x1b\\\x1b[6;16;8t\x1b[?1006;2$y\x1b[?1016;2$y\x1b[?0u\x1b[?1004;2$y' + da);
  const { session, services } = await pending;
  t.after(() => session.close());
  assert.equal(services.graphics.mode, 'kitty');
  const { effective } = clientDiagnostics(session);
  assert.equal(effective.keyPhases, true);
  assert.equal(effective.pointerMode, 'pixel');
  assert.equal((await session.key()).ch, 'a');
});

test('TAF Bitmap sends a 4:3 image, reuses unchanged frames, repaints and retires on exit', async t => {
  const wire = new MemoryTransport();
  const { session, services } = await openGameSession(wire, { kitty: true, diagnostics: true });
  t.after(() => session.close());
  const scene = frame();
  scene.vis[0] = 15;
  let view, display;
  const task = runApp(session, async ui => {
    display = createDisplay(ui);
    try {
      await runView(ui, ctx => {
        view = ctx;
        return h(Bitmap, { frame: display.bitmap(scene), describe: () => 'Test image' });
      });
    } finally { display.close(); }
  }, services);
  await settle();
  const first = take(wire);
  assert.match(first, /_Ga=T,.*s=320,v=240,c=64,r=24,/);
  assert.deepEqual(display.viewport, { x: 8, y: 0, w: 64, h: 24 });
  const rgb = inflateSync(Buffer.from(first.split('m=0;')[1].split('\x1b')[0], 'base64'));
  assert.deepEqual([...rgb.slice(0, 6)], [255,255,255,0,0,0]);
  view.invalidate();
  await settle();
  assert.equal(take(wire), '');
  assert.equal(clientDiagnostics(session).counters.bitmapReuses, 1);
  scene.vis[0] = 0;
  view.invalidate();
  await settle();
  assert.match(take(wire), /_Ga=T/);
  view.exit();
  await task;
  assert.match(take(wire), /_Ga=d/);
});

test('Kitty over budget falls back to readable text after TAF rejects the packet', async t => {
  const wire = new MemoryTransport();
  const { session, services } = await openGameSession(wire, { kitty: true, linkBytesPerSecond: 16 });
  t.after(() => session.close());
  await runApp(session, async ui => {
    const display = createDisplay(ui);
    let view;
    const task = runView(ui, ctx => {
      view = ctx;
      return h(Bitmap, { frame: display.bitmap(frame()), decorative: true });
    });
    await settle();
    assert.doesNotMatch(take(wire), /_Ga=T/);
    view.exit();
    await task;
    assert.equal(display.graphics, false);
    display.paint(frame());
    assert.match(take(wire), /Arrows walk/);
  }, services);
});

test('Sixel transmits only changed regions, retries after drain and resets on resize', async t => {
  const caps = makeCaps('modern', { sixel: true, cellWidth: 8, cellHeight: 16 });
  const wire = new MemoryTransport({ caps, capacity: 1 });
  const { session, services: { graphics } } = await openGameSession(wire);
  t.after(() => session.close());
  const map = frame().vis;
  assert.equal(graphics.present(map), true);
  assert.deepEqual(graphics.viewport, { x: 20, y: 5, w: 40, h: 15 });
  map[199 * 320 + 319] = 15;
  assert.equal(graphics.present(map), false);
  assert.equal(graphics.status, 'busy');
  const complete = take(wire);
  assert.match(complete, /\x1b\[6;21H\x1bP0;1;0q"1;1;320;240/);
  assert.equal(graphics.present(map), true);
  const patch = take(wire);
  assert.match(patch, /\x1b\[20;60H\x1bP0;1;0q"1;1;8;16/);
  assert.ok(patch.length < complete.length);
  assert.equal(graphics.present(map), true);
  assert.equal(take(wire), '');
  wire.resize(100,40);
  assert.equal(graphics.present(map), true);
  assert.match(take(wire), /"1;1;640;480/);
  graphics.release();
  assert.match(take(wire), /\x1b\[2J/);
});

test('slow links recover into the pixel path and classic profiles never use it', () => {
  let sends = 0, releases = 0;
  const graphics = { present() { sends++; return true; }, release() { releases++; } };
  const ui = { cols: 80, rows: 25, screen: new Screen(80, 25), services: { graphics }, capabilities: {}, flush() {} };
  const display = createDisplay(ui), scene = frame();
  display.paint(scene);
  ui.capabilities.linkQuality = 'slow';
  display.paint(scene);
  assert.equal(sends, 1);
  assert.equal(releases, 1);
  ui.capabilities.linkQuality = 'normal';
  display.paint(scene);
  assert.equal(sends, 2);
  display.close();
  ui.capabilities.encoding = 'cp437';
  scene.caret = { x: 0, y: 0, chars: 4 };
  createDisplay(ui).paint(scene);
  assert.equal(sends, 2);
  assert.equal(ui.screen.get(4, 0).ch, '_');
});

test('Canvas repaints only the changed rectangle and maps touches in CSS units', () => {
  const uploads = [];
  const context = {
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(...args) { uploads.push(args); },
    clearRect() {},
  };
  const canvas = { style: {}, getContext: () => context,
    getBoundingClientRect: () => ({ left: 20, top: 10, width: 640, height: 480 }) };
  const host = createCanvasOutput(canvas);
  const scene = frame();
  host.present(scene.vis);
  host.present(scene.vis);
  assert.equal(uploads.length, 1);
  scene.vis[320 + 5] = 4;
  scene.vis[640 + 4] = 1;
  host.present(scene.vis);
  assert.deepEqual(uploads[1].slice(3), [4,1,2,2]);
  assert.deepEqual([...uploads[1][0].data.slice(325 * 4, 326 * 4)], [170,0,0,255]);
  assert.deepEqual(host.point(340,250), { x: 160, y: 100 });
  assert.equal(host.point(660,250), undefined);
  host.release();
  host.present(scene.vis);
  assert.deepEqual(uploads[2].slice(3), [0,0,320,200]);
});

test('measured Sixel stops on revoked capabilities, explicit assertions cannot override classic', async t => {
  const caps = makeCaps('modern', { sixel: true, cellWidth: 8, cellHeight: 16 });
  const wire = new MemoryTransport({ caps });
  const { session, services } = await openGameSession(wire);
  t.after(() => session.close());
  caps.sixel = false;
  assert.equal(services.graphics.present(frame().vis), false);
  assert.equal(take(wire), '');
  for (const params of [{ kitty: true }, { sixel: true }]) {
    const classic = new MemoryTransport({ caps: makeCaps('ansi') });
    const { session, services } = await openGameSession(classic, params);
    t.after(() => session.close());
    assert.equal(services.graphics, undefined);
    assert.equal(take(classic), '');
  }
});

// Exercise the actual game loop and terminal decoder. Wait for observed
// state or bytes rather than assuming when a particular frame will run.
for (const mode of ['kitty', 'sixel', 'ansi']) {
  test(`AGI v2 on ${mode} resumes, resizes, escapes the room and retires the display`, async () => {
    const caps = makeCaps(mode === 'ansi' ? 'ansi' : 'modern', {
      kittyGraphics: mode === 'kitty', sixel: mode === 'sixel', cellWidth: 8, cellHeight: 16,
    });
    const wire = new MemoryTransport({ caps, capacity: 64 });
    const { session, services } = await openGameSession(wire, { mouse: mode !== 'ansi' });
    let engine;
    const task = runApp(session, ui => playSession(ui, (clock, random) =>
      engine = new AgiEngine(agiFixture(), { clock, random })), services);
    task.catch(() => {}); // An assertion can disconnect an outstanding read.
    async function until(condition) {
      let output = '';
      const deadline = performance.now() + 4000;
      do {
        await delay(5);
        output += take(wire);
        if (condition(output)) return;
      } while (performance.now() < deadline);
      assert.fail('No matching frame for ' + mode + ' in room ' + engine?.v[0]);
    }
    const visible = bytes => bytes.includes(mode === 'kitty' ? '_Ga=T' : mode === 'sixel' ? '\x1bP0;' : 'LOCK ROOM');
    try {
      await until(visible);
      wire.send('\x10');
      await until(out => out.includes('Paused'));
      wire.send('\x10');
      await until(visible);
      wire.resize(120, 40);
      await until(visible);
      wire.send('take key\r');
      await until(() => !!engine.dialog);
      wire.send('\ropen door\r');
      await until(() => engine.v[0] === 2);
      wire.send('\x18');
      assert.equal((await task).reason, 'left');
      const output = take(wire);
      if (mode === 'kitty') assert.match(output, /_Ga=d/);
      if (mode === 'sixel') assert.match(output, /\x1b\[2J/);
    } finally {
      session.close();
    }
  });
}
