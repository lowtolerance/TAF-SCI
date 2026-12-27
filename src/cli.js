#!/usr/bin/env node
import { clientDiagnostics } from '@lowtolerance/taf/term/client';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { openGameSession } from './taf/client.js';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { Disconnected } from '@lowtolerance/taf/session';
import { runApp } from '@lowtolerance/taf/runtime';
import { stdioTransport } from '@lowtolerance/taf/transport/stdio';
import { openGameAudio } from './taf/terminal-audio.js';
import { sciBank } from './taf/audio.js';
import { adventure, agiFixture, fileStorage, createPlayer, libraryBank, BLOCKS, createLibrary, findGames } from './index.js';

const usage = `Usage: taf-sci [folder]

  Cells need 40x15. Try 80x25 or larger.
  ? or F1 in the picker opens help.
  F11 or Ctrl+O switches pointer mode. F12 or Ctrl+X leaves.

  folder          a game, or a folder of games (default: games)
  --saves <dir>   where to keep saved games (default: saves)
  --bytes-per-second <n>  adapt drawing and Sixel scale to a link budget
  --client-report         print session diagnostics on exit
  --demo          play the built-in AGI v2 puzzle
  --sci-demo <id> play the harbor scene (sci01, sci1, sci11)
  --dialect <id>  override SCI detection (sci0, sci01, sci1, sci11)
  --detect        negotiate graphics, pointer, keyboard and geometry
  --kitty         assert Kitty graphics support
  --mouse         enable SGR mouse on a known compatible terminal
  --audio         opt in to local audio
  --music-level <n> and --effects-level <n>   volume percent, 0 to 100
  --syncterm-audio  opt in to SyncTERM effects (requires --detect)
  --syncterm-cache  allow client-side caching of those effects
  --sixel         draw real pixels (needs a terminal with Sixel graphics)
  --scale <n>     Sixel size, 1 to 4 (default: 2)
  --blocks <kind> half, quadrant (default) or sextant: sextant is sharpest, if your font has it
  --ega           classic ANSI: 16 colors and CP437 blocks only`;

let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, options: {
    'bytes-per-second': { type: 'string' }, 'client-report': { type: 'boolean' },
    dialect: { type: 'string' }, 'sci-demo': { type: 'string' },
    demo: { type: 'boolean' }, kitty: { type: 'boolean' }, mouse: { type: 'boolean' },
    'music-level': { type: 'string' }, 'effects-level': { type: 'string' },
    audio: { type: 'boolean' }, 'syncterm-audio': { type: 'boolean' }, 'syncterm-cache': { type: 'boolean' },
    detect: { type: 'boolean' }, saves: { type: 'string', default: 'saves' }, sixel: { type: 'boolean' }, scale: { type: 'string', default: '2' },
    blocks: { type: 'string', default: 'quadrant' }, ega: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
} catch (error) { console.error(`${error.message}\n\n${usage}`); process.exit(2); }
const { values: flags, positionals: [folder = 'games'] } = parsed;
if (!BLOCKS.includes(flags.blocks)) { console.error(`--blocks takes ${BLOCKS.join(', ')}.`); process.exit(2); }
if (flags.help) { console.log(usage); process.exit(); }
const rate = flags['bytes-per-second'];
if (rate !== undefined && (!/^\d+$/.test(rate) || !Number.isSafeInteger(+rate) || +rate < 1)) {
  console.error('--bytes-per-second requires a positive whole number.');
  process.exit(2);
}
if (flags.sixel && flags.kitty || flags['syncterm-audio'] && (!flags.detect || flags.audio) ||
    flags['syncterm-cache'] && !flags['syncterm-audio']) {
  console.error('Incompatible client options. See --help.'); process.exit(2);
}
for (const level of ['music-level','effects-level']) {
  if (flags[level] !== undefined && (!/^\d+$/.test(flags[level]) || Number(flags[level]) > 100)) {
    console.error('--' + level + ' requires a whole percentage from 0 to 100.'); process.exit(2);
  }
}
const demo = flags['sci-demo'];
if (demo !== undefined && (flags.demo || !['sci01', 'sci1', 'sci11'].includes(demo)) ||
    flags.dialect !== undefined && (demo || flags.demo || !['sci0', 'sci01', 'sci1', 'sci11'].includes(flags.dialect))) {
  console.error('Invalid SCI dialect or conflicting demo options. See --help.'); process.exit(2);
}
const example = flags.demo ? agiFixture() : demo ? adventure(demo) : null;
const games = example ? [] : findGames(folder);
if (flags.dialect) for (const game of games) game.dialect = flags.dialect;
if (!example && !games.length) { console.error(`No SCI or AGI v2 game in "${folder}". Check resource.map and volumes (SCI) or LOGDIR and VOL.0 (AGI).`); process.exit(1); }

const terminal = stdioTransport(flags.ega ? { caps: makeCaps('ansi') } : {});
let session, services, audio;
try {
  ({ session, services } = await openGameSession(terminal, {
    ...flags, linkBytesPerSecond: rate === undefined ? undefined : +rate, diagnostics: flags['client-report'],
  }));
  audio = await openGameAudio(() => example ? sciBank([example]) : libraryBank(games), {
    music: Number(flags['music-level'] ?? 100), effects: Number(flags['effects-level'] ?? 100),
    enabled: flags.audio, syncterm: flags['syncterm-audio'], cache: flags['syncterm-cache'], session,
  });
  if (audio) services.audio = audio.service;
  const app = example ? createPlayer({ files: example, storage: fileStorage(join(flags.saves, (demo ?? 'agi') + '-demo')) }) : createLibrary({ games, saves: flags.saves });
  const result = await runApp(session, app, services);
  if (result?.reason === 'error') throw result.error;
} catch (error) {
  if (!(error instanceof Disconnected)) throw error;
} finally {
  let report;
  try {
    if (session && flags['client-report']) report = clientDiagnostics(session);
  } finally {
    try { await audio?.close(); } finally { try { session?.close(); } finally { terminal.close(); } }
  }
  if (report) console.error(JSON.stringify(report));
}
