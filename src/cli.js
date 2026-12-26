#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { TerminalSession, Disconnected } from '@lowtolerance/taf/session';
import { runApp } from '@lowtolerance/taf/runtime';
import { stdioTransport } from '@lowtolerance/taf/transport/stdio';
import { createLocalAudio } from '@lowtolerance/taf-audio';
import { BLOCKS, createLibrary, findGames, libraryBank, sixelOutput } from './index.js';

const usage = `Usage: taf-sci [folder]

  folder          a game, or a folder of games (default: games)
  --no-sound      play without music
  --saves <dir>   where to keep saved games (default: saves)
  --sixel         draw real pixels (needs a terminal with Sixel graphics)
  --scale <n>     Sixel size, 1 to 4 (default: 2)
  --blocks <kind> half, quadrant (default) or sextant: sextant is sharpest, if your font has it
  --ega           classic ANSI: 16 colors and CP437 blocks only`;

let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, options: {
    saves: { type: 'string', default: 'saves' }, sixel: { type: 'boolean' }, scale: { type: 'string', default: '2' },
    blocks: { type: 'string', default: 'quadrant' }, ega: { type: 'boolean' }, 'no-sound': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
} catch (error) { console.error(`${error.message}\n\n${usage}`); process.exit(2); }
const { values: flags, positionals: [folder = 'games'] } = parsed;
if (!BLOCKS.includes(flags.blocks)) { console.error(`--blocks takes ${BLOCKS.join(', ')}.`); process.exit(2); }
if (flags.help) { console.log(usage); process.exit(); }
const games = findGames(folder);
if (!games.length) { console.error(`No SCI0 game in "${folder}". A game folder holds resource.map and resource.001.`); process.exit(1); }

const bank = flags['no-sound'] ? null : libraryBank(games), audio = bank && createLocalAudio({ bank });
const terminal = stdioTransport();
try {
  const session = new TerminalSession(terminal), services = { blocks: flags.blocks, ...(audio && { audio: audio.service }) };
  if (flags.sixel) services.graphics = sixelOutput(session, terminal, { scale: Math.max(1, Math.min(4, +flags.scale || 2)) });
  if (flags.ega) services.colors = 16;
  await runApp(session, createLibrary({ games, saves: flags.saves }), services);
} catch (error) {
  if (!(error instanceof Disconnected)) throw error;
} finally {
  terminal.close();
  await audio?.close();
}
