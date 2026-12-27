// A small playable program authored here as PC script, heap and art records.
// Its event loop and game state live in the VM, including the status line.
import { vmFixture, vmField } from './vm.js';
import { buildResources } from './resources.js';
import { vgaFixture } from './vga.js';

const word = n => [n & 255, n >> 8 & 255];
const bytes = text => [...new TextEncoder().encode(text), 0];
const label = '  STARLIGHT    LEFT OR RIGHT TO SAIL    CLICK TO MOVE';
function font() {
  const shapes = {
    A:'699f999', C:'7888887', E:'f88e88f', F:'f88e888', G:'788b997', H:'999f999', I:'e44444e',
    K:'99aca99', L:'888888f', M:'9ff9999', O:'6999996', R:'e99ea99', S:'788611e', T:'e444444', V:'9999966',
  };
  const glyphs = [], table = [];
  for (let i = 0; i < 128; i++) {
    table.push(...word(262 + glyphs.length));
    glyphs.push(6, 7, ...Array.from(shapes[String.fromCharCode(i)] ?? '0000000', n => parseInt(n, 16) << 4));
  }
  return [0, 0, 128, 0, 8, 0, ...table, ...glyphs];
}

function splash() {
  // Short filtered noise burst. No external samples.
  let seed = 247, previous = 0;
  const data = Array.from({ length: 3000 }, (_, i) => {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0;
    previous = .76 * previous + .24 * (seed >> 24);
    return 128 + Math.trunc(previous * (1 - i / 3000) * Math.min(1, i / 180));
  });
  return new Uint8Array([141, 11, 83, 79, 76, 0, ...word(11025), 0, ...word(data.length), 0, 0, ...data]);
}

const push = v => typeof v === 'number' ? [0x38, ...word(v)] : v;
const call = (n, ...args) => [...[args.length, ...args].flatMap(push), 0x43, n, args.length * 2];

function program(dialect) {
  const field = name => vmField(dialect, name), boat = field('claimed'), pos = [0x67, boat];
  const code = [], labels = {}, jumps = [];
  const emit = (...data) => code.push(...data.flat());
  const mark = label => { labels[label] = code.length; };
  const jump = (op, label) => { jumps.push([code.length + 1, label]); emit(op, 0, 0); };
  if (dialect === 'sci01') emit(call(0x23, 1, 15, 0));
  else {
    // Allocate a message buffer and pass the returned pointer to DrawStatus.
    emit(call(0x72, 1, 96), 0xa1, 1);
    const buffer = [0x89, 1]; // lsg 1
    emit(dialect === 'sci11' ? call(0x7c, 0, 1, 1, 1, 0, 1, buffer) : call(0x7c, 1, 1, 1, buffer));
    emit(call(0x23, buffer, 15, 0), call(0x72, 3, buffer));
  }
  emit(0x34, word(133), 0x65, boat);
  mark('paint');
  emit(call(8, 1, -1), call(0x11, 1, 0, 0, pos, 103, 10));
  mark('poll');
  emit(call(0x41, 1), call(0x1c, 5, [0x7c]));
  jump(0x30, 'poll');
  emit(0x67, field('type'), 0x35, 1, 0x1a);
  jump(0x30, 'key');
  emit(0x67, field('x'), 0x35, 21, 0x04);
  jump(0x32, 'limit');
  mark('key');
  emit(0x67, field('message'), 0x34, word(0x4b00), 0x1a);
  jump(0x30, 'east');
  emit(pos, 0x35, 12, 0x04);
  jump(0x32, 'limit');
  mark('east');
  emit(pos, 0x35, 12, 0x02);
  mark('limit');
  emit(0x65, boat, pos, 0x35, 2, 0x22);
  jump(0x30, 'right');
  emit(0x35, 2, 0x65, boat);
  mark('right');
  emit(pos, 0x34, word(274), 0x1e);
  jump(0x30, 'sound');
  emit(0x34, word(274), 0x65, boat);
  mark('sound');
  if (dialect === 'sci11') emit(call(0x75, 2, 1, 1, 1, 0, 1));
  jump(0x32, 'paint');
  for (const [at, label] of jumps) code.splice(at, 2, ...word(labels[label] - at - 2));
  return code;
}

export function adventure(dialect = 'sci11') {
  if (!['sci01', 'sci1', 'sci11'].includes(dialect)) throw RangeError('Expected sci01, sci1 or sci11');
  const records = [...vmFixture(dialect, program(dialect)), ...vgaFixture(dialect), ['font', 0, font()]];
  if (dialect === 'sci01') records.push(['text', 1, bytes(label)]);
  if (dialect === 'sci1') records.push(['message', 1, [...word(2000), 0, 0, 1, 0, 1, 1, 10, 0, ...bytes(label)]]);
  if (dialect === 'sci11') {
    records.push(['message', 1, [...word(4000), 0, 0, ...word(label.length + 1), 0, 0, 1, 0,
      1, 1, 0, 1, 1, 21, 0, 0, 0, 0, 0, ...bytes(label)]]);
    records.push(['map', 1, [0, 0, 0, 0, 1, 1, 0, 1, 0, 0, 0, ...Array(11).fill(255)]]);
  }
  const files = buildResources(dialect, records);
  if (dialect === 'sci11') files.set('resource.aud', splash());
  return files;
}
