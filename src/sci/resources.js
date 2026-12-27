// DOS resource maps, disk volumes and loose patches. Keep all I/O outside
// the reader so browser and terminal launches resolve the same resources.
import { unpack } from './unpack.js';

export const TYPES = [
  'view', 'pic', 'script', 'text', 'sound', 'memory', 'vocab', 'font', 'cursor', 'patch',
  'bitmap', 'palette', 'cdaudio', 'audio', 'sync', 'message', 'map', 'heap', 'audio36', 'sync36',
];
const extensions = [
  'v56', 'p56', 'scr', 'tex', 'snd', 'mem', 'voc', 'fon', 'cur', 'pat',
  'bit', 'pal', 'cda', 'aud', 'syn', 'msg', 'map', 'hep',
];
const patchType = new Map(extensions.map((ext, i) => [ext, i]));
patchType.set('v16', 0);
patchType.set('p16', 1);
const classic = new RegExp('^(' + TYPES.join('|') + ')\\.(\\d{3,5})$', 'i');
const later = new RegExp('^(\\d{1,5})\\.(' + [...patchType.keys()].join('|') + ')$', 'i');
export const GAME_FILE = new RegExp([
  classic.source, later.source, '^resource\\.(map|\\d{3}|msg|aud|sfx)$', '^(message|audio\\d*)\\.map$',
  '^[@#][a-z0-9]{7}\\.[a-z0-9]{3}$',
].join('|'), 'i');

const u16 = (b, i) => b[i] | b[i + 1] << 8;
const u32 = (b, i) => u16(b, i) + u16(b, i + 2) * 65536;
const key = (type, number) => Number.isInteger(number) && number >= 0 && number <= 65535
  ? type << 16 | number : -1;
const invalidMap = () => { throw new Error('Invalid or unsupported resource.map (expected PC SCI0, SCI01, SCI1 or SCI1.1)'); };

function headerMatches({ volume, at, type, number, flat }) {
  if (!volume || at + (flat ? 8 : 9) > volume.length) return false;
  return flat ? u16(volume, at) === (type << 11 | number)
    : (volume[at] & 127) === type && u16(volume, at + 1) === number;
}

// Flat maps share their six-byte shape through SCI1 middle, but the disk
// field shrank from six to four bits. Compare real volume IDs at each offset.
function readFlat(map, volume, bits) {
  const entries = [];
  for (let i = 0; i < map.length - 6; i += 6) {
    const id = u16(map, i), ref = u32(map, i + 2);
    if (id === 0xffff) break;
    entries.push({ flat: true, type: id >> 11, number: id & 2047,
      volume: volume(ref >>> bits), at: ref & (1 << bits) - 1 });
  }
  return { entries, bits };
}

function readDirectory(map, volume, stride) {
  const entries = [], tables = [];
  const first = u16(map, 1);
  if (first < 6 || first % 3 || first > map.length) return null;
  for (let i = 0; i < first; i += 3) {
    const tag = map[i], start = u16(map, i + 1);
    if (i === first - 3) {
      if (tag !== 255 || start !== map.length) return null;
      break;
    }
    const end = u16(map, i + 4);
    if (tag < 128 || tag >= 160 || end > map.length || end < start || (end - start) % stride) return null;
    const type = tag & 127;
    if (tables.includes(type)) return null;
    tables.push(type);
    for (let j = start; j < end; j += stride) {
      const number = u16(map, j);
      if (stride === 5) {
        const words = u16(map, j + 2) + (map[j + 4] << 16);
        entries.push({ type, number, volume: volume(0), at: words * 2 });
      } else {
        const ref = u32(map, j + 2);
        entries.push({ type, number, volume: volume(ref >>> 28), at: ref & 0xfffffff });
      }
    }
  }
  return entries.length ? { entries, stride } : null;
}

