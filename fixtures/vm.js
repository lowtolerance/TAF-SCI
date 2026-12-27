// Original scripts for the interpreter and end-to-end tests. A single
// class supplies play/replay. Its instance can double as a GetEvent target.
const words = (...nums) => nums.flatMap(n => [n & 255, (n >> 8) & 255]);
const encode = text => [...new TextEncoder().encode(text)];
const title = [...encode('Starlight'), 0];
const fields = ['species', 'superClass', '-info-', 'name', 'type', 'message', 'x', 'y', 'modifiers', 'claimed'];
const header = ['-objID-', '-size-', '-propDict-', '-methDict-', '-classScript-'];
const properties = dialect => dialect === 'sci11' ? [...header, ...fields] : fields;
const names = dialect => [...properties(dialect), 'play', 'replay'];

export function vmSelector(dialect, name) {
  const id = names(dialect).indexOf(name);
  if (id < 0) throw Error('No fixture selector ' + name);
  return id;
}
export function vmField(dialect, name) { return 2 * vmSelector(dialect, name); }

function vocab(dialect) {
  const all = names(dialect), data = [], index = [all.length - 1];
  for (const word of all) {
    index.push(2 + 2 * all.length + data.length);
    data.push(...words(word.length), ...encode(word));
  }
  return [...words(...index), ...data];
}

function classic(program, wide) {
  const block = (type, data) => [...words(type, data.length + 4), ...data];
  const n = fields.length;
  const strings = block(5, title), stringAt = 4;
  const locals = block(10, words(stringAt, 0, 0, 0));
  const obj = block(1, words(0x1234, 0, 2 + 2 * n, n, 0, 0, 0, stringAt, 0, 0, 0, 0, 0, 0, 0, 0));
  const gameAt = strings.length + locals.length + 12;
  const codeAt = strings.length + locals.length + obj.length + 4;
  const code = block(2, program);
  const cls = block(6, words(0x1234, 0, 2 + 4 * n, n, 0, 0xffff, 0x8000, 0, 0, 0, 0, 0, 0, 0,
    ...fields.map((_, i) => i), 2, n, n + 1, 0, codeAt, codeAt));
  // Export the same procedure separately so tests can invoke it with callb.
  const exports = block(7, wide ? words(2, gameAt, 0, codeAt, 0) : words(2, gameAt, codeAt));
  const fixes = block(8, words(2, ...(wide ? [0] : []), strings.length + 4, gameAt + 6));
  return [...strings, ...locals, ...obj, ...code, ...cls, ...exports, ...fixes, 0, 0];
}

function split(program) {
  const properties11 = properties('sci11'), n = properties11.length;
  const classAt = 12, gameAt = classAt + 2 * n, stringAt = gameAt + 2 * n + 2;
  const props = 12, methods = props + 2 * n, emptyMethods = methods + 10, codeAt = emptyMethods + 2;
  const script = [
    ...words(codeAt + program.length, 0, 0, 2, gameAt, codeAt),
    ...words(...properties11.map((_, i) => i)),
    ...words(2, n, codeAt, n + 1, codeAt, 0),
    ...program,
    ...words(1, 8),
  ];
  const heap = [
    ...words(stringAt + title.length, 4, stringAt, 0, 0, 0),
    ...words(0x1234, n, props, methods, 0, 0, 0xffff, 0x8000, 0, 0, 0, 0, 0, 0, 0),
    ...words(0x1234, n, 0, emptyMethods, 0, 0xffff, 0, 0, stringAt, 0, 0, 0, 0, 0, 0),
    0, 0, ...title, ...words(2, 4, gameAt + 16),
  ];
  return { script, heap };
}

export function vmFixture(dialect, program = [0x48]) {
  const code = [...program];
  if (code.length % 2) code.push(0);
  const { script, heap } = dialect === 'sci11' ? split(code) : { script: classic(code, dialect === 'sci1') };
  const entries = [['vocab', 996, words(0, 0)], ['vocab', 997, vocab(dialect)], ['script', 0, script]];
  if (heap) entries.push(['heap', 0, heap]);
  if (dialect === 'sci01') entries.push(['vocab', 900, [...new Uint8Array(511), ...encode('star'), 0, 0x10, 0, 1]]);
  return entries.map(([type, number, data]) => [type, number, new Uint8Array(data)]);
}
