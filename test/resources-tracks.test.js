import test from 'node:test';
import assert from 'node:assert/strict';
import { songData } from '../src/sci/tracks.js';
import { buildResources } from '../fixtures/resources.js';
import { Resources } from '../src/sci/resources.js';

// Cue and volume events only. No instrument bank or audio service is needed.
function directory(...tracks) {
  let offset = 1;
  for (const [, ...parts] of tracks) offset += 2 + parts.length * 6;
  const table = [], body = [];
  for (const [id, ...parts] of tracks) {
    table.push(id);
    for (const part of parts) {
      table.push(0, 0, offset & 255, offset >> 8, part.length & 255, part.length >> 8);
      offset += part.length;
      body.push(...part);
    }
    table.push(255);
  }
  return Uint8Array.from([...table, 255, ...body]);
}

test('SCI01+ tracks merge independent deltas and local running status while preserving loop cues', () => {
  const cues = [15, 0, 3, 0xcf, 127, 0, 15, 6, 27, 1, 0xfc];
  const controls = [0x21, 2, 1, 0xb1, 7, 5, 4, 7, 25, 0xf8, 0, 0xfc];
  const sound = directory([7, [15, 0, 1, 0xcf, 22, 0, 0xfc]], [0, cues, controls, [0xfe, 0, 0, 0]]);
  for (const dialect of ['sci01', 'sci1', 'sci11']) {
    const r = new Resources(buildResources(dialect, [['sound', 3, sound]]), { dialect });
    const stream = songData(r, 3);
    assert.equal(stream[3], 2);
    assert.equal(stream[4], 4);
    assert.deepEqual([...stream.subarray(33)], [
      1, 0xb1, 7, 5, 2, 0xcf, 127, 0, 0xcf, 15, 2, 0xb1, 7, 25, 4, 0xcf, 27, 236, 0xfc,
    ]);
    assert.equal(songData(r, 3), stream);
    assert.equal(songData(r, 4), null);
    assert.deepEqual(r.get('sound', 3), sound);
  }
});

test('track selection skips damaged or digital-only entries and handles control-channel fallback', () => {
  const from = data => songData({ get: () => data, dialect: 'sci1' }, 1);
  const alt = directory([0, [0, 0, 0, 3]], [12, [15, 0, 1, 0xbf, 0x60, 2, 0xf8, 0, 0xfc]]);
  assert.deepEqual([...from(alt).subarray(33)], [1, 0xbf, 0x60, 2, 0xf8, 0, 0xfc]);
  assert.equal(from(directory([0, [0xfe, 0, 0]])), null);
  assert.equal(from(directory([0xf0, [0, 0, 0]])), null);
  assert.equal(from(Uint8Array.of(0, 0, 0, 10, 0)), null);
  assert.equal(from(directory([0, [15, 0, 0, 0xf0, 42]])), null);
});

test('SCI0 SOUND passes through unchanged', () => {
  const data = Uint8Array.of(0, 0, 0);
  assert.equal(songData({ get: () => data, dialect: 'sci0' }, 3), data);
});