function readMap(map, volume) {
  // A directory can legitimately end in resource number 65535 (audio
  // map), so check its complete shape before testing the flat sentinel.
  let options = [readDirectory(map, volume, 6), readDirectory(map, volume, 5)].filter(Boolean);
  if (!options.length && map.length >= 12 && !(map.length % 6) && u16(map, map.length - 6) === 65535)
    options = [readFlat(map, volume, 26), readFlat(map, volume, 28)];
  if (!options.length) invalidMap();
  if (options.length === 1) return options[0];
  // A type table of 30 bytes could have either five or six records.
  const score = option => option.entries.filter(headerMatches).length;
  return score(options[1]) > score(options[0]) ? options[1] : options[0];
}

// The map, volume and script formats changed at different times. Determine
// the size convention separately, including SCI1.1 games with SCI1 maps.
function packedAdjustment({ entries, stride }) {
  if (!stride) return 4;
  for (const entry of entries) {
    if (!headerMatches(entry)) continue;
    const { volume, at } = entry;
    if (u16(volume, at + 7) !== 0) continue;
    const difference = u16(volume, at + 3) - u16(volume, at + 5);
    if (difference === 0 || difference === 4) return difference;
  }
  return stride === 5 ? 0 : 4;
}

function patch(name, data, extended) {
  const old = classic.exec(name), ext = later.exec(name);
  if (!old && !ext) return;
  const type = old ? TYPES.indexOf(old[1]) : patchType.get(ext[2]), number = +(old ? old[2] : ext[1]);
  if (number > 65535 || data.length < 2) return;
  const audio = type === 13 || type === 18;
  // SOL puts rate, sample format and size in the patch prefix. RIFF audio
  // can also be used directly, without any Sierra prefix.
  if (audio && u32(data, 0) === 0x46464952) return { type, number, patch: data };
  if ((data[0] & 127) !== type) return;
  let start = 2 + data[1];
  // Some SCI1.1 graphics patches have an extended editor header. Also
  // accept ordinary two-byte prefixes from resource exporters.
  if (extended && data.length >= 4 && (type === 0 || type === 1 || type === 11)) {
    const graphics = data[3] + (type === 11 ? 4 : 26);
    const marker = type === 0 ? 14 : type === 1 ? 38 : null;
    if ((data[1] & 128) || (marker && u16(data, graphics) === marker && u16(data, start) !== marker)) start = graphics;
  }
  if (start >= data.length) return;
  return { type, number, patch: audio ? data : data.subarray(start) };
}

function decode(entry, dialect) {
  if (entry.patch) return entry.patch;
  if (!headerMatches(entry)) throw new Error('Damaged resource header');
  const { volume, at, flat, adjustment } = entry;
  const start = at + (flat ? 8 : 9), packed = u16(volume, start - 6) - adjustment;
  const size = u16(volume, start - 4), method = u16(volume, start - 2);
  if (packed < 0 || start + packed > volume.length) throw new Error('Truncated resource volume');
  return unpack(volume.subarray(start, start + packed), size, method, dialect);
}

// A flat map alone cannot distinguish SCI0, SCI01 and early SCI1. Look for
// parser tables and VGA records without unpacking the entire game on startup.
function detectFlat(index, bits) {
  if (bits === 28) return 'sci1';
  let view;
  for (const entry of index.values()) {
    if (entry.type === 11) return 'sci1';
    if (!entry.type && !view) view = entry;
    if (!entry.patch && headerMatches(entry)) {
      const method = u16(entry.volume, entry.at + 6);
      if (method === 3 || method === 4) return 'sci1';
    }
  }
  if (index.has(key(6, 0))) return 'sci0';
  const vocab = index.get(key(6, 900));
  if (vocab) {
    try {
      const words = decode(vocab, 'sci01');
      let pos = 510;
      while (pos < words.length) {
        const end = words.indexOf(0, pos + 1);
        if (end === -1) break;
        pos = end + 4;
      }
      if (pos === words.length) return 'sci01';
    } catch { /* Leave a decoding error to the resource's caller. */ }
  }
  if (view) {
    try {
      if (decode(view, 'sci1')[1] & 128) return 'sci1';
    } catch { /* SCI0 and SCI01 use a different compression table. */ }
  }
  const names = index.get(key(6, 999));
  if (names) {
    try {
      const data = decode(names, 'sci01');
      if (data.length > 2 && 2 + u16(data, 0) * 2 > data.length && data.includes(0)) return 'sci01';
    } catch { /* Ambiguous flat archives can specify an explicit dialect. */ }
  }
  return 'sci0';
}

