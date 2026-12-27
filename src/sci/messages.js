// DOS MSG records address a line by (noun, verb, condition, sequence).
// Keep one decoded module per player, with an independent continuation stack.
const word = (b, i) => b[i] | b[i + 1] << 8;
const key = tuple => tuple.join('/');

export function readMessages(bytes) {
  const lines = new Map();
  if (!bytes) return lines;
  const version = Math.floor((word(bytes, 0) + word(bytes, 2) * 65536) / 1000);
  const [start, width] = { 2: [6, 4], 3: [8, 10], 4: [10, 11] }[version] ?? [];
  if (!start) throw Error('Unknown SCI message version ' + version);
  const count = word(bytes, start - 2), strings = start + width * count;
  if (strings > bytes.length) throw Error('Truncated SCI message table');
  for (let p = start; p < strings; p += width) {
    const tuple = version === 2 ? [bytes[p], bytes[p + 1], 0, 1] : Array.from(bytes.subarray(p, p + 4));
    const ref = version === 4 ? Array.from(bytes.subarray(p + 7, p + 10)) : [0, 0, 0];
    const offset = word(bytes, p + (version === 2 ? 2 : 5));
    if (offset < strings || offset >= bytes.length) throw Error('Invalid SCI message offset');
    lines.set(key(tuple), { tuple, ref, talker: version === 2 ? 0 : bytes[p + 4], offset, bytes });
  }
  return lines;
}

function body({ bytes, offset }) {
  const end = bytes.indexOf(0, offset);
  if (end < 0) throw Error('Unterminated SCI message');
  let text = '';
  for (let i = offset; i < end; i++) text += String.fromCharCode(bytes[i]);
  return text;
}

export class Messages {
  cursor = [];
  saved = [];
  last = [0, 0, 0, 0, 0];
  constructor(engine) { this.engine = engine; }
  lookup([module, ...tuple]) {
    if (this.module !== module) {
      this.lines = readMessages(this.engine.resources.get('message', module));
      this.module = module;
    }
    return this.lines.get(key(tuple));
  }
  next(dest) {
    const pending = dest ? this.cursor : this.cursor.map(a => a.slice());
    for (let i = 0; i < 64 && pending.length; i++) {
      const pos = pending.at(-1), line = this.lookup(pos);
      if (!line) { pending.pop(); continue; }
      pos[4]++;
      if (line.ref.some(Boolean)) {
        if (pending.length >= 32) throw Error('Circular SCI message reference');
        pending.push([pos[0], ...line.ref, 1]);
        continue;
      }
      if (dest) {
        this.last = [pos[0], ...line.tuple];
        const text = body(line).replace(/\([A-Z][A-Z0-9 .,'!?-]*\)\s*/g, '')
          .replace(/\\([0-9a-fA-F]{2}|.)/g, (_, s) => s.length === 2 ? String.fromCharCode(parseInt(s, 16)) : s);
        this.engine.vm.heap.put(dest, text);
      }
      return line.talker;
    }
    if (dest) this.engine.vm.heap.put(dest, '');
    return 0;
  }
  get([noun, module, verb, dest]) {
    this.cursor = [[module, noun, verb, 0, 1]];
    this.next(dest);
    return dest;
  }
  kernel([op, module, noun, verb, cond, seq, dest]) {
    const query = [module, noun, verb, cond, seq];
    switch (op) {
      case 0: this.cursor = [query]; return this.next(dest);
      case 1: return this.next(module);
      case 2: { const line = this.lookup(query); return line ? body(line).length + 1 : 0; }
      case 3: case 4: case 5: return this.lookup(query)?.ref[op - 3] ?? 65535;
      case 6:
        if (this.saved.length >= 32) throw Error('SCI message stack overflow');
        this.saved.push(this.cursor.map(a => a.slice())); break;
      case 7: this.cursor = this.saved.pop() ?? []; break;
      case 8: this.last.forEach((v, i) => this.engine.vm.heap.w16(module + 2 * i, v)); break;
    }
    return 0;
  }
}
