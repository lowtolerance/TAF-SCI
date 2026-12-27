import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createSession, createRemoteAudio, render } from '@lowtolerance/taf-audio';
import { previewAudio } from '@lowtolerance/taf-audio/preview';
import { Songs } from '../src/sci/sound.js';
import { createFollower, sciBank } from '../src/taf/audio.js';
import { agiFixture } from '../src/agi/fixture.js';
import { openGameAudio, terminalEffects } from '../src/taf/terminal-audio.js';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { TerminalSession } from '@lowtolerance/taf/session';
import { capsForTerm } from '@lowtolerance/taf/term/caps';
import { detectClient } from '@lowtolerance/taf/term/client';
import { setImmediate as turn } from 'node:timers/promises';

/** Just enough of a machine for Songs: objects are maps of numbers. */
function machine(sounds) {
  const objects = new Map(), vm = { isObject: o => objects.has(o), get: (o, k) => objects.get(o)?.[k] ?? 0, gets: (o, k) => objects.get(o)?.[k] ?? 0, set: (o, k, v) => { if (objects.has(o)) objects.get(o)[k] = v; } };
  return { objects, songs: new Songs(vm, { get: (type, n) => sounds[n] }) };
}
const song = (...events) => Uint8Array.from([...new Array(33).fill(0), 0, 0x90, 60, 100, ...events, 0xfc]);
function recorder() {
  const log = [];
  return { log, take: () => log.splice(0), play(id, { gain }) { const cue = { paused: false }; log.push(`play ${id} ${gain}`);
    return Object.assign(cue, { stop: () => log.push(`stop ${id}`), pause: () => { cue.paused = true; log.push(`pause ${id}`); }, resume: () => { cue.paused = false; log.push(`resume ${id}`); }, adjust: c => { cue.gain = c.gain; } }); } };
}

test('only the most important song is heard, and the one beneath waits', () => {
  const { objects, songs } = machine({ 1: song(240), 2: song(60) }), audio = recorder(), f = createFollower(audio, n => `s${n}`);
  objects.set(100, { number: 1, loop: -1, priority: 0 }); objects.set(200, { number: 2, loop: 1, priority: 5 });
  songs.play(100, 0); f.follow(songs); f.follow(songs);
  assert.deepEqual(audio.take(), ['play s1 1']);
  songs.play(200, 10); f.follow(songs);
  assert.deepEqual(audio.take(), ['play s2 1', 'pause s1']);
  songs.tick(80); f.follow(songs);
  assert.deepEqual(audio.take(), ['stop s2', 'resume s1']);
  songs.paused = true; f.follow(songs); songs.paused = false; f.follow(songs);
  assert.deepEqual(audio.take(), ['pause s1', 'resume s1']);
  songs.play(100, 90); f.follow(songs);
  assert.deepEqual(audio.take(), ['stop s1', 'play s1 1'], 'playing a song again starts it over');
  objects.delete(100); songs.tick(100); f.follow(songs);
  assert.deepEqual(audio.take(), ['stop s1']);
});

test('volume, fades and the sound switch are followed', () => {
  const { objects, songs } = machine({ 1: song(240) }), audio = recorder(), f = createFollower(audio, n => `s${n}`);
  objects.set(100, { number: 1, loop: -1, priority: 0 });
  songs.play(100, 0); songs.volume = 9; f.follow(songs);
  assert.deepEqual(audio.take(), ['play s1 0.6']);
  const [current] = songs.songs.values(); current.fade = 60;
  assert.equal(songs.gain(current), 0.3);
  songs.enabled = 0;
  assert.equal(songs.gain(current), 0);
});

