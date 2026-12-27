// Execution is a generator that yields whenever the game waits, so one
// process can host many players without threads.
import { dataOffset, GameError, MAGIC, readScript } from './script.js';
export { GameError, MAGIC };

const STACK = 0x400, STACK_END = 0x1c00;
export const signed = v => v << 16 >> 16;

export class Heap {
  bytes = new Uint8Array(65536);
  used = new Map(); // address -> size

  constructor() { this.free = [[STACK_END, 0xfff0 - STACK_END]]; }
  r8(a) { return this.bytes[a & 0xffff]; }
  w8(a, v) { this.bytes[a & 0xffff] = v; }
  r16(a) { return this.bytes[a & 0xffff] | this.bytes[a + 1 & 0xffff] << 8; }
  w16(a, v) { this.bytes[a & 0xffff] = v; this.bytes[a + 1 & 0xffff] = v >> 8; }

  alloc(size) {
    size = Math.max(4, size + 1 & ~1);
    const i = this.free.findIndex(([, n]) => n >= size);
    if (i < 0) return 0;
    const hole = this.free[i], at = hole[0];
    hole[0] += size; hole[1] -= size;
    if (!hole[1]) this.free.splice(i, 1);
    this.used.set(at, size);
    this.bytes.fill(0, at, at + size);
    return at;
  }
  release(at) {
    const size = this.used.get(at);
    if (size === undefined) return;
    this.used.delete(at);
    let i = this.free.findIndex(([a]) => a > at);
    if (i < 0) i = this.free.length;
    this.free.splice(i, 0, [at, size]);
    if (this.free[i + 1] && at + size === this.free[i + 1][0]) this.free[i][1] += this.free.splice(i + 1, 1)[0][1];
    if (i && this.free[i - 1][0] + this.free[i - 1][1] === at) this.free[i - 1][1] += this.free.splice(i, 1)[0][1];
  }
  get largest() { return Math.max(0, ...this.free.map(f => f[1])); }
  get available() { return this.free.reduce((n, f) => n + f[1], 0); }

  string(a, max = 65535) {
    let s = '';
    for (let c; s.length < max && (c = this.r8(a)); a++) s += String.fromCharCode(c);
    return s;
  }
  put(a, text) {
    for (let i = 0; i < text.length; i++) this.w8(a + i, text.charCodeAt(i));
    this.w8(a + text.length, 0);
  }
}

export class VM {
  heap = new Heap();
  acc = 0;
  sp = STACK;
  scripts = new Map();   // number -> {number, base, size, locals, exports, saids, synonyms}
  classes = [];          // class number -> {script, address}
  clones = new Set();
  retired = [];          // disposed scripts whose memory is not reusable yet
  steps = 0;
  kernel = [];
  #fields = new Map();   // species -> Map(selector -> property index)
  #methods = new Map();  // dictionary address -> Map(selector -> code address)

  constructor(resources) {
    this.resources = resources;
    this.dialect = resources.dialect ?? 'sci0';
    this.split = this.dialect === 'sci11';
    // SCI1.1 objects start at their magic number. The first five words
    // precede the usual species/superClass/info/name selectors.
    this.header = this.split ? 10 : 0;
    this.prefix = this.split ? 0 : 8;
    this.selectors = new Map();
    this.names = [];
    const u = (b, i) => b[i] | b[i + 1] << 8;
    const names = resources.get('vocab', 997), classes = resources.get('vocab', 996);
    if (!names || !classes) throw new GameError('This game has no class or selector tables, so it cannot run.');
    for (let i = 0, n = u(names, 0); i <= n; i++) {
      const at = u(names, 2 + 2 * i), name = String.fromCharCode(...names.subarray(at + 2, at + 2 + u(names, at)));
      this.names.push(name);
      if (!this.selectors.has(name)) this.selectors.set(name, i);
    }
    for (let i = 0; i + 4 <= classes.length; i += 4) this.classes.push({ script: u(classes, i + 2), address: 0 });
  }

