import { songData } from './tracks.js';
// Normalized songs, as the interpreter sees them. Games wait for music to end or to reach a cue, so
// every song keeps time here whether or not anyone can hear it. A host with audio follows `top`.
export const FADE = 120; // ticks

export class Songs {
  songs = new Map(); // object address -> song
  enabled = 1;
  volume = 15;
  paused = false;
  last = 0;
  onEvent = null; // Existing low-level event hook for embedded players.
  #turns = 0;

  constructor(vm, resources) { this.vm = vm; this.resources = resources; }

  start(obj) {
    const number = this.vm.get(obj, 'number'), data = songData(this.resources, number);
    this.vm.set(obj, 'handle', obj);
    this.vm.set(obj, 'state', 1);
    if (this.resources.dialect && this.resources.dialect !== 'sci0') this.vm.set(obj, 'nodePtr', obj);
    this.vm.set(obj, 'signal', 0);
    this.songs.set(obj, { obj, number, data, playing: false, order: 0 });
  }
  play(obj, now) {
    if (!this.songs.has(obj)) this.start(obj);
    const song = this.songs.get(obj);
    Object.assign(song, { playing: true, paused: false, turn: ++this.#turns, at: 33, loopAt: 33, wait: 0, status: 0, order: now, fade: 0, loopTicks: 0, priority: this.vm.get(obj, 'priority'), loops: this.vm.gets(obj, 'loop') });
    this.vm.set(obj, 'state', 2);
    this.vm.set(obj, 'signal', 0);
    if (!song.data || song.data.length < 34) this.finish(song); else this.#delta(song);
  }
  finish(song) {
    song.playing = false;
    if (this.vm.isObject(song.obj)) { this.vm.set(song.obj, 'state', 0); this.vm.set(song.obj, 'signal', 0xffff); }
  }
  stop(obj) { const s = this.songs.get(obj); if (s?.playing) this.finish(s); }
  dispose(obj) { this.songs.delete(obj); if (this.vm.isObject(obj)) { this.vm.set(obj, 'handle', 0); this.vm.set(obj, 'state', 0); this.vm.set(obj, 'nodePtr', 0); } }
  update(obj) { const s = this.songs.get(obj); if (s) { s.priority = this.vm.get(obj, 'priority'); s.loops = this.vm.gets(obj, 'loop'); } }

  #delta(song) {
    let delta = 0;
    while (song.data[song.at] === 0xf8) { delta += 240; song.at++; }
    delta += song.data[song.at++] ?? 0;
    song.wait += delta;
    song.loopTicks += delta;
  }
  #event(song) {
    const { data } = song;
    if (song.at >= data.length) return this.#end(song);
    let status = data[song.at];
    if (status & 0x80) song.at++; else status = song.status;
    if (status === 0xfc) return this.#end(song);
    if (status === 0xf0) { while (song.at < data.length && data[song.at++] !== 0xf7); return this.#delta(song); }
    song.status = status;
    const kind = status >> 4, a = data[song.at++], b = kind === 12 || kind === 13 ? 0 : data[song.at++];
    if (status === 0xcf) { // channel 15 carries cues and the loop point
      if (a === 127) { song.loopAt = song.at; song.loopTicks = 0; }
      else this.vm.set(song.obj, 'signal', a);
    } else if (status === 0xbf && a === 0x60) this.vm.set(song.obj, 'signal', this.vm.get(song.obj, 'signal') + b);
    else this.onEvent?.(status, a, b);
    this.#delta(song);
  }
  #end(song) {
    if (song.loops === -1 || song.loops > 1) {
      if (song.loops > 0) this.vm.set(song.obj, 'loop', --song.loops);
      // Preserve elapsed tick debt over a real loop, but never spin on a zero-time loop.
      if (!song.loopTicks) song.wait = 1;
      song.at = song.loopAt; song.status = 0; song.loopTicks = 0;
      this.#delta(song);
    } else this.finish(song);
  }

  /** The song that is heard: the most important one playing, and the latest of equals. */
  get top() {
    if (this.paused) return null;
    let best = null;
    for (const song of this.songs.values()) {
      if (song.playing && !song.paused && (!best || song.priority > best.priority ||
          (song.priority === best.priority && song.turn > best.turn))) best = song;
    }
    return best;
  }
  gain(song) { return this.enabled ? this.volume / 15 * (song.volume ?? 1) * (song.fade > 0 ? song.fade / FADE : 1) : 0; }

  /** Advance to now (in 1/60 s). Only the most important song moves, as on one sound card. */
  tick(now) {
    const passed = Math.min(600, (now - this.last) & 0xffff); // SCI uses a wrapping 16-bit clock.
    this.last = now;
    if (this.paused || passed <= 0) return;
    for (const [obj] of this.songs) if (!this.vm.isObject(obj)) this.songs.delete(obj);
    const song = this.top;
    if (!song) return;
    if (song.fade && (song.fade -= passed) <= 0) return this.finish(song);
    song.wait -= passed;
    for (let n = 0; song.playing && song.wait <= 0 && n < 5000; n++) this.#event(song);
  }
}
