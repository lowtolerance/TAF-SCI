import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine, adventure, createFollower, sciBank, agiFixture } from '../src/index.js';
import { Digital, sampleInfo, pcm } from '../src/sci/digital.js';
import { readMessages, Messages } from '../src/sci/messages.js';
import { Heap } from '../src/sci/vm.js';

const u16 = n => [n & 255, n >> 8 & 255];
const u32 = n => [...u16(n), ...u16(n >> 16)];
const sol = (flags, data) => Uint8Array.of(141, 11, 83, 79, 76, 0, ...u16(8000), flags, ...u32(data.length), ...data);

test('v2, v3 and v4 messages use distinct records and support lookahead, reference and continuation', () => {
  const v2 = Uint8Array.of(...u32(2000), 1, 0, 5, 4, 10, 0, 67, 0);
  const v3 = Uint8Array.of(...u32(3411), 0, 0, 1, 0, 5, 4, 3, 2, 7, 18, 0, 0, 0, 0, 65, 0);
  const v4 = Uint8Array.of(...u32(4000), ...u32(6), 3, 0,
    1, 0, 0, 1, 0, 43, 0, 2, 0, 0, 0,
    1, 0, 0, 2, 4, 45, 0, 0, 0, 0, 0,
    2, 0, 0, 1, 3, 43, 0, 0, 0, 0, 0,
    65, 0, 66, 0);
  const heap = new Heap(), out = heap.alloc(64);
  const m = new Messages({ vm: { heap }, resources: { get: (_, n) => [v2, v3, v4][n] } });
  assert.equal(m.get([5, 0, 4, out]), out);
  assert.equal(heap.string(out), 'C');
  assert.equal(m.kernel([0, 1, 5, 4, 3, 2, out]), 7);
  assert.equal(heap.string(out), 'A');
  const query = [2, 1, 0, 0, 1];
  assert.equal(m.kernel([3, ...query]), 2);
  assert.equal(m.kernel([0, ...query]), 3);
  assert.equal(m.kernel([1, out]), 3);
  m.kernel([6]);
  assert.equal(m.kernel([1, out]), 4);
  assert.equal(heap.string(out), 'B');
  m.kernel([7]);
  assert.equal(m.kernel([1, out]), 4);
  assert.equal(m.kernel([1, out]), 0);
  m.kernel([8, out]);
  assert.deepEqual(query.map((_, i) => heap.r16(out + i * 2)), [2, 1, 0, 0, 2]);
  assert.throws(() => readMessages(v4.slice(0, -4)), /offset/);
});

test('SOL and RIFF conversion supports signedness, DPCM, clamping and truncation', () => {
  const samples = b => [...pcm(sampleInfo(b)).sample];
  assert.deepEqual(samples(sol(0, [0,128,255])), [0,128,255]);
  assert.deepEqual(samples(sol(8, [0,128,255])), [128,0,127]);
  assert.deepEqual(samples(sol(1, [0x17,0x8e])), [129,150,129,128]);
  assert.deepEqual(samples(sol(1, Array(5).fill(0x77))).slice(-2), [255,255]);
  assert.deepEqual(samples(sol(13, [1,2,129,130])), [8,0,24,0,16,0,0,0]);
  assert.deepEqual(samples(sol(12, [0,128,255,127])), [0,128,255,127]);
  const wave = Uint8Array.of(...u32(0x46464952), ...u32(38), ...u32(0x45564157), ...u32(0x20746d66),
    ...u32(16), 1,0,1,0, ...u32(8000), ...u32(8000), 1,0,8,0, ...u32(0x61746164), ...u32(2), 0,255);
  assert.deepEqual(samples(wave), [0,255]);
  assert.equal(sampleInfo(sol(1,[34]).slice(0,-1)), undefined);
  assert.equal(sampleInfo(wave.slice(0,-1)), undefined);
});

test('speech follows the VM across pause, volume, resume, mute, finish and disposal', () => {
  const files = adventure('sci11'), bank = sciBank([agiFixture(), files]);
  const events = [], id = 'g1.a1.1.1.0.1';
  assert.equal(bank.get(id).raw.rate, 11025);
  const follower = createFollower({ play(name) {
    events.push(name);
    return { pause() { this.paused = true; events.push('pause'); }, resume() { this.paused = false; events.push('resume'); },
      adjust({ gain }) { events.push(gain); }, stop() { events.push('stop'); } };
  } }, n => 'g1.' + n);
  let tick = 0;
  const e = new Engine(files, { clock: { now: () => tick * 1000 / 60 } });
  e.run();
  const audio = (...args) => e.vm.kernel[0x75](args);
  const follow = () => follower.follow(e.songs);
  assert.equal(audio(1, 1,1,1,0,1), 17);
  assert.equal(audio(6), 65535);
  e.click(88, 110); tick++; e.run(); follow();
  tick += 5; audio(4); follow();
  tick += 20; assert.equal(audio(6), 5);
  audio(5); follow(); audio(8, 0); follow();
  tick += 12; e.run(); follow();
  assert.equal(audio(6), 65535);
  audio(2, 1,1,1,0,1); follow(); follower.stop();
  assert.deepEqual(events, [id, 'pause','resume',0,'stop',id,'stop']);
});

test('early and delta speech maps resolve sync cues and external SOL clips independently', () => {
  const cue = [142,0, 7,0, 31,0, 255,255], effect = sol(0,[128,80]);
  for (const delta of [false, true]) {
    const map = Uint8Array.from(delta ?
      [...u32(1), 1,2,3,129, 1,0,0, ...u16(cue.length), ...Array(11).fill(255)] :
      [1,2,3,1, ...u32(2), ...u16(cue.length), ...Array(10).fill(255)]);
    const fx = Uint8Array.from(delta ? [4,0,0,0,0, ...Array(5).fill(255)] : [4,0,0,0,0,0, ...Array(6).fill(255)]);
    const files = new Map([['resource.aud', Uint8Array.of(0,0,...cue,...effect)], ['resource.sfx', effect]]);
    const digital = new Digital({ files, get(t, n) { if (t === 'map') return n === 65535 ? fx : map; } });
    const obj = {}, vm = { set(o, k, v) { o[k] = v; } };
    assert.equal(digital.audio([2, 4], 0), 1);
    assert.equal(digital.audio([2, 7,1,2,3,1], 0), 1);
    digital.sync(vm, [0, obj, 7,1,2,3,1]);
    digital.sync(vm, [1, obj]);
    assert.deepEqual(obj, { syncTime:7, syncCue:31 });
    digital.sync(vm, [1, obj]);
    assert.equal(obj.syncCue, 65535);
  }
});
