// In-memory concurrency smoke. No listeners, game folders or personal saves.
import assert from 'node:assert/strict';
import { setImmediate as turn, setTimeout as wait } from 'node:timers/promises';
import { runApp } from '@lowtolerance/taf/runtime';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { openGameSession } from '../src/taf/client.js';
import { sciFixture } from '../fixtures/sci.js';
import { createPlayer, adventure, agiFixture, createRecording } from '../src/index.js';

const count = Number(process.argv[2] ?? 200);
assert.ok(Number.isInteger(count) && count >= 1 && count <= 500);
const games = [agiFixture()], callers = [];
if (process.argv.includes('--mixed')) games.push(sciFixture(), adventure('sci01'), adventure('sci1'), adventure('sci11'));
const start = performance.now();
try {
  for (let i = 0; i < count; i++) {
    const mode = ['ansi','modern','kitty','sixel'][i % 4];
    const caps = makeCaps(mode === 'ansi' ? 'ansi' : 'modern', {
      kittyGraphics: mode === 'kitty', sixel: mode === 'sixel', cellWidth: 8, cellHeight: 16,
    });
    const wire = new MemoryTransport({ caps, capacity: i % 5 ? 32 : 1 });
    const { session, services } = await openGameSession(wire);
    const record = createRecording({seed:i});
    const files = games[i % games.length];
    const task = runApp(session, createPlayer({files, record}), services);
    task.catch(()=>{});
    callers.push({wire, session, record, task, i});
    // Drain earlier clients during the staggered launch too. A capacity-one
    // transport can block again immediately while flushing deferred graphics.
    await turn();
    if (i % 4 === 0) for (let j = 0; j < i; j++) callers[j].wire.take();
    assert.ok(wire.take().length, 'initial frame');
  }
  const ready = performance.now();

  const until = ready + 15000;
  for (const { wire, i } of callers) wire.send(String(i) + '\r');
  do {
    await wait(10);
    for (const {wire,session,task} of callers) {
      if (session.closed) throw Error('Unexpected disconnect', {cause: await task});
      wire.take();
    }
    if (performance.now() > until) throw Error('Input timeout');
  } while (callers.some(({record,i}) => record.events.length < String(i).length + 1 || record.ticks < 12));
  for (const { wire, i, record } of callers) {
    assert.equal(String.fromCharCode(...record.events.map(e=>e[2])), String(i) + '\r');
    wire.send('\x18');
  }
  const results = await Promise.all(callers.map(c=>c.task));
  assert.ok(results.every(r=>r.reason==='left'));
  console.log({ callers: count, games: games.length, launchMs: Math.round(ready-start), totalMs: Math.round(performance.now()-start),
    rssMiB: Math.round(process.memoryUsage().rss/1048576) });
} finally {
  for (const {session,wire} of callers) {
    session.close();
    assert.equal(wire.listenerCount('data'),0);
    assert.equal(wire.listenerCount('drain'),0);
  }
}