  // ---- scripts ----
  load(number) {
    const present = this.scripts.get(number);
    if (present) return present;
    const data = this.resources.get('script', number);
    if (!data) throw new GameError(`The game asked for script ${number}, which is missing.`);
    if (this.dialect !== 'sci0') return this.#loadLater(number, data);
    const { heap } = this;
    let base = heap.alloc(data.length + 2);
    if (!base) { this.reclaim(); base = heap.alloc(data.length + 2); }
    if (!base) throw new GameError(`Out of heap space loading script ${number}.`);
    heap.bytes.set(data, base);
    const script = { number, base, size: data.length, locals: 0, localCount: 0, exports: [], synonyms: [], objects: [] };
    this.scripts.set(number, script);

    let p = base;
    const end = base + data.length, blocks = [];
    const type0 = heap.r16(base), size0 = heap.r16(base + 2);
    if (!(type0 >= 1 && type0 <= 10 && size0 >= 4 && size0 <= data.length)) { // the oldest interpreters: a count of locals first
      script.localCount = heap.r16(base);
      script.locals = heap.alloc(2 * script.localCount + 2);
      p += 2;
    }
    while (p + 2 <= end) {
      const type = heap.r16(p), size = heap.r16(p + 2);
      if (!type || size < 4) break;
      blocks.push([type, p + 4, size - 4]);
      p += size;
    }
    for (const [type, at, size] of blocks) if (type === 10) { script.locals = at; script.localCount = size >> 1; }
    for (const [type, at, size] of blocks) {
      if (type === 7) for (let i = 0, n = heap.r16(at); i < n; i++) script.exports.push(heap.r16(at + 2 + 2 * i));
      if (type === 3) for (let i = 0; i + 4 <= size && heap.r16(at + i) < 0x8000; i += 4) script.synonyms.push([heap.r16(at + i), heap.r16(at + i + 2)]);
      if (type === 8) for (let i = 0, n = heap.r16(at); i < n; i++) {
        const where = base + heap.r16(at + 2 + 2 * i);
        if (where < end) heap.w16(where, heap.r16(where) + base);
      }
    }
    for (const [type, at] of blocks) {
      if (type !== 1 && type !== 6) continue;
      const obj = at + 8, n = heap.r16(obj - 2);
      heap.w16(obj - 6, script.locals);
      let dict = obj + 2 * n;
      if (type === 6) {
        const number = heap.r16(obj);
        const fields = new Map();
        for (let i = 0; i < n; i++) fields.set(heap.r16(dict + 2 * i), i);
        this.#fields.set(number, fields);
        (this.classes[number] ??= { script: script.number, address: 0 }).address = obj;
        dict += 2 * n;
      }
      const methods = heap.r16(dict); // count, selectors, 0, code offsets
      for (let i = 0; i < methods; i++) {
        const slot = dict + 4 + 2 * methods + 2 * i;
        heap.w16(slot, heap.r16(slot) + base);
      }
      heap.w16(obj - 4, dict);
      script.objects.push(obj);
    }
    for (const obj of script.objects) { // class numbers become class addresses
      const parent = heap.r16(obj + 2);
      heap.w16(obj + 2, parent === 0xffff ? 0 : this.classAddress(parent));
    }
    this.#methods.clear();
    return script;
  }

