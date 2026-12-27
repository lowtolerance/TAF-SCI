// The interpreter needs length and cue timing even without an audio service.
// Only a host building a bounded TAF bank needs the actual decoded samples.
const u16 = (b, p) => b[p] | b[p + 1] << 8;
const u24 = (b, p) => u16(b, p) + b[p + 2] * 65536;
const u32 = (b, p) => u16(b, p) + u16(b, p + 2) * 65536;
const key = tuple => 'a' + tuple.join('.');
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function wave(b) {
  if (u32(b, 8) !== 0x45564157) return;
  let rate, bits;
  for (let p = 12; p + 8 <= b.length;) {
    const tag = u32(b, p), n = u32(b, p + 4);
    p += 8;
    if (p + n > b.length) return;
    if (tag === 0x20746d66 && n >= 16) {
      if (u16(b, p) !== 1 || u16(b, p + 2) !== 1) return;
      rate = u32(b, p + 4);
      bits = u16(b, p + 14);
    }
    if (tag === 0x61746164 && rate && (bits === 8 || bits === 16))
      return { rate, bits, data: b.subarray(p, p + n), signed: bits === 16 };
    p += n + (n & 1);
  }
}

function sol(b) {
  const start = 2 + b[1];
  if (![7, 11, 12].includes(b[1]) || u32(b, 2) !== 0x4c4f53) return;
  const n = b[1] === 7 ? b.length - start : u32(b, 9);
  if (start + n > b.length || n <= 0) return;
  return { rate: u16(b, 6), bits: b[8] & 4 ? 16 : 8, compressed: b[8] & 1,
    signed: !!(b[8] & 8), data: b.subarray(start, start + n) };
}

const step8 = [0, 1, 2, 3, 6, 10, 15, 21];
function step16(code) {
  if (code < 2) return code * 8;
  if (code < 33) return (code - 1) * 16;
  if (code < 97) return 512 + (code - 33) * 8;
  if (code < 113) return 1024 + (code - 97) * 64;
  if (code < 121) return 2048 + (code - 113) * 256;
  if (code < 125) return 4096 + (code - 121) * 1024;
  return 8192 + (code - 125) * 4096;
}

export function sampleInfo(b) {
  if (!b || b.length < 9) return;
  const info = u32(b, 0) === 0x46464952 ? wave(b) : sol(b);
  if (!info || info.rate < 1000 || info.rate > 192000) return;
  const bytes = info.data.length * (info.compressed ? 2 : 1), frames = bytes * 8 / info.bits;
  if (!frames || !Number.isInteger(frames)) return;
  return { ...info, bytes, ticks: Math.ceil(frames * 60 / info.rate) };
}

export function pcm(info) {
  const { data, bits, rate, signed, compressed } = info;
  const sample = new Uint8Array(info.bytes);
  if (!compressed) {
    sample.set(data);
    if (signed !== (bits === 16))
      for (let i = bits / 8 - 1; i < sample.length; i += bits / 8) sample[i] ^= 128;
  } else if (bits === 8) {
    let value = 128;
    for (let i = 0; i < sample.length; i++) {
      const code = i & 1 ? data[i >> 1] & 15 : data[i >> 1] >> 4;
      sample[i] = value = clamp(value + (code < 8 ? step8[code] : -step8[15 - code]), 0, 255);
    }
  } else {
    const view = new DataView(sample.buffer);
    let value = 0;
    for (const [i, code] of data.entries()) {
      value = clamp(value + (code & 128 ? -1 : 1) * step16(code & 127), -32768, 32767);
      view.setInt16(i * 2, value, true);
    }
  }
  return { sample, raw: { bits, rate }, channel: 'effects' };
}

function* mapped(module, b, volume) {
  if (!volume || !b) return;
  let tail = 0;
  while (tail < b.length && b[b.length - tail - 1] === 255) tail++;
  if (module === 65535) {
    const width = tail === 6 ? 6 : 5;
    let at = 0;
    for (let i = 0; i + width <= b.length && u16(b, i) !== 65535; i += width) {
      at = width === 6 ? u32(b, i + 2) : at + u24(b, i + 2);
      if (at >= volume.length) break;
      yield [[u16(b, i)], volume.subarray(at)];
    }
    return;
  }
  const delta = tail === 11;
  let at = delta ? u32(b, 0) : 0, p = delta ? 4 : 0;
  while (p + (delta ? 7 : 10) <= b.length && u32(b, p) !== 0xffffffff) {
    const seq = b[p + 3], tuple = [module, b[p], b[p + 1], b[p + 2], seq & 63];
    at = delta ? at + u24(b, p + 4) : u32(b, p + 4);
    p += delta ? 7 : 8;
    let sync = 0, extra = 0;
    if (!delta || seq & 128) { sync = u16(b, p); p += 2; }
    if (delta && seq & 64) { extra = u16(b, p); p += 2; }
    if (p > b.length || at + sync + extra >= volume.length) break;
    yield [tuple, volume.subarray(at + sync + extra), volume.subarray(at, at + sync)];
  }
}

