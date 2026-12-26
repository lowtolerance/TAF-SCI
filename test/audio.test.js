import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createSession } from '@lowtolerance/taf-audio';
import { Songs } from '../src/sci/sound.js';
import { createFollower, Engine, libraryBank, memoryStorage, readGame, sciBank } from '../src/index.js';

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
test('a real game: its songs load, and its script and the speakers agree on where a song ends', { skip }, () => {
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
  // Play the opening for real, and hear which songs it asks for.
  let now = 0; const heard = [];
  const session = createSession({ bank, now: () => now / 1000, sink: { start: (voice, id) => heard.push(id), stop() {}, pause() {}, resume() {}, level() {} } });
  session.grant(true);
  const engine = new Engine(files, { storage: memoryStorage(), clock: { now: () => now, date: () => new Date(1.7e12 + now) } }), f = createFollower(session.service);
  for (let i = 0; i < 4000 && now < 20000; i++) { const wait = engine.run(); if (wait === null) break; f.follow(engine.songs); now += Math.max(1, Math.min(wait, 50)); if (i % 200 === 150) engine.key(13); }
  assert.ok(heard.length > 0, 'the opening has music'); assert.ok(heard.every(id => bank.has(id)));
  f.stop(); session.service.dispose();
});
