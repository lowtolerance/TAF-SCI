import { agiFixture, findGames, readGame, createLibrary, libraryBank, isAgiGame } from '../src/index.js';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { captureApp, createTestClock } from '@lowtolerance/taf/testing';
import { createRecording, createPlayer, Engine } from '../src/index.js';
import { playSession, hitTest } from '../src/taf/player.js';
import { timeline } from '../src/taf/recording.js';
import { sciFixture } from '../fixtures/sci.js';

test('real SCI0 script changes colour on every tick without accumulating rounding errors', () => {
  let t = 0;
  const engine = new Engine(sciFixture(), { clock: { now: () => t } });
  for (let i = 0; i <= 600; i++) {
    t = i * 1000 / 60;
    assert.ok(engine.run() > 0);
    assert.equal(engine.ticks(), i);
    assert.equal(engine.frame().vis[320 * 30 + 40], i % 2 ? 14 : 2);
  }
});

test('fixed-step pause and resize ignore hidden input, preserve elapsed ticks and retire timers', async () => {
  for (const profile of ['ansi','modern','web']) {
    const clock = createTestClock(), record = createRecording();
    const cap = await captureApp(createPlayer({ files: sciFixture(), record }), { profile, clock, steps: [
      { advance: 100 }, { key: 'ctrl-p' }, { advance: 2000 }, { text: 'ignore' }, { key: 'ctrl-p' },
      { resize: [39, 15] }, { advance: 1000 }, { text: 'hidden' }, { resize: [80,25] },
      { advance: 100 }, { key: 'right' }, { key: 'ctrl-x' },
    ] });
    assert.equal(record.ticks, 12);
    assert.deepEqual(record.events, [[12, 'key', 0x4d00, 0]]);
    assert.equal(cap.result.reason, 'left');
    assert.equal(clock.pending, 0);
    if (profile === 'ansi') {
      const wire = Buffer.from(cap.wireBase64, 'base64').toString('latin1');
      assert.doesNotMatch(wire, /\x1b(?:_G|P|\[\?10(?:00|02|06)h)/);
      assert.match(wire, /40x15/);
    }
  }
});

test('web touches and terminal clicks use the presented viewport and exclude footer', async () => {
  assert.deepEqual(hitTest({x:10,y:2,w:40,h:20},10,2), { x:4,y:5 });
  assert.equal(hitTest({x:10,y:2,w:40,h:20},9,3), undefined);
  for (const profile of ['web', 'modern']) {
    const record = createRecording();
    const press = profile === 'web' ? 'tap' : 'click';
    await captureApp(createPlayer({files:sciFixture(), record}), {
      profile, mouse:true, cols:80, rows:25, clock:createTestClock(), steps: [
        { [press]: [39,12] }, { [press]: [39,24] }, { drag: [[10,4],[16,6],[20,9]] },
        { resize:[40,15] }, { [press]:[39,13] }, { key:'ctrl-x' },
      ],
    });
    assert.deepEqual(record.events.filter(e=>e[1]==='click'), [[0,'click',158,104],[0,'click',316,192]]);
    assert.ok(record.events.some(e=>e[1]==='move'));
  }
});

test('record and replay preserve simulation, RNG, calendar, keys and clicks across frame rates', async () => {
  const record = createRecording({ seed: 217, epoch: 1000 });
  const capture = async (options, profile, steps) => {
    const log = [], clock = createTestClock();
    const app = ui => playSession(ui, (timer, random) => {
      const engine = new Engine(sciFixture(), { clock: timer, random });
      const run = engine.run.bind(engine);
      engine.run = () => {
        log.push([timer.date().getTime(), random(), ...engine.events.splice(0)]);
        return run();
      };
      return engine;
    }, options);
    const cap = await captureApp(app, { profile, clock, mouse: profile==='web', steps });
    assert.equal(clock.pending,0);
    assert.ok(cap.exited);
    return { log, result:cap.result };
  };
  const a = await capture({record, fps:5},'web',[
    {text:'look'}, {advance:50}, {tap:[5,7]}, {advance:50}, {key:'ctrl-x'},
  ]);
  const b = await capture({replay:JSON.parse(JSON.stringify(record)),fps:30},'ansi',[
    {text:'ignored'}, {advance:100},
  ]);
  assert.equal(b.result.reason,'replayed');
  assert.equal(a.log.length,7);
  assert.equal(a.log[1].length,6);
  assert.equal(a.log[4].length,4);
  assert.deepEqual(b.log, a.log);
  assert.throws(()=>timeline(null,{...record,events:[[1,'click',400,0]]}),/event/);
  assert.throws(()=>timeline(null,{...record,truncated:true}),/recording/);
});

test('a game exception or early hangup releases the only simulation timer', async () => {
  for (const fail of [true,false]) {
    const clock = createTestClock();
    const app = ui => playSession(ui, timer => {
      const engine = new Engine(sciFixture(), { clock:timer });
      const run = engine.run.bind(engine);
      engine.run = () => {
        if (fail && timer.now()>0) throw Error('fixture stopped');
        return run();
      };
      return engine;
    });
    const cap = await captureApp(app, { clock, profile:'modern', steps:[{advance:50}] });
    assert.equal(cap.exited,fail);
    if (fail) assert.equal(cap.result.error.message,'fixture stopped');
    assert.equal(clock.pending,0);
  }
});

test('one library reads case-insensitive AGI and SCI0 directories, keeps audio IDs and launches both', async t => {
  const root = mkdtempSync(join(tmpdir(), 'taf-sci-'));
  t.after(() => rmSync(root, {recursive:true,force:true}));
  for (const [name, files] of [['A', sciFixture()], ['B', agiFixture()]]) {
    mkdirSync(join(root,name));
    for (const [file,data] of files) writeFileSync(join(root,name,file.toUpperCase()),data);
  }
  const games = findGames(root);
  assert.deepEqual(games.map(g=>g.name),['A','B']);
  assert.ok(isAgiGame(readGame(games[1].dir)));
  assert.deepEqual(libraryBank(games).ids, ['g1.0']);
  const library = createLibrary({games, saves: join(root,'saves')});
  for (const profile of ['web','modern','ansi']) {
    const clock = createTestClock();
    const cap = await captureApp(library, { profile,clock,steps:[
      {key:'enter'},{advance:100},{key:'ctrl-x'},{key:'down'},{key:'enter'},
      {advance:250},{text:'look'},{key:'enter'},{advance:250},
    ]});
    assert.match(cap.text,/brass key/i);
    assert.equal(clock.pending,0);
  }
});

test('a plain TAF reader receives parser messages without bitmap bytes', async () => {
  const cap = await captureApp(createPlayer({files:agiFixture()}), {
    profile:'modern', plain:true, clock:createTestClock(),
    steps:[{advance:200},{text:'look'},{key:'enter'},{advance:100},{advance:100},{advance:100},{advance:100}],
  });
  assert.match(cap.text,/brass key/i);
  assert.doesNotMatch(cap.text,/\x1b/);
});

test('AGI replay applies a saved sequence of resolved actions with separate in-memory storage', async () => {
  const files = agiFixture(), record = createRecording();
  const steps = [{advance:100},{advance:100}];
  for (const command of ['take key', '', 'save', '', '', 'open door']) {
    if (command) steps.push({text:command});
    steps.push({key:'enter'}, {advance:100}, {advance:100});
  }
  const live = await captureApp(createPlayer({files,record}), {
    profile:'modern', clock:createTestClock(), steps,
  });
  assert.match(live.text, /escaped/i);
  const replay = await captureApp(createPlayer({files,replay:record}), {
    profile:'ansi', clock:createTestClock(), steps:Array.from({length:14},()=>({advance:100})),
  });
  assert.equal(replay.result.reason,'replayed');
  assert.match(replay.text,/escaped/i);
});
