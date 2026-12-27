import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Screen } from '@lowtolerance/taf/term/screen';
import { TerminalSession } from '@lowtolerance/taf/session';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { runApp } from '@lowtolerance/taf/runtime';
import { createLibrary, sixelOutput } from '../src/index.js';
import { playSession } from '../src/taf/player.js';

const ctrl = name => ({ name, ctrl: true });
const leave = ctrl('x');
const blank = () => new Uint8Array(320 * 200);
const lines = screen => Array.from({ length: screen.rows }, (_, i) =>
  screen.ch.slice(i * screen.cols, (i + 1) * screen.cols).join(''));

function display(cols, rows, steps, services = {}) {
  const screen = new Screen(cols, rows), frames = [];
  let time = 0;
  return {
    screen, frames, services, get cols() { return screen.cols; }, get rows() { return screen.rows; },
    time: () => time,
    flush() { frames.push(lines(screen)); },
    async key() {
      assert.ok(steps.length, 'unexpected read');
      const step = steps.shift();
      if (Array.isArray(step)) {
        time += 100;
        screen.resize(...step);
        return { name: 'resize' };
      }
      return typeof step === 'string' ? { name: step } : step;
    },
  };
}

// Use synthetic flat pixels and record only the inputs received by the engine.
async function play(ui) {
  const keys = [], clicks = [], times = [], mouse = {};
  const frame = { bare: blank(), vis: blank(), shift: { x: 0, y: 0 }, glyphs: [], caret: null };
  const result = await playSession(ui, timer => ({
    mouse, surface: { version: 0 }, title: 'fixture',
    run() { times.push(timer.now()); return 10; },
    key(code) { keys.push(code); }, click(...args) { clicks.push(args); }, frame() { return frame; },
  }), { clock: { now: ui.time, date: () => new Date(0) } });
  assert.equal(result.reason, 'left');
  return { keys, clicks, times, mouse };
}

test('39x15 and 40x14 pause the clock, keep both exits and discard hidden input', async () => {
  for (const [cols, rows] of [[39,15],[40,14]]) {
    for (const key of ['f12',leave]) {
      const ui = display(cols, rows, ['enter', 'f11', key]);
      const { keys, times } = await play(ui);
      assert.deepEqual(times, []);
      assert.deepEqual(keys, []);
      const text = ui.frames[0].join('\n');
      assert.match(text, /Minimum 40x15/);
      assert.match(text, /80x25 recommended/);
      assert.match(text, /F12 or Ctrl\+X leave/);
    }
  }
  const ui = display(40,15,[[39,15], 'enter', [40,14], 'f11', [40,15], 'enter', leave]);
  const { keys, times } = await play(ui);
  assert.deepEqual(times, [0]); // resize and input alone no longer advance simulation time
  assert.deepEqual(keys, [13]);
});

test('keyboard mode, pointer mode and parser input survive compact and full viewports', async () => {
  for (const [cols,rows] of [[40,15],[80,25],[120,40]]) {
    const ui = display(cols,rows,[{ name:'char',ch:'?' },'f1','escape','f11','right','enter',
      { name:'char',ch:'/' }, ctrl('o'),'enter','f12'], { colors:16 });
    const { keys, clicks, mouse } = await play(ui);
    assert.deepEqual(keys,[63,0x3b00,27,13]);
    assert.equal(mouse.present,false);
    assert.equal(clicks[0][0] > 160,true);
    assert.deepEqual(clicks.map(c=>c[2]),[false,true]);
    const hints = ui.frames.map(frame => frame.at(-1));
    assert.ok(hints[0].startsWith('TYPE'));
    assert.ok(hints.some(line => line.startsWith('POINTER')));
    assert.ok(hints.at(-1).startsWith('TYPE'));
    for (const hint of hints) assert.match(hint,/F11\/Ctrl\+O.*F12\/Ctrl\+X leave +$/);
  }
});

test('the compact library has help, leaves parser keys alone and retains selection across resize',async () => {
  const ui = display(40,15,['down',{name:'char',ch:'?'},'escape',[39,15],'enter',[40,15],'escape']);
  const games = [{name:'One'},{name:'Two'}];
  await createLibrary({games})(ui);
  assert.ok(ui.frames[0].some(line=>line.includes('Enter play   ? Help   Q quit')));
  const guide = ui.frames[2].join('\n');
  assert.match(guide,/F11 or Ctrl\+O switches pointer mode\./);
  assert.match(guide,/F12 or Ctrl\+X leaves the game\./);
  assert.match(guide,/Enter or Esc returns to the library\./);
  assert.match(ui.frames[4].join('\n'),/Minimum 40x15/);
  assert.equal(ui.screen.get(4,4).bg,7);
});

test('ANSI keyboard-only help and Q return over the pinned byte transport', {timeout:3000},async () => {
  const wire = new MemoryTransport({cols:40,rows:15,caps:makeCaps('ansi'),capacity:64});
  const session = new TerminalSession(wire);
  try {
    const task = runApp(session,createLibrary({games:[]}));
    wire.send(Buffer.from('?\rq'));
    await task;
    assert.match(Buffer.concat(wire.take()).toString('latin1'),/KEYBOARD/);
  } finally { session.close(); }
});

test('Sixel pressure is transient and an oversized frame falls back once per visit',async () => {
  const transport = new EventEmitter(), sent = [];
  transport.write = () => false;
  const output = sixelOutput({control:bytes=>sent.push(bytes)},transport,{scale:1});
  transport.write(Buffer.from('busy'));
  assert.equal(output.present(blank()),false);
  assert.equal(output.status,'busy');
  transport.emit('drain');
  assert.equal(output.present(blank()),true);
  assert.equal(output.status,'ready');
  let seed=100;
  const noisy = Uint8Array.from({length:64000},()=>((seed=seed*16807%2147483647)&15));
  assert.equal(output.present(noisy),false);
  assert.equal(output.status,'oversize');
  assert.equal(sent.length,1);

  let calls=0;
  const graphics={status:'oversize',present(){calls++; return false;}};
  const ui = display(40,15,['f11',leave],{graphics});
  await play(ui);
  assert.equal(calls,1);
  assert.match(ui.frames.at(-1).at(-1),/^POINTER/);
});
