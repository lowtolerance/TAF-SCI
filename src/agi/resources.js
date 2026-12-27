// PC AGI v2 directories and resources. No path resolution or game-supplied code evaluation.
export const AGI_FILE = /^(?:logdir|picdir|viewdir|snddir|vol\.(?:\d|1[0-5])|object|words\.tok)$/i;

export function isAgiGame(files) {
  const names = new Set(Array.from(files instanceof Map ? files.keys() : files, name => name.toLowerCase()));
  return names.has('logdir') && names.has('vol.0') && !names.has('resource.map');
}

function requireData(check, label) {
  if (!check) throw new Error('Invalid AGI v2 ' + label);
}
export function word(data, at) {
  requireData(at >= 0 && at + 1 < data.length, 'word offset');
  return data[at] | data[at + 1] << 8;
}
export function readResource(files, kind, id) {
  const dir = files.get(kind + 'dir'), i = id * 3;
  requireData(dir && Number.isInteger(id) && id >= 0 && id <= 255 && i + 2 < dir.length, kind + ' directory entry ' + id);
  const volume = dir[i] >> 4, data = files.get('vol.' + volume);
  const offset = (dir[i] & 15) << 16 | dir[i + 1] << 8 | dir[i + 2];
  requireData(data && data[offset] === 0x12 && data[offset + 1] === 0x34 && data[offset + 2] === volume,
    kind + ' volume header ' + id);
  const start = offset + 5, end = start + word(data, offset + 3);
  requireData(end <= data.length, kind + ' length ' + id);
  return data.subarray(start, end);
}

// The standard AGI PC string table encoding.
const strings = bytes => Uint8Array.from(bytes, (b, i) => b ^ 'Avis Durgan'.charCodeAt(i % 11));
function stringAt(bytes, position) {
  requireData(position >= 0 && position < bytes.length, 'string offset');
  const end = bytes.indexOf(0, position);
  requireData(end >= 0 && end - position <= 4096, 'string');
  return String.fromCharCode(...bytes.subarray(position, end));
}
export function readLogic(data) {
  const n = word(data, 0), count = data[n + 2], base = n + 3, start = base + 2 + 2 * count;
  requireData(start <= data.length, 'logic message table');
  const table = strings(data.subarray(start)), messages = [''];
  let decoded = 0;
  for (let i = 1; i <= count; i++) {
    const ptr = word(data, base + i * 2);
    messages.push(ptr ? stringAt(table, base + ptr - start) : '');
    decoded += messages[i].length;
    requireData(decoded <= 131072, 'message length');
  }
  return { code: data.subarray(2, n + 2), messages };
}

export function inventory(data) {
  const names = [], rooms = new Uint8Array(256);
  if (!data?.length) return { names, rooms };
  requireData(data.length <= 65535, 'inventory length');
  if (word(data, 0) > data.length - 3) data = strings(data);
  const bytes = word(data, 0);
  requireData(bytes % 3 === 0 && bytes <= 768 && bytes + 3 <= data.length, 'inventory index');
  for (let i = 3; i < 3 + bytes; i += 3) {
    rooms[names.length] = data[i + 2];
    names.push(stringAt(data, word(data, i) + 3));
  }
  return { names, rooms };
}

export function vocabulary(data) {
  const words = new Map();
  if (!data?.length) return words;
  requireData(data.length >= 52 && data.length <= 65535, 'WORDS.TOK length');
  let prev = '';
  for (let i = 52; i + 3 < data.length;) {
    const count = data[i++];
    requireData(count <= prev.length, 'word prefix');
    let text = prev.slice(0, count), b;
    do {
      requireData(i < data.length && text.length < 128, 'word');
      b = data[i++]; text += String.fromCharCode((b & 127) ^ 127);
    } while (!(b & 128));
    requireData(i + 1 < data.length, 'word group');
    words.set(text, data[i] * 256 + data[i + 1]); i += 2; prev = text;
  }
  return words;
}

export function parse(text, dictionary) {
  const input = text.toLowerCase().replace(/['`]/g, '').split(/[^a-z0-9]+/).filter(Boolean).slice(0, 40);
  const groups = [], words = [];
  for (let i = 0; i < input.length;) {
    let end = input.length;
    while (end > i && !dictionary.has(input.slice(i, end).join(' '))) end--;
    if (end === i) return { groups, words, unknown: words.length + 1 };
    const word = input.slice(i, end).join(' '), group = dictionary.get(word);
    if (group !== 0) { groups.push(group); words.push(word); }
    i = end;
  }
  return { groups, words, unknown: 0 };
}