  #loadLater(number, code) {
    const { heap } = this;
    const { script, objects, exports, pointers, data } = readScript(this.resources, number, code);
    let base = heap.alloc(script.size);
    if (!base) { this.reclaim(); base = heap.alloc(script.size); }
    if (!base) throw new GameError(`Out of heap space loading script ${number}.`);
    script.base = base;
    script.locals = script.localCount ? base + script.locals : 0;
    for (const [start, end, dest] of script.ranges) heap.bytes.set(data.subarray(start, end), base + dest);
    for (const [dest, target] of pointers) heap.w16(base + dest, base + target);
    script.exports = exports.map(entry => entry ? entry.code ?? base + entry.data : 0);
    this.scripts.set(number, script);
    // Register every class before resolving parents, including forward references.
    for (const { offset, fields, methods } of objects) {
      const obj = base + offset;
      script.objects.push(obj);
      heap.w16(obj + (this.split ? 8 : -6), number); // owning script, also copied by Clone
      if (!this.split) heap.w16(obj - 4, methods);
      if (fields.length) {
        const id = this.species(obj);
        this.#fields.set(this.split ? id : obj, new Map(fields.map((selector, i) => [selector, i])));
        (this.classes[id] ??= { script: number, address: 0 }).address = obj;
      }
    }
    try {
      for (const obj of script.objects) {
        const id = this.parent(obj), parent = id === 0xffff ? 0 : this.classAddress(id);
        heap.w16(obj + this.header + 2, parent);
        if (this.split) {
          if (parent && !(this.info(obj) & 0x8000)) heap.w16(obj + 4, heap.r16(parent + 4));
        } else {
          // Earlier scripts compare species with live class objects.
          const species = this.species(obj);
          heap.w16(obj, species === 0xffff ? 0 : this.classAddress(species));
        }
      }
    } catch (error) {
      this.scripts.delete(number);
      for (const c of this.classes) if (c && script.objects.includes(c.address)) {
        this.#fields.delete(this.split ? this.species(c.address) : c.address);
        c.address = 0;
      }
      heap.release(base);
      throw error;
    }
    return script;
  }

  classAddress(number) {
    const entry = this.classes[number];
    if (!entry) throw new GameError(`The game uses unknown class ${number}.`);
    if (!entry.address) this.load(entry.script);
    if (!entry.address && this.dialect !== 'sci0') throw new GameError(`Script ${entry.script} does not define class ${number}.`);
    return entry.address;
  }

  /** Forget a script unless other loaded code still inherits from it. */
  dispose(number) {
    const script = this.scripts.get(number);
    if (!script || number === 0) return;
    const within = a => a >= script.base && a < script.base + script.size;
    for (const other of this.scripts.values())
      if (other !== script && other.objects.some(o => within(this.parent(o)))) return;
    for (const c of this.clones) {
      const ownsMethods = script.codeBase ? this.#scriptNumber(c) === number : within(this.heap.r16(c - 4));
      if (within(this.parent(c)) || ownsMethods) { script.leaving = true; return; }
    }
    this.scripts.delete(number);
    for (const c of this.classes) if (c && within(c.address)) {
      if (script.codeBase) this.#fields.delete(this.split ? this.species(c.address) : c.address);
      c.address = 0;
    }
    // Code in this script may still be running, so its memory is reused only after the next wait.
    this.retired.push(script);
  }
  reclaim() {
    for (const s of [...this.scripts.values()]) if (s.leaving) { s.leaving = false; this.dispose(s.number); }
    for (const s of this.retired.splice(0)) {
      this.heap.release(s.base);
      if (!s.codeBase && this.heap.used.has(s.locals)) this.heap.release(s.locals);
    }
    this.#methods.clear();
  }

  scriptAt(address) {
    if (address >= 65536) {
      const number = Math.floor(address / 65536) - 1;
      const script = this.scripts.get(number) ?? this.retired.find(s => s.number === number);
      if (script && address - script.codeBase < script.codeSize) return script;
    }
    if (this.dialect === 'sci0') {
      const owner = this.#owner(address);
      if (owner) return owner;
    }
    throw new GameError(`Execution left the game's code at $${address.toString(16)}.`);
  }
  export(number, index) {
    const script = this.load(number), offset = script.exports[index];
    if (script.codeBase) return offset ?? 0;
    return offset === undefined ? 0 : script.base + offset & 0xffff;
  }

  // ---- objects ----
  isObject(a) {
    if (a < STACK_END || this.heap.r16(a - this.prefix) !== MAGIC) return false;
    if (this.clones.has(a)) return true;
    const script = this.#owner(a);
    return !!script && (!script.codeBase || script.objects.includes(a));
  }
  #owner(a) {
    for (const s of this.scripts.values()) if (a >= s.base && a < s.base + s.size) return s;
    return this.retired.find(s => a >= s.base && a < s.base + s.size);
  }
  #scriptNumber(obj) { return this.heap.r16(obj + (this.split ? 8 : -6)); }
  #count(obj) { return this.heap.r16(obj + (this.split ? 2 : -2)); }
  species(obj) { return this.heap.r16(obj + this.header); }
  parent(obj) { return this.heap.r16(obj + this.header + 2); }
  info(obj) { return this.heap.r16(obj + this.header + 4); }
  setInfo(obj, value) { this.heap.w16(obj + this.header + 4, value); }
  name(obj) {
    if (!this.isObject(obj)) return `$${obj.toString(16)}`;
    const pointer = this.split ? this.get(obj, 'name') : this.heap.r16(obj + 6);
    return this.heap.string(pointer, 40);
  }
  field(obj, selector) {
    const source = this.split && !(this.info(obj) & 0x8000) ? this.parent(obj) : obj;
    const i = this.#fields.get(this.species(source))?.get(selector);
    return i === undefined || i >= this.#count(obj) ? -1 : obj + 2 * i;
  }
  sel(name) { return this.selectors.get(name) ?? -1; }
  get(obj, name) { const a = this.field(obj, this.sel(name)); return a < 0 ? 0 : this.heap.r16(a); }
  gets(obj, name) { return signed(this.get(obj, name)); }
  set(obj, name, v) { const a = this.field(obj, this.sel(name)); if (a >= 0) this.heap.w16(a, v); }
  has(obj, name) { return this.field(obj, this.sel(name)) >= 0; }

  method(obj, selector) {
    for (let o = obj, depth = 0; o && depth < 64; o = this.parent(o), depth++) {
      if (this.dialect !== 'sci0') {
        const number = this.#scriptNumber(o), dict = this.heap.r16(o + (this.split ? 6 : -4));
        const script = this.scripts.get(number) ?? this.retired.find(s => s.number === number);
        const code = script?.methods[dict]?.[selector];
        if (code) return code;
        continue;
      }
      const dict = this.heap.r16(o - 4);
      let table = this.#methods.get(dict);
      if (!table) {
        table = new Map();
        const n = this.heap.r16(dict);
        for (let i = n - 1; i >= 0; i--) table.set(this.heap.r16(dict + 2 + 2 * i), this.heap.r16(dict + 4 + 2 * n + 2 * i));
        this.#methods.set(dict, table);
      }
      const code = table.get(selector);
      if (code) return code;
    }
    return 0;
  }

  clone(obj) {
    if (!this.isObject(obj)) throw new GameError('Cannot clone a value that is not an object.');
    const { heap, prefix } = this, size = prefix + 2 * this.#count(obj);
    let block = heap.alloc(size);
    if (!block) { this.reclaim(); block = heap.alloc(size); }
    if (!block) throw new GameError('Out of heap space for objects.');
    heap.bytes.copyWithin(block, obj - prefix, obj - prefix + size);
    const copy = block + prefix, info = this.info(obj);
    if (info & 0x8000) heap.w16(copy + this.header + 2, obj);
    this.setInfo(copy, info & 0x7fff | 1);
    this.clones.add(copy);
    return copy;
  }
  disposeClone(obj) {
    if (!this.clones.delete(obj)) return;
    this.heap.w16(obj - this.prefix, 0);
    this.heap.release(obj - this.prefix);
  }

  dumpFields() { return [...this.#fields].map(([n, f]) => [n, [...f]]); }
  loadFields(list) { this.#fields = new Map(list.map(([n, f]) => [n, new Map(f)])); this.#methods.clear(); }

  // ---- execution ----
  push(v) {
    if (this.sp >= STACK_END - 2) throw new GameError('The game ran out of stack.');
    this.heap.w16(this.sp, v); this.sp += 2;
  }
  resetStack() { this.sp = STACK; }

  /** Send one message from the interpreter: yield* vm.invoke(obj, 'doit', …). */
  *invoke(obj, selector, ...args) {
    const number = typeof selector === 'string' ? this.sel(selector) : selector, at = this.sp;
    if (number < 0) return 0;
    this.push(number); this.push(args.length);
    for (const a of args) this.push(a);
    yield* this.send(obj, at, this.sp, obj);
    this.sp = at;
    return this.acc;
  }

  /** Messages in [at, end) go to target. Methods are looked up from start, for super. */
  *send(target, at, end, start) {
    const { heap } = this;
    if (!this.isObject(target)) throw new GameError(`The game sent "${this.names[heap.r16(at)]}" to something that is not an object ($${target.toString(16)}).`);
    while (at < end) {
      const selector = heap.r16(at), argc = heap.r16(at + 2), slot = this.field(target, selector);
      if (slot >= 0) {
        if (argc) heap.w16(slot, heap.r16(at + 4)); else this.acc = heap.r16(slot);
      } else {
        const code = this.method(start, selector);
        if (!code) throw new GameError(`"${this.name(target)}" does not understand "${this.names[selector] ?? selector}".`);
        yield* this.run(code, target, at + 2);
      }
      at += 4 + 2 * argc;
    }
  }

  /** Run code until its ret. params points at the argument count. */
  *run(pc, self, params) {
    const { heap } = this, script = this.scriptAt(pc);
    const codeBase = script.codeBase ?? 0, m = codeBase ? this.resources.get('script', script.number) : heap.bytes;
    pc -= codeBase;
    const bases = [(this.scripts.get(0) ?? script).locals, script.locals, this.sp, params];
    const top = this.sp;
    let acc = this.acc, prev = 0, rest = 0;
    const w = a => heap.r16(a);
    const pop = () => { this.sp -= 2; return w(this.sp); };
    const frameStart = extra => {
      if (pc >= m.length) throw new GameError(`Missing frame size in script ${script.number}.`);
      const at = this.sp - m[pc++] - extra - 2 * rest;
      if (at < STACK) throw new GameError('The game read below the stack.');
      return at;
    };

    for (;;) {
      if (pc < 0 || pc >= m.length) throw new GameError(`Execution left script ${script.number}.`);
      if (!(++this.steps & 0xfffff)) yield { slice: true }; // never hog the process
      const op = m[pc++], byte = op & 1;
      const arg = () => {
        if (pc + (byte ? 1 : 2) > m.length) throw new GameError(`Truncated operand in script ${script.number}.`);
        const v = byte ? m[pc] : m[pc] | m[pc + 1] << 8;
        pc += byte ? 1 : 2;
        return v;
      };
      const sarg = () => { const v = arg(); return byte ? v << 24 >> 24 : signed(v); };

      if (op & 0x80) { // variables: which list, stack or accumulator, indexed, what to do
        const kind = op >> 5 & 3, indexed = op & 16, stack = op & 8;
        const at = bases[op >> 1 & 3] + 2 * (arg() + (indexed ? signed(acc) : 0)) & 0xffff;
        if (kind === 0) { if (stack) this.push(w(at)); else acc = w(at); }
        else if (kind === 1) {
          if (stack) heap.w16(at, pop());
          else { if (indexed) acc = pop(); heap.w16(at, acc); }
        } else {
          const v = w(at) + (kind === 2 ? 1 : -1) & 0xffff;
          heap.w16(at, v);
          if (stack) this.push(v); else acc = v;
        }
        continue;
      }

      switch (op >> 1) {
        case 0x00: acc = ~acc & 0xffff; break;
        case 0x01: acc = pop() + acc & 0xffff; break;
        case 0x02: acc = pop() - acc & 0xffff; break;
        case 0x03: acc = Math.imul(pop(), acc) & 0xffff; break;
        case 0x04: { const a = signed(pop()), b = signed(acc); acc = b ? a / b & 0xffff : 0; break; }
        case 0x05: { const a = signed(pop()), b = signed(acc); acc = b ? a % b & 0xffff : 0; break; }
        case 0x06: { const a = pop(); acc = acc > 15 ? 0 : a >>> acc; break; }
        case 0x07: { const a = pop(); acc = acc > 15 ? 0 : a << acc & 0xffff; break; }
        case 0x08: acc ^= pop(); break;
        case 0x09: acc &= pop(); break;
        case 0x0a: acc |= pop(); break;
        case 0x0b: acc = -acc & 0xffff; break;
        case 0x0c: acc = +!acc; break;
        case 0x0d: prev = acc; acc = +(pop() === acc); break;
        case 0x0e: prev = acc; acc = +(pop() !== acc); break;
        case 0x0f: prev = acc; acc = +(signed(pop()) > signed(acc)); break;
        case 0x10: prev = acc; acc = +(signed(pop()) >= signed(acc)); break;
        case 0x11: prev = acc; acc = +(signed(pop()) < signed(acc)); break;
        case 0x12: prev = acc; acc = +(signed(pop()) <= signed(acc)); break;
        case 0x13: prev = acc; acc = +(pop() > acc); break;
        case 0x14: prev = acc; acc = +(pop() >= acc); break;
        case 0x15: prev = acc; acc = +(pop() < acc); break;
        case 0x16: prev = acc; acc = +(pop() <= acc); break;
        case 0x17: { const d = sarg(); if (acc) pc += d; break; }
        case 0x18: { const d = sarg(); if (!acc) pc += d; break; }
        case 0x19: { const d = sarg(); pc += d; break; }
        case 0x1a: acc = sarg() & 0xffff; break;
        case 0x1b: this.push(acc); break;
        case 0x1c: this.push(sarg()); break;
        case 0x1d: this.sp -= 2; break;
        case 0x1e: this.push(w(this.sp - 2)); break;
        case 0x1f: {
          const n = 2 * arg();
          if (this.sp + n >= STACK_END) throw new GameError('The game ran out of stack.');
          heap.bytes.fill(0, this.sp, this.sp + n);
          this.sp += n;
          break;
        }
        case 0x20: case 0x22: case 0x23: { // call, callb, calle
          let code, owner = self;
          if (op >> 1 === 0x20) { const d = sarg(); code = d; }
          else if (op >> 1 === 0x22) code = this.export(0, arg());
          else { const s = arg(), i = arg(); code = this.export(s, i); }
          const at = frameStart(2);
          if (op >> 1 === 0x20) code = codeBase + ((pc + code) & 0xffff);
          heap.w16(at, w(at) + rest); rest = 0;
          if (!code) throw new GameError('The game called a procedure that does not exist.');
          this.acc = acc;
          yield* this.run(code, owner, at);
          acc = this.acc; this.sp = at;
          break;
        }
        case 0x21: { // callk
          const number = arg(), at = frameStart(2);
          const argc = w(at) + rest, args = new Array(argc);
          rest = 0;
          for (let i = 0; i < argc; i++) args[i] = w(at + 2 + 2 * i);
          const fn = this.kernel[number];
          if (!fn) throw new GameError(`Unsupported kernel function $${number.toString(16)} in script ${script.number}.`);
          this.acc = acc; this.self = self;
          let result = fn(args);
          if (result !== undefined && typeof result === 'object') result = yield* result;
          acc = result === undefined ? acc : result & 0xffff;
          this.sp = at;
          break;
        }
        case 0x24: this.acc = acc; this.sp = top; return;
        case 0x25: case 0x2a: case 0x2b: { // send, self, super
          let target = self, start = self;
          if (op >> 1 === 0x25) target = start = acc;
          else if (op >> 1 === 0x2b) start = this.classAddress(arg());
          const at = frameStart(0);
          if (rest) { heap.w16(at + 2, w(at + 2) + rest); rest = 0; }
          this.acc = acc;
          yield* this.send(target, at, this.sp, start);
          acc = this.acc; this.sp = at;
          break;
        }
        case 0x28: acc = this.classAddress(arg()); break;
        case 0x2c: { // &rest
          const from = arg(), count = w(params);
          for (let i = from; i <= count; i++) { this.push(w(params + 2 * i)); rest++; }
          break;
        }
        case 0x2d: { // lea
          const type = arg(), index = arg();
          acc = bases[type >> 1 & 3] + 2 * (index + (type & 16 ? signed(acc) : 0)) & 0xffff;
          break;
        }
        case 0x2e: acc = self; break;
        case 0x30: this.push(prev); break;
        case 0x31: acc = w(self + arg()); break;
        case 0x32: heap.w16(self + arg(), acc); break;
        case 0x33: this.push(w(self + arg())); break;
        case 0x34: { const at = self + arg(); heap.w16(at, pop()); break; }
        case 0x35: case 0x36: case 0x37: case 0x38: { // ++prop, --prop, to acc or stack
          const at = self + arg(), v = w(at) + (op >> 1 & 1 ? 1 : -1) & 0xffff;
          heap.w16(at, v);
          if (op >> 1 < 0x37) acc = v; else this.push(v);
          break;
        }
        case 0x39: case 0x3a: { // lofsa, lofss
          const value = script.absolute ? arg() : sarg();
          const offset = script.absolute ? value : (pc + value) & 0xffff;
          const address = codeBase ? script.base + dataOffset(script, offset) : offset;
          if (op >> 1 === 0x39) acc = address; else this.push(address);
          break;
        }
        case 0x3b: this.push(0); break;
        case 0x3c: this.push(1); break;
        case 0x3d: this.push(2); break;
        case 0x3e:
          if (byte && codeBase) { // debug "file" followed by a zero-terminated filename
            const end = m.indexOf(0, pc);
            if (end < 0) throw new GameError('Unterminated debug filename.');
            pc = end + 1;
          } else this.push(self);
          break;
        case 0x3f: pc += 2; break; // debug line number
        default: throw new GameError(`Unknown instruction $${op.toString(16)} at $${(pc - 1).toString(16)}.`);
      }
    }
  }
}
