// A tiny, original two-room game assembled into PC AGI v2 files. No host shortcuts:
// the player sees the same LOGDIR, VOL.0, WORDS.TOK etc. as a game on disk.
const le = n => [n & 255, n >> 8];
const ascii = s => Array.from(s, c => c.charCodeAt(0));
const when = (test, ...actions) => [255, ...test, 255, ...le(actions.length), ...actions];
const said = (...groups) => [14, groups.length, ...groups.flatMap(le)];

function logic(code, messages) {
  const body = [], offsets = [];
  for (const text of messages) {
    offsets.push(...le(2 + messages.length * 2 + body.length));
    body.push(...ascii(text), 0);
  }
  return [...le(code.length), ...code, messages.length, ...le(2 + offsets.length + body.length), ...offsets,
    ...body.map((byte, n) => byte ^ 'Avis Durgan'.charCodeAt(n % 11))];
}

function vocabulary() {
  const out = Array(52).fill(0);
  for (const [word, group] of [['door', 4], ['key', 3], ['look', 6], ['open', 5], ['restore', 8], ['save', 7], ['take', 2], ['the', 0]]) {
    const offset = (word.charCodeAt(0) - 97) * 2;
    if (!out[offset + 1]) { out[offset] = out.length >> 8; out[offset + 1] = out.length & 255; }
    out.push(0, ...ascii(word).map(c => c ^ 127));
    out[out.length - 1] |= 128;
    out.push(0, group);
  }
  return new Uint8Array(out);
}

export function agiFixture() {
  const vol = [], files = new Map();
  function add(kind, resources) {
    const dir = [];
    for (const data of resources) {
      dir.push(vol.length >> 16, vol.length >> 8, vol.length);
      vol.push(0x12, 0x34, 0, ...le(data.length), ...data);
    }
    files.set(kind + 'dir', new Uint8Array(dir));
  }
  add('log', [
    logic([
      ...when([1, 0, 0], 18, 1), // new.room(1)
      ...when(said(7), 125), ...when(said(8), 126),
      23, 0, 0, // call.v(currentRoom), return
    ], []),
    logic([
      ...when([7, 5], 24, 0, 25, 0, 26, 30, 0, 33, 0, 41, 0, 0, 37, 0, 72, 133, 35, 0,
        103, 0, 1, 1, 120, 132),
      ...when(said(6), 101, 2),
      ...when(said(2, 3), 92, 0, 98, 0, 99, 0, 40, 101, 3),
      ...when([9, 0, ...said(5, 4)], 18, 2),
      ...when(said(5, 4), 101, 4),
      ...when([7, 2, 253, 7, 4], 101, 5),
      0,
    ], ['LOCK ROOM   LOOK   TAKE KEY   OPEN DOOR', 'A brass key lies beside a door.', 'You take the key.',
      'It is locked.', 'Try LOOK, TAKE KEY or OPEN DOOR.']),
    logic([...when([7, 5], 25, 0, 26, 103, 0, 1, 1, 101, 2), ...when(said(6), 101, 2), 0],
      ['OUTSIDE', 'Fresh air! You escaped.']),
  ]);
  const sky = c => [240, 2, 246, 0, 104, 159, 104, 248, 0, 105, 240, c, 248, 0, 0];
  const box = (c, x, y, w, h) => [240, c, 246, x, y, x + w, y, x + w, y + h, x, y + h, x, y, 248, x + 1, y + 1];
  add('pic', [[], [...sky(9), ...box(4, 100, 38, 24, 70), ...box(14, 103, 70, 3, 3),
    240, 14, 246, 90, 112, 97, 112, 97, 114, 255], [...sky(11), ...box(14, 80, 16, 14, 17), 255]]);
  // One four-pixel-wide cel with eight rows, RLE encoded.
  add('view', [[1, 1, 1, 0, 0, 7, 0, 1, 3, 0, 4, 8, 0]
    .concat([1, 226, 0, 1, 226, 0, 196, 0, 196, 0, 196, 0, 20, 0, 17, 2, 17, 0, 17, 2, 17, 0])]);
  add('snd', [[8, 0, 15, 0, 17, 0, 19, 0, 6, 0, 12, 0x81, 0x94, 255, 255, 255, 255, 255, 255, 255, 255]]);
  files.set('vol.0', new Uint8Array(vol));
  files.set('words.tok', vocabulary());
  files.set('object', new Uint8Array([3, 0, 4, 3, 0, 1, ...ascii('Brass key'), 0]));
  return files;
}