const dir = 'games/betrayed-alliance', skip = existsSync(dir + '/resource.map') ? false : 'run npm run get-games first';
test('a real game loads and cue durations agree with the decoder', { skip }, async () => {
  const { Engine, libraryBank, memoryStorage, readGame } = await import('../src/index.js');
  const files = readGame(dir), bank = sciBank([files]), engine0 = new Engine(files, { storage: memoryStorage() });
  assert.equal(bank.ids.length, 48);
  assert.deepEqual(libraryBank([{ dir }]).ids, bank.ids);
  let compared = 0;
  for (const number of [1, 2, 10, 24]) { // the interpreter's own clock against the engine's reading of the same file
    const data = engine0.resources.get('sound', number), { objects, songs } = machine({ [number]: data });
    objects.set(100, { number, loop: 1, priority: 0 }); songs.play(100, 0);
    let t = 0; while (songs.top && t < 20000) songs.tick(++t);
    assert.ok(Math.abs(t / 60 - bank.get(`g0.${number}`).seconds) < 0.05, `song ${number}: ${t / 60} and ${bank.get(`g0.${number}`).seconds}`);
    compared++;
  }
  assert.equal(compared, 4);
  // Record the IDs the opening would request from a granted service.
  let now = 0; const heard = [];
  const session = createSession({ bank, now: () => now / 1000, sink: { start: (voice, id) => heard.push(id), stop() {}, pause() {}, resume() {}, level() {} } });
  session.grant(true);
  const engine = new Engine(files, { storage: memoryStorage(), clock: { now: () => now, date: () => new Date(1.7e12 + now) } }), f = createFollower(session.service);
  for (let i = 0; i < 4000 && now < 20000; i++) { const wait = engine.run(); if (wait === null) break; f.follow(engine.songs); now += Math.max(1, Math.min(wait, 50)); if (i % 200 === 150) engine.key(13); }
  assert.ok(heard.length > 0, 'the opening has music'); assert.ok(heard.every(id => bank.has(id)));
  f.stop(); session.service.dispose();
});

test('wraparound, equal priorities and repeated cues keep exact 60 Hz timing', () => {
  const { objects, songs } = machine({ 1: song(2), 2: song(2) });
  const events = [];
  songs.onEvent = (...event) => events.push(event);
  objects.set(1, { number: 1, loop: 1 });
  objects.set(2, { number: 2, loop: 3 });
  songs.last = 65534;
  songs.play(1, 65534);
  songs.tick(65535);
  songs.play(2, 0);
  assert.equal(songs.top.obj, 2);
  songs.tick(4); // 5 ticks, one tick short of completing three repetitions.
  assert.equal(songs.top.obj, 2);
  assert.equal(objects.get(2).loop, 1);
  songs.tick(5);
  assert.equal(objects.get(2).signal, 65535);
  assert.equal(songs.top.obj, 1);
  songs.tick(6);
  assert.equal(songs.top, null);
  assert.equal(events.length, 4);
});

test('no adjustment traffic at steady gain, pause/resume and disposal cover just our voices', () => {
  const { objects, songs } = machine({ 1: song(60) });
  const audio = recorder(), played = audio.play, gains = [];
  audio.play = (...args) => ({ ...played(...args), get paused() { return paused; },
    pause: () => { paused = true; }, resume: () => { paused = false; }, adjust: ({ gain }) => gains.push(gain) });
  let paused = false;
  const f = createFollower(audio);
  objects.set(5, { number: 1, loop: -1 });
  songs.play(5, 0);
  for (let i = 0; i < 60; i++) f.follow(songs);
  assert.deepEqual(gains, []);
  f.pause(); f.follow(songs); assert.ok(paused);
  f.resume(); assert.ok(!paused);
  songs.volume = 6; f.follow(songs); f.follow(songs);
  songs.enabled = 0; f.follow(songs);
  assert.deepEqual(gains, [.4, 0]);
  f.stop(); f.stop();
  assert.deepEqual(audio.take(), ['play g0.1 1', 'stop g0.1']);
  const unavailable = createFollower({ play() { throw Error('lost driver'); } });
  unavailable.follow(songs);
  assert.equal(songs.top.obj, 5);
});

// Tiny synthetic SCI resource map with a single diagnostic tone.
function sciTestFiles(duration = 12) {
  const cue = song(duration);
  cue[2] = 4; // AdLib channel
  const patch = new Uint8Array(2 + 1344);
  patch[0] = 0x89;
  for (const op of [2, 15]) {
    patch[op + 1] = 1;
    patch[op + 3] = 15;
    patch[op + 5] = 1;
  }
  return new Map([
    ['resource.map', Uint8Array.of(0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 255, 255)],
    ['resource.000', new Uint8Array(8)],
    ['patch.003', patch],
    ['sound.001', Uint8Array.of(0x84, 0, ...cue)],
  ]);
}

test('mixed library preserves IDs, renders AGI and AdLib PCM, skips bad instruments', () => {
  const files = sciTestFiles(), demo = agiFixture();
  const bank = sciBank([new Map(), demo, files]);
  assert.deepEqual(bank.ids, ['g1.0', 'g2.1']);
  assert.equal(bank.get('g1.0').seconds, .1);
  assert.equal(bank.get('g2.1').seconds, .2);
  for (const id of bank.ids) {
    const { left } = render(bank, id, { seconds: .1 });
    assert.ok(left.some(n => Math.abs(n) > .001));
    assert.ok(left.every(Number.isFinite));
  }
  files.delete('patch.003');
  assert.equal(sciBank([files]), null);
  demo.set('vol.0', new Uint8Array(1));
  assert.equal(sciBank([demo]), null);
});