function patchName([module, n, v, c, s]) {
  const part = (i, len) => i.toString(36).padStart(len, '0');
  return part(module, 3) + part(n, 2) + part(v, 2) + '.' + part(c, 2) + part(s, 1);
}

export class Digital {
  #maps = new Map();
  volume = 127;
  constructor(resources) { this.resources = resources; }
  *entries(module) {
    const r = this.resources, files = r.files;
    const volume = module === 65535 && files.has('resource.sfx') ? files.get('resource.sfx') : files.get('resource.aud');
    yield* mapped(module, r.get('map', module), volume);
  }
  find(tuple, sync = false) {
    const r = this.resources, single = tuple.length === 1, module = single ? 65535 : tuple[0];
    const direct = single ? r.get(sync ? 'sync' : 'audio', tuple[0]) :
      r.files.get((sync ? '#' : '@') + patchName(tuple));
    if (direct) return direct;
    if (!this.#maps.has(module)) {
      if (this.#maps.size >= 4) this.#maps.delete(this.#maps.keys().next().value);
      const map = new Map();
      for (const [t, audio, cues] of this.entries(module)) map.set(key(t), [audio, cues]);
      this.#maps.set(module, map);
    }
    return this.#maps.get(module).get(key(tuple))?.[+sync];
  }
  *assets(budget) {
    const r = this.resources, seen = new Set(), self = this;
    function* tuples() {
      for (const n of r.list('audio')) yield [n];
      for (const name of r.files.keys()) {
        const parts = /^@([a-z0-9]{3})(\w\w)(\w\w)\.(\w\w)(\w)$/.exec(name);
        if (parts) yield parts.slice(1).map(v => parseInt(v, 36));
      }
      for (const module of r.list('map')) for (const [tuple] of self.entries(module)) yield tuple;
    }
    for (const tuple of tuples()) {
      const id = key(tuple);
      if (seen.has(id)) continue;
      seen.add(id);
      const info = sampleInfo(this.find(tuple));
      if (!info || info.bytes > budget) continue;
      budget -= info.bytes;
      yield [id, pcm(info)];
      if (!budget) break;
    }
  }
  tick(now) {
    const clip = this.clip;
    if (!clip) return;
    if (!clip.paused) clip.position += (now - clip.last) & 65535;
    clip.last = now;
    if (clip.position >= clip.ticks) this.clip = null;
  }
  audio([op, ...args], now) {
    this.tick(now);
    switch (op) {
      case 1: case 2: {
        this.clip = null;
        const tuple = args.slice(0, 5);
        if (tuple.length !== 1 && tuple.length !== 5) return 0;
        const info = sampleInfo(this.find(tuple));
        if (!info) return 0;
        if (op === 2) this.clip = { number: key(tuple), position: 0, ticks: info.ticks, last: now, paused: false };
        return info.ticks;
      }
      case 3: this.clip = null; break;
      case 4: case 5: if (this.clip) this.clip.paused = op === 4; break;
      case 6: return this.clip?.position ?? 65535;
      case 7: this.rate = args[0] || this.rate; return this.rate ?? 11025;
      case 8: if (args.length) this.volume = Math.min(127, args[0]); return this.volume;
      case 9: return 1;
    }
    return 0;
  }
  sync(vm, [op, obj, ...tuple]) {
    if (op === 0) {
      this.cues = this.find(tuple, true);
      this.p = this.cues?.[0] === 0x8e ? 2 + this.cues[1] : 0;
      vm.set(obj, 'syncCue', this.cues?.length ? 0 : 65535);
    } else if (op === 1) {
      const t = this.cues && this.p + 2 <= this.cues.length ? u16(this.cues, this.p) : 65535;
      vm.set(obj, 'syncTime', t);
      vm.set(obj, 'syncCue', t === 65535 || this.p + 4 > this.cues.length ? 65535 : u16(this.cues, this.p + 2));
      this.p += 4;
    } else if (op === 2) this.cues = null;
  }
}
