// SCI01 and SCI1 separate the mutable part of a script at load time.
// SCI1.1 does the same split at compile time (SCR code and HEP data).
// Keep code in the cached resource and only allocate live data in the game heap.
export class GameError extends Error {}
export const MAGIC = 0x1234;

function reader(data, label) {
  function check(ok, what) {
    if (!ok) throw new GameError(`Damaged ${label} (${what}).`);
  }
  function word(at) {
    check(at >= 0 && at + 2 <= data.length, 'word outside resource');
    return data[at] | data[at + 1] << 8;
  }
  return { check, word };
}

// A range maps [original start, original end) to a byte offset in the compact heap.
// The small number of data blocks in a script makes a linear scan sufficient.
export function dataOffset(script, offset) {
  for (const [start, end, dest] of script.ranges)
    if (offset >= start && offset < end) return dest + offset - start;
  throw new GameError(`Script ${script.number} refers to missing data at $${offset.toString(16)}.`);
}

export function readScript(resources, number, code) {
  const split = resources.dialect === 'sci11';
  const data = split ? resources.get('heap', number) : code;
  if (!data) throw new GameError(`The game asked for heap ${number}, which is missing.`);
  const { word, check } = reader(data, (split ? 'heap ' : 'script ') + number);
  const scr = split ? reader(code, 'script ' + number) : { word, check };
  // Code addresses are internal to the interpreter. Only data addresses are
  // stored in the game's 16-bit variables or returned by ScriptID.
  const script = { number, base: 0, size: 0, locals: 0, localCount: 0, exports: [], synonyms: [], objects: [],
    codeBase: (number + 1) * 65536, codeSize: code.length, ranges: [], methods: {},
    absolute: split || (resources.dialect === 'sci1' && resources.era !== 'early') };
  const objects = [], fixes = [], heapExports = new Set();
  let hasExportFixups = false;
  function keep(start, size) {
    if (size > 0) script.ranges.push([start, start + size, script.size]);
    script.size += size;
  }
  function relocations(start, end) {
    const count = word(start);
    let at = start + 2;
    // Some middle/late SCI1 tables have an uncounted leading zero.
    if (!split && count && at < end && !word(at)) at += 2;
    check(at + 2 * count <= end, 'truncated relocation table');
    for (let i = 0; i < count; i++, at += 2) fixes.push(word(at));
  }
  function object(offset, count, props, methods, end) {
    const fields = [];
    if (props !== null) {
      scr.check(props + count * 2 <= end, 'truncated property dictionary');
      for (let i = 0; i < count; i++) fields.push(scr.word(props + 2 * i));
    }
    objects.push({ offset, fields, methods });
    if (script.methods[methods]) return;
    const n = scr.word(methods), table = {};
    scr.check(methods + (split ? 2 : 4) + n * 4 <= end, 'truncated method dictionary');
    for (let i = 0; i < n; i++) {
      const id = scr.word(methods + 2 + i * (split ? 4 : 2));
      const target = scr.word(methods + 4 + (split ? 4 * i : 2 * (n + i)));
      scr.check(target < script.codeSize, 'method outside script');
      table[id] ??= script.codeBase + target;
    }
    script.methods[methods] = table;
  }

  if (split) {
    const end = word(0); // first byte of the HEP relocation table
    check(end >= 4 && end <= data.length, 'invalid relocation offset');
    script.locals = 4;
    script.localCount = word(2);
    let at = 4 + script.localCount * 2;
    check(at + 2 <= end, 'invalid local count');
    keep(0, end);
    while (at + 2 <= end && word(at) === MAGIC) {
      const count = word(at + 2);
      check(count >= 8 && at + 2 * count <= end, 'invalid object size');
      const props = word(at + 14) & 0x8000 ? word(at + 4) : null;
      object(at, count, props, word(at + 6), code.length);
      at += 2 * count;
    }
    check(at + 2 <= end && word(at) === 0, 'missing object terminator');
    if (end < data.length) relocations(end, data.length);
    const count = scr.word(6), table = scr.word(0);
    scr.check(8 + 2 * count <= code.length, 'truncated exports');
    for (let i = 0; i < count; i++) script.exports.push(scr.word(8 + i * 2));
    if (table && table !== code.length) {
      hasExportFixups = true;
      const n = scr.word(table);
      scr.check(table + 2 + 2 * n <= code.length, 'truncated relocation table');
      for (let i = 0; i < n; i++) heapExports.add(scr.word(table + 2 + i * 2));
    }
  } else {
    for (let p = 0; p < data.length;) {
      const type = word(p);
      if (!type) break;
      const size = word(p + 2), at = p + 4, end = p + size;
      check(size >= 4 && end <= data.length, 'invalid block size');
      if (type === 1 || type === 6) {
        const obj = at + 8, n = word(at + 6);
        check(word(at) === MAGIC && n >= 3 && obj + n * 2 <= end, 'invalid object');
        const props = type === 6 ? obj + 2 * n : null;
        const methodOffset = word(at + 4);
        const dict = methodOffset ? obj + methodOffset - 2 : obj + n * (type === 6 ? 4 : 2);
        check(dict >= obj + n * (type === 6 ? 4 : 2), 'invalid method offset');
        object(obj, n, props, dict, end);
        keep(at, 8 + 2 * n);
      } else if (type === 4 || type === 5 || type === 10) {
        if (type === 10) {
          script.locals = script.size;
          script.localCount = (size - 4) >> 1;
        }
        keep(at, size - 4); // said expressions, strings and variables
      } else if (type === 3) {
        for (let i = at; i + 4 <= end && word(i) < 0x8000; i += 4) script.synonyms.push([word(i), word(i + 2)]);
      } else if (type === 7) {
        const count = word(at), bytes = end - at - 2;
        check(2 * count <= bytes, 'truncated exports');
        // Some compilers count words in wide tables, others count pairs.
        let wide = count > 0 && bytes === 4 * count;
        if (count && script.absolute && count % 2 === 0 && bytes === 2 * count) {
          wide = true;
          for (let i = at + 4; i < end; i += 4) if (word(i)) { wide = false; break; }
        }
        const stride = wide ? 4 : 2;
        if (wide) script.absolute = true;
        for (let i = 0; i < count && i * stride < bytes; i++) script.exports.push(word(at + 2 + stride * i));
      } else if (type === 8) relocations(at, end);
      p = end;
    }
  }

  const targets = new Set(objects.map(o => o.offset));
  const exports = script.exports.map((offset, i) => {
    if (!offset) return null;
    // A procedure and an object can have identical offsets in separate resources.
    const isData = hasExportFixups && (number || i) ? heapExports.has(8 + i * 2) : targets.has(offset);
    if (isData) return { data: dataOffset(script, offset) };
    scr.check(offset < code.length, 'export outside script');
    return { code: script.codeBase + offset };
  });
  for (const obj of objects) obj.offset = dataOffset(script, obj.offset);
  const pointers = fixes.map(at => {
    const dest = dataOffset(script, at);
    check(dataOffset(script, at + 1) === dest + 1, 'invalid pointer location');
    return [dest, dataOffset(script, word(at))];
  });
  return { script, objects, pointers, exports, data };
}
