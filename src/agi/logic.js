import { word } from './resources.js';

// Conditions have a separate opcode space. Parsing consumes every operand,
// but short-circuited branches can't claim the current parser sentence.
const testArgs = [null, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 5, 1, 0, -1, 2, 5, 5, 5];
function evaluate(vm, op, [a, b, c, d, e]) {
  const { v, f } = vm;
  switch (op) {
    case 1: return v[a] === b;
    case 2: return v[a] === v[b];
    case 3: return v[a] < b;
    case 4: return v[a] < v[b];
    case 5: return v[a] > b;
    case 6: return v[a] > v[b];
    case 7: return f[a];
    case 8: return f[v[a]];
    case 9: return vm.rooms[a] === 255;
    case 10: return vm.rooms[a] === v[b];
    case 12: return vm.controllers.has(a);
    case 13: return vm.anyKey;
    case 15: {
      const normalized = n => (vm.strings[n] ?? '').toLowerCase().replace(/[\s.,!'-]/g, '');
      return normalized(a) === normalized(b);
    }
    case 11: case 16: case 17: case 18: {
      const o = vm.objects[a], w = op === 11 ? 1 : vm.cel(o).w;
      const x = o.x + (op === 17 ? w >> 1 : op === 18 ? w - 1 : 0);
      return x >= b && (op === 16 ? x + w - 1 : x) <= d && o.y >= c && o.y <= e;
    }
  }
}

function condition(vm, frame) {
  const code = frame.code;
  let accepted = true, either = false, matched = false, invert = false;
  for (;;) {
    if (--vm.tests < 0) throw new Error('AGI condition budget exceeded');
    const op = code[frame.pc++];
    if (op === 255) {
      if (either || invert) throw new Error('Malformed AGI condition');
      return accepted;
    }
    if (op === 252) {
      if (either) accepted &&= matched;
      either = !either; matched = false; continue;
    }
    if (op === 253) { invert = !invert; continue; }
    const n = testArgs[op], active = accepted && !(either && matched);
    if (n == null) throw new Error('Unknown AGI test ' + op);
    let yes;
    if (op === 14) {
      const count = code[frame.pc++], input = vm.sentence?.groups ?? [];
      let rest = false;
      yes = active && vm.f[2] && !vm.f[4] && !vm.v[9];
      for (let i = 0; i < count; i++) {
        const group = word(code, frame.pc); frame.pc += 2;
        if (group === 9999) rest = true;
        else if (!rest && (i >= input.length || (group !== 1 && group !== input[i]))) yes = false;
      }
      yes &&= rest || count === input.length;
      if (yes) vm.f[4] = 1;
    } else {
      if (active) yes = evaluate(vm, op, code.subarray(frame.pc, frame.pc + n));
      frame.pc += n;
    }
    if (active) {
      if (either) matched = !!yes !== invert;
      else accepted = !!yes !== invert;
    }
    invert = false;
  }
}

// Per-opcode operand counts from the PC v2 bytecode format, grouped by tens.
const arity = [
  '0112222222', '2211111111', '1111110110', '1111011333', '3222211222',
  '2222221211', '1111111113', '1112122112', '2553112211', '4011122212',
  '0113330012', '1300252120', '0377000001', '3001100000', '0011100330',
  '3441521201', '1010022220',
].join('');

export function execute(vm) {
  vm.tests = 20000;
  for (let steps = 0; vm.stack.length && !vm.dialog && !vm.done; steps++) {
    if (steps >= 10000) throw new Error('AGI logic exceeded cycle budget');
    const frame = vm.stack.at(-1), { code } = frame;
    const op = code[frame.pc++];
    if (op === 0) { vm.stack.pop(); continue; }
    if (op === 254 || op === 255) {
      const skip = op === 254 || !condition(vm, frame);
      const offset = word(code, frame.pc); frame.pc += 2;
      if (skip) frame.pc += offset << 16 >> 16;
      continue;
    }
    const count = Number(arity[op]);
    if (!Number.isInteger(count) || frame.pc + count > code.length)
      throw new Error('Unknown or truncated AGI action ' + op + ' in logic ' + frame.id);
    const args = code.subarray(frame.pc, frame.pc + count);
    frame.pc += count;
    vm.action(frame, op, args);
  }
}
