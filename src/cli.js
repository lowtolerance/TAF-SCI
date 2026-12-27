#!/usr/bin/env node
import { clientDiagnostics } from '@lowtolerance/taf/term/client';
import { parseArgs } from 'node:util';
import { openGameSession } from './taf/client.js';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { Disconnected } from '@lowtolerance/taf/session';
import { runApp } from '@lowtolerance/taf/runtime';
import { stdioTransport } from '@lowtolerance/taf/transport/stdio';
import { BLOCKS, createLibrary, findGames } from './index.js';

const usage = `Usage: taf-sci [folder]

  Cells need 40x15. Try 80x25 or larger.
  ? or F1 in the picker opens help.
  F11 or Ctrl+O switches pointer mode. F12 or Ctrl+X leaves.

  folder          a game, or a folder of games (default: games)
  --saves <dir>   where to keep saved games (default: saves)
  --bytes-per-second <n>  adapt drawing and Sixel scale to a link budget
  --client-report         print session diagnostics on exit
  --detect        negotiate Sixel and measured cell geometry before drawing
  --sixel         draw real pixels (needs a terminal with Sixel graphics)
  --scale <n>     Sixel size, 1 to 4 (default: 2)
  --blocks <kind> half, quadrant (default) or sextant: sextant is sharpest, if your font has it
  --ega           classic ANSI: 16 colors and CP437 blocks only`;

let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, options: {
    'bytes-per-second': { type: 'string' }, 'client-report': { type: 'boolean' },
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
const games = findGames(folder);
if (!games.length) { console.error(`No SCI0 game in "${folder}". A game folder holds resource.map and resource.001.`); process.exit(1); }

const terminal = stdioTransport(flags.ega ? { caps: makeCaps('ansi') } : {});
let session, services;
try {
  ({ session, services } = await openGameSession(terminal, {
    ...flags, linkBytesPerSecond: rate === undefined ? undefined : +rate, diagnostics: flags['client-report'],
  }));
  await runApp(session, createLibrary({ games, saves: flags.saves }), services);
} catch (error) {
  if (!(error instanceof Disconnected)) throw error;
} finally {
  let report;
  try {
    if (session && flags['client-report']) report = clientDiagnostics(session);
  } finally {
    try { session?.close(); } finally { terminal.close(); }
  }
  if (report) console.error(JSON.stringify(report));
}