export class Resources {
  #index = new Map();
  #cache = new Map();

  constructor(files, { dialect = 'auto', era } = {}) {
    if (!['auto', 'sci0', 'sci01', 'sci1', 'sci11'].includes(dialect)) throw new Error('Unknown SCI dialect ' + dialect);
    this.files = new Map();
    for (const [name, data] of files) this.files.set(name.toLowerCase(), data);
    const map = this.files.get('resource.map');
    if (!map) throw new Error('No resource.map here. Point me at a folder holding an SCI game.');
    const archive = readMap(map, n => this.files.get('resource.' + String(n).padStart(3, '0')));
    const adjustment = this.#add(archive);
    if (!this.#index.size) throw new Error('resource.map found, but none of its resource.00x volumes.');
    const messages = this.files.get('message.map'), msgVolume = this.files.get('resource.msg');
    if (messages && msgVolume) this.#add(readMap(messages, () => msgVolume), true);
    const extended = this.has('heap', 0) || archive.stride === 5 || !adjustment;
    for (const [name, data] of this.files) {
      const entry = patch(name, data, extended || dialect === 'sci11');
      if (entry) this.#index.set(key(entry.type, entry.number), entry);
    }
    if (dialect === 'auto') {
      if (extended || this.has('heap', 0)) dialect = 'sci11';
      else dialect = archive.stride ? 'sci1' : detectFlat(this.#index, archive.bits);
    }
    this.dialect = dialect;
    this.era = dialect !== 'sci1' ? dialect : era ?? (archive.stride ? 'late' : archive.bits === 28 ? 'middle' : 'early');
    if (dialect === 'sci1' && !['early', 'middle', 'late'].includes(this.era)) throw new Error('Unknown SCI1 era ' + this.era);
    this.vga = dialect === 'sci11' || dialect === 'sci1';
    if (dialect === 'sci1') {
      const first = this.list('view')[0];
      if (first !== undefined) {
        try {
          const view = this.get('view', first);
          if (view[0] && view.length >= 8 + 2 * view[0]) this.vga = !!(view[1] & 128);
        } catch { /* Report an unreadable view if and when the game requests it. */ }
      }
    }
  }

  #add(archive, messages = false) {
    const adjustment = packedAdjustment(archive);
    for (const entry of archive.entries) {
      if (!entry.volume || (messages && entry.type !== 15)) continue;
      const id = key(entry.type, entry.number), previous = this.#index.get(id);
      // Duplicate resources on different disks are normal. Prefer the
      // first present disk with a matching header.
      if (messages || !previous || !headerMatches(previous)) this.#index.set(id, { ...entry, adjustment });
    }
    return adjustment;
  }

  has(type, number) { return this.#index.has(key(TYPES.indexOf(type), number)); }
  list(type) {
    const t = TYPES.indexOf(type);
    return [...this.#index.keys()].filter(k => k >> 16 === t).map(k => k & 0xffff).sort((a, b) => a - b);
  }

  /** Decompressed bytes, or null when the game has no such resource. */
  get(type, number) {
    const id = key(TYPES.indexOf(type), number);
    if (this.#cache.has(id)) return this.#cache.get(id);
    const entry = this.#index.get(id);
    if (!entry) return null;
    let data;
    try { data = decode(entry, this.dialect); }
    catch (cause) { throw new Error(`Could not unpack ${type} ${number}: ${cause.message}`, { cause }); }
    this.#cache.set(id, data);
    return data;
  }
}
