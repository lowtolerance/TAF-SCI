import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { on } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { agiFixture } from '../src/agi/fixture.js';

function setup(t, folders) {
  const root = mkdtempSync(join(tmpdir(), 'sci-links-'));
  for (const name of folders) {
    const dir = join(root, name);
    mkdirSync(dir);
    for (const [file, data] of agiFixture()) writeFileSync(join(dir, file), data);
  }
  const child = fork(new URL('../src/door.js', import.meta.url), [], {
    env: { ...process.env, SCI_GAMES:root }, serialization:'advanced', execArgv:[],
  });
  const messages = on(child, 'message');
  t.after(async () => {
    await messages.return();
    child.kill();
    rmSync(root, {recursive:true, force:true});
  });
  return {
    send: msg => child.send(msg),
    next: async () => (await messages.next()).value[0],
    open: (id, destination) => child.send({ t:'open', id, destination, cols:80, rows:25,
      saves:join(root,'save-' + id), display:{ encoding:'cp437', color:16, maxFPS:5 } }),
  };
}
const text = frame => String.fromCodePoint(...frame.ch);

test('classic callers get independent IPC selections, resize and ordinary keyboard controls', { timeout:10000 }, async t => {
  const { open, send, next } = setup(t, ['First', 'Second Game']);
  assert.equal((await next()).destinations, true);
  open(1, '/sci/library/second-game');
  const selected = await next();
  assert.equal(selected.id, 1);
  assert.equal(selected.bg[text(selected).indexOf('Second Game')], 7);
  open(2, '/sci/library');
  const other = await next();
  assert.equal(other.bg[text(other).indexOf('First')], 7);
  send({ t:'resize', id:1, cols:100, rows:30 });
  send({ t:'shown', id:1 });
  const resized = await next();
  assert.equal(resized.cols, 100);
  assert.equal(resized.bg[text(resized).indexOf('Second Game')], 7);
  send({ t:'key', id:2, key:{name:'escape'} });
  assert.equal((await next()).reason, 'left');
  send({ t:'close', id:1 });
  assert.equal((await next()).reason, 'closed');
});

test('explicit routes never auto-start a single game or follow a filename', { timeout:10000 }, async t => {
  const { next, open } = setup(t, ['Only']);
  await next();
  open(1, '/sci/library');
  assert.match(text(await next()), /SCI \/ AGI PLAYER/);
  open(2, '/sci/library/../only');
  assert.match(text(await next()), /Destination unavailable/);
});
