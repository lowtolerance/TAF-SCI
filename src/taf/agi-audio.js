// Optional playback of AGI v2 PCjr-format SOUND resources. No host or timer.
// See docs/audio.md for the wire format, approximation and playback limits.
import { readResource } from '../agi/resources.js';

const rate = 12000, samplesPerTick = rate / 60;
const word = (data, i) => data[i] | data[i + 1] << 8;

// Keep a corrupt duration or a long score from allocating unbounded samples.
// The AGI VM owns completion flags, including when a sound cannot be heard.
function decode(data, budget) {
  if (data.length < 8 || word(data, 0) !== 8) return;
  const tracks = [];
  let length = 0;
  for (let c = 0; c < 4; c++) {
    const notes = [], start = word(data, c * 2), end = c < 3 ? word(data, c * 2 + 2) : data.length;
    if (start < 8 || end < start || end > data.length) return;
    let at = 0;
    for (let i = start; i < end; i += 5) {
      if (i + 2 > end) return;
      const ticks = word(data, i);
      if (ticks === 0xffff) break;
      if (i + 5 > end) return;
      at += ticks * samplesPerTick;
      if (at > rate * 120 || at * 2 > budget) return;
      const attenuation = data[i + 4] & 15, control = data[i + 3];
      const divisor = (data[i + 2] & 63) << 4 | (control & 15);
      const freq = divisor ? 111860 / divisor : 0;
      notes.push({ end: at, level: attenuation === 15 ? 0 : Math.round(6400 * 10 ** (-attenuation / 10)),
        freq: freq < rate / 2 ? freq : 0, noise: control & 7 });
    }
    tracks.push(notes);
    length = Math.max(length, at);
  }
  if (!length) return;
  const pcm = new DataView(new ArrayBuffer(length * 2));
  for (let c = 0; c < 4; c++) {
    let phase = 0, pos = 0, shift = 0x4000, third = 0;
    for (const { end, level, freq, noise } of tracks[c]) {
      if (!level || (!freq && c < 3)) { pos = end; continue; }
      for (; pos < end; pos++) {
        let wave;
        if (c === 3) {
          while (third < tracks[2].length && pos >= tracks[2][third].end) third++;
          const source = noise & 3;
          phase += (source === 3 ? tracks[2][third]?.freq ?? 0 : 1193180 / (512 << source)) / rate;
          if (phase >= 1) {
            phase -= 1;
            const feedback = noise & 4 ? (shift ^ (shift >> 1)) & 1 : shift & 1;
            shift = (shift >> 1) | (feedback << 14);
          }
          wave = shift & 1;
        } else {
          phase = (phase + freq / rate) % 1;
          wave = phase < .5;
        }
        pcm.setInt16(pos * 2, pcm.getInt16(pos * 2, true) + (wave ? level : -level), true);
      }
    }
  }
  return { sample: new Uint8Array(pcm.buffer), raw: { rate, bits: 16 }, channel: length <= rate ? 'effects' : 'music' };
}

export function* agiSounds(files, budget) {
  const count = Math.min(256, Math.floor((files.get('snddir')?.length ?? 0) / 3));
  for (let n = 0; n < count && budget > 0; n++) {
    let data;
    try { data = readResource(files, 'snd', n); } catch { continue; }
    const asset = data && decode(data, budget);
    if (asset) {
      budget -= asset.sample.length;
      yield [n, asset];
    }
  }
}
