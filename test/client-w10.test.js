import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { openGameSession } from '../src/taf/client.js';

test('forced classic mode keeps graphics disabled, with no wire queries', async () => {
  const t = new MemoryTransport({ caps: makeCaps('ansi') });
  const { session, services } = await openGameSession(t, { ega: true, detect: true, sixel: true });
  assert.deepEqual(services, { colors: 16, blocks: 'half' });
  assert.deepEqual(t.take(), []);
  session.close();
});

test('confirmed geometry and Sixel share one input reader and respect drain and resize', async () => {
  const t = new MemoryTransport({ capacity: 1 });
  const ready = openGameSession(t, { detect: true });
  await turn();
  const da = '\x1b[?62;4c';
  assert.equal(t.take()[0].toString(), '\x1b[c');
  t.send(da);
  await turn();
  t.take();
  t.send('q\x1b[6;16;8t' + da);
  const { session, services: { graphics } } = await ready;
  assert.equal(t.listenerCount('data'), 1);
  assert.equal((await session.key()).ch, 'q');
  const map = new Uint8Array(320 * 200);
  assert.ok(graphics.present(map));
  assert.equal(graphics.present(map), false);
  assert.equal(graphics.status, 'busy');
  assert.equal(t.take().length, 1);
  t.resize(20, 8);
  assert.equal(graphics.present(map), false);
  assert.equal(graphics.status, 'oversize');
  session.close();
  assert.equal(t.listenerCount('drain'), 0);
});
