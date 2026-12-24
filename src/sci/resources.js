// SCI0 resource files: resource.map, resource.001… and loose patch files.
// Works on a plain Map of lower-case file name -> Uint8Array, so it runs anywhere.
import { unpack } from './unpack.js';

export const TYPES = ['view', 'pic', 'script', 'text', 'sound', 'memory', 'vocab', 'font', 'cursor', 'patch'];
const u16 = (b, i) => b[i] | b[i + 1] << 8;

export class Resources {
  #index = new Map();
  #cache = new Map();

  constructor(files) {
    const map = files.get('resource.map');
    if (!map) throw new Error('No resource.map here. Point me at a folder holding an SCI0 game.');
    if (map.length % 6 || map.length < 12 || !map.subarray(-6, -4).every(b => b === 0xff))
      throw new Error('This resource.map is not in SCI0 format. SCI01, SCI1 and later games are not supported.');
    for (let i = 0; i + 6 <= map.length; i += 6) {
      const id = u16(map, i);
      if (id === 0xffff) break;
      const where = (u16(map, i + 2) | u16(map, i + 4) << 16) >>> 0;
      const key = this.#key(id >> 11, id & 2047);
      // A resource can be on several disks. Use the first volume that is present.
      const volume = files.get('resource.' + String(where >>> 26).padStart(3, '0'));
      if (volume && !this.#index.has(key)) this.#index.set(key, { volume, at: where & 0x3ffffff, id });
    }
    if (!this.#index.size) throw new Error('resource.map found, but none of its resource.00x volumes.');
    for (const [name, data] of files) { // patch files override the volumes
      const m = /^([a-z]+)\.(\d{3})$/.exec(name);
      const type = m ? TYPES.indexOf(m[1]) : -1;
      if (type >= 0 && data.length > 2 && (data[0] & 0x7f) === type)
        this.#index.set(this.#key(type, +m[2]), { patch: data.subarray(2 + data[1]) });
    }
  }

  #key(type, number) { return type << 16 | number; }
  has(type, number) { return this.#index.has(this.#key(TYPES.indexOf(type), number)); }
  list(type) {
    const t = TYPES.indexOf(type);
    return [...this.#index.keys()].filter(k => k >> 16 === t).map(k => k & 0xffff).sort((a, b) => a - b);
  }

  /** Decompressed bytes, or null when the game has no such resource. */
  get(type, number) {
    const key = this.#key(TYPES.indexOf(type), number);
    if (this.#cache.has(key)) return this.#cache.get(key);
    const entry = this.#index.get(key);
    if (!entry) return null;
    let data = entry.patch;
    if (!data) {
      const { volume, at, id } = entry;
      if (at + 8 > volume.length || u16(volume, at) !== id) throw new Error(`Damaged resource: ${type} ${number}`);
      const packed = u16(volume, at + 2) - 4, size = u16(volume, at + 4), method = u16(volume, at + 6);
      try { data = unpack(volume.subarray(at + 8, at + 8 + packed), size, method); }
      catch (cause) { throw new Error(`Could not unpack ${type} ${number}: ${cause.message}`, { cause }); }
    }
    this.#cache.set(key, data);
    return data;
  }
}