test('browser remote joins a running song after consent and forgets it on exit', async () => {
  const bank = sciBank([sciTestFiles(120)]), batches = [];
  let now = 0;
  const remote = createRemoteAudio({ bank, now: () => now, send: batch => batches.push(batch) });
  const f = createFollower(remote.service);
  const { objects, songs } = machine({ 1: song(120) });
  objects.set(1, { number: 1, loop: 1 }); songs.play(1, 0);
  f.follow(songs); await turn();
  assert.equal(batches.length, 0);
  now = .5;
  remote.configure({ enabled: true, nonce: 1 }); await turn();
  const start = batches[0].messages.find(m => m.op === 'start');
  assert.equal(start.asset, 'g0.1'); assert.equal(start.at, .5);
  f.stop(); await turn();
  assert.equal(batches.length, 1, 'backpressure');
  remote.drain(); await turn();
  assert.equal(batches[1].messages[0].op, 'stop');
  remote.dispose();
});

test('SyncTERM uses opt-in CTerm and PCM negotiation, bounded effects and separate cache consent', async t => {
  let requests = 0;
  const makeBank = () => { requests++; return sciBank([agiFixture(), sciTestFiles(120)]); };
  assert.equal(await openGameAudio(makeBank), undefined);
  assert.equal(await openGameAudio(makeBank, { enabled: true, syncterm: true }), undefined);
  assert.equal(requests, 0);
  const effects = terminalEffects(makeBank());
  assert.deepEqual(Object.keys(effects), ['g0.0']);
  assert.ok(effects['g0.0'].sample.length <= 8192);
  const ct = '\x1b[=67;84;101;114;109;1;331c';
  for (const [detect, cache] of [[false, false], [true, false], [true, true]]) {
    const wire = new MemoryTransport({ caps: capsForTerm('syncterm') });
    if (detect) {
      const ready = detectClient(wire, { timeoutMs: 2000 });
      await turn(); wire.take(); wire.send(ct);
      await turn(); wire.take(); wire.send('\x1b[<0;4;7c' + ct);
      await ready;
    }
    const session = new TerminalSession(wire);
    t.after(() => session.close());
    const write = wire.write.bind(wire);
    wire.write = b => {
      if (b.toString().includes('Q;libsndfile')) {
        queueMicrotask(() => wire.send('a\x1b[=7;100;1n\x1b[=7;101;1;2;1n'));
      }
      if (b.toString().includes('SyncTERM:C;L;')) {
        queueMicrotask(() => wire.send('\x1b_SyncTERM:C;L\n\x1b\\'));
      }
      return write(b);
    };
    const audio = await openGameAudio(makeBank, { session, syncterm: true, effects: 40, cache });
    assert.equal(audio.service.supported, detect);
    assert.equal(audio.service.play('g0.0', { gain: 0 }).active, false);
    const cue = audio.service.play('g0.0');
    assert.equal(cue.active, detect);
    await audio.close();
    assert.equal(cue.active, false);
    const bytes = Buffer.concat(wire.take()).toString();
    if (detect) {
      assert.equal((await session.key()).ch, 'a');
      assert.match(bytes, /Volume;C=2;V=10/);
      if (cache) {
        assert.match(bytes, /SyncTERM:C;L;taf-[a-f0-9]+\.wav/);
        assert.match(bytes, /SyncTERM:C;S;taf-[a-f0-9]+\.wav/);
        assert.match(bytes, /Load;S=242/);
      } else {
        assert.match(bytes, /LoadBlob;S=242/);
        assert.doesNotMatch(bytes, /C;[LS];/);
      }
    } else assert.equal(bytes, '');
  }
});

test('TAF preview stays silent with an empty bank and releases file access on withdrawal', () => {
  const send = () => {};
  assert.equal(previewAudio(send, {}), null);
  assert.equal(previewAudio(send, { sounds: sciBank([]) }), null);
  const preview = previewAudio(send, { sounds: sciBank([agiFixture()]) });
  assert.equal(preview.file('g0.0'), undefined);
  preview.configure({ enabled: true, nonce: 1 });
  assert.ok(preview.file('g0.0').length > 0);
  preview.configure({ enabled: false, nonce: 2 });
  assert.equal(preview.file('g0.0'), undefined);
  preview.dispose();
});
