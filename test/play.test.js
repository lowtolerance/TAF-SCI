// Plays Betrayed Alliance, if npm run get-games has fetched it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { TerminalSession } from '@lowtolerance/taf/session';
import { runApp } from '@lowtolerance/taf/runtime';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { Engine, createPlayer, memoryStorage, readGame } from '../src/index.js';

const dir = 'games/betrayed-alliance', skip = existsSync(dir + '/resource.map') ? false : 'run npm run get-games first';
const files = skip ? null : readGame(dir);

function start(storage = memoryStorage()) {
  let t = 0, seed = 1;
  const engine = new Engine(files, { storage, clock: { now: () => t, date: () => new Date(1.7e12 + t) }, random: () => (seed = seed * 16807 % 2147483647) / 2147483647 });
  const go = ms => { for (const end = t + ms; t < end;) { const wait = engine.run(); if (wait === null) return; t += Math.max(1, Math.min(wait, end - t)); } };
  const press = (key, ms = 400) => { engine.key(key); go(ms); };
  const type = text => { for (const c of text) press(c.charCodeAt(0), 80); };
  const text = () => { let s = '', line = 0; for (const g of engine.surface.glyphs) { if (g.line !== line) { s += ' '; line = g.line; } s += g.ch; } return s; };
  return { engine, go, press, type, text };
}
function enter(storage) {
  const p = start(storage);
  p.go(3000); p.press(13, 3000); p.press(27, 3000); p.type('Rob'); p.press(13, 3000); p.press(13, 4000); p.press(13, 4000); p.press(13, 3000); p.press(13, 3000);
  return p;
}

test('reaches the first room, walks and understands typing', { skip }, () => {
  const p = enter(), { vm } = p.engine, ego = vm.heap.r16(vm.scripts.get(0).locals + 2 * 168), x = vm.gets(ego, 'x');
  assert.equal(vm.name(ego), 'ego');
  p.press(0x4d00, 700); p.press(0x4d00, 300);
  assert.ok(vm.gets(ego, 'x') > x, 'walked right');
  p.type('look'); p.press(13, 800);
  assert.match(p.text(), /books about magic/);
  p.press(13); p.type('xyzzy'); p.press(13, 800);
  assert.match(p.text(), /word is unknown/);
});

test('restores a saved game in a new session', { skip }, () => {
  const storage = memoryStorage(), a = enter(storage), pos = p => { const { vm } = p.engine, ego = vm.heap.r16(vm.scripts.get(0).locals + 2 * 168); return [vm.gets(ego, 'x'), vm.gets(ego, 'y')]; };
  a.press(0x4d00, 700); a.press(0x4d00, 500);
  a.press(0x3f00); a.press(3); a.type('in the library'); a.press(13, 1500);
  const where = pos(a);
  assert.deepEqual(a.engine.saves('BA').map(s => s.description).sort(), ['Autosave', 'in the library']);
  const b = enter(storage);
  assert.notDeepEqual(pos(b), where);
  b.press(0x4100, 800); assert.match(b.text(), /in the library/);
  if (b.engine.saves('BA')[0].description === 'Autosave') b.press(0x5000);
  b.press(13, 3000);
  assert.deepEqual(pos(b), where);
  b.type('look'); b.press(13, 800);
  assert.match(b.text(), /books about magic/);
});

test('runs as a TAF application on modern and classic terminals', { skip }, async () => {
  for (const [cols, rows, caps, services] of [[80, 25, 'web', {}], [80, 24, 'ansi', { colors: 16 }], [132, 43, 'modern', {}]]) {
    const wire = new MemoryTransport({ cols, rows, caps: makeCaps(caps), capacity: 10000 }), session = new TerminalSession(wire);
    const base = performance.now();
    const app = runApp(session, createPlayer({ files, storage: memoryStorage(), clock: { now: () => base + (performance.now() - base) * 20, date: () => new Date() } }), services);
    const pause = ms => new Promise(r => setTimeout(r, ms));
    await pause(200); wire.send('\r'); await pause(200);
    assert.ok(wire.take().length > 1, 'draws');
    wire.resize(60, 20); await pause(120); wire.resize(20, 5); await pause(120); wire.resize(cols, rows); await pause(120);
    wire.send('\x18');
    assert.equal((await app).reason, 'left');
    wire.close();
  }
});
