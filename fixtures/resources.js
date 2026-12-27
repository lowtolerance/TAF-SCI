// Tiny original DOS game builders. Write ordinary uncompressed PC records so
// fixtures exercise the map reader, decompressor and VM through the same API.
import { TYPES } from '../src/sci/resources.js';
const le = n => [n & 255, n >> 8 & 255];

export function buildResources(dialect, entries) {
  const flat = dialect === 'sci0' || dialect === 'sci01';
  const heap = dialect === 'sci11';
  if (!flat && !heap && dialect !== 'sci1') throw Error('Unsupported fixture dialect ' + dialect);
  const map = [], vol = [], tables = new Map();
  for (const [name, no, bytes] of entries) {
    const type = TYPES.indexOf(name), size = bytes.length, offset = vol.length;
    if (type < 0 || !Number.isInteger(no) || no < 0 || no > (flat ? 2047 : 65535) || size > 65531)
      throw Error('Invalid fixture resource ' + name + ' ' + no);
    if (flat) {
      const id = le(type << 11 | no);
      map.push(...id, ...le(offset), ...le(offset >> 16));
      vol.push(...id);
    } else {
      if (!tables.has(type)) tables.set(type, []);
      const index = tables.get(type);
      if (heap) index.push(...le(no), ...le(offset >> 1), offset >> 17);
      else index.push(...le(no), ...le(offset), ...le(offset >> 16));
      vol.push(type | 128, ...le(no));
    }
    vol.push(...le(size + (heap ? 0 : 4)), ...le(size), 0, 0);
    for (const value of bytes) vol.push(value);
    if (heap && vol.length % 2) vol.push(0);
  }
  if (flat) map.push(255, 255, 255, 255, 255, 255);
  else {
    const records = [];
    for (const [type, table] of [...tables].sort(([a], [b]) => a - b)) {
      map.push(128 | type, ...le(3 * (tables.size + 1) + records.length));
      records.push(...table);
    }
    if (map.length + 3 + records.length > 65535) throw Error('Fixture directory too large');
    map.push(255, ...le(map.length + 3 + records.length), ...records);
  }
  return new Map([['resource.map', new Uint8Array(map)], ['resource.000', new Uint8Array(vol)]]);
}
