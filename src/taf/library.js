// Finding games on disk, saving progress, and the menu that ties them together.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createPlayer } from './player.js';
import { sciBank, songId } from './audio.js';

const WANTED = /^(resource\.(map|\d{3})|(view|pic|script|text|sound|vocab|font|cursor|patch)\.\d{3})$/i;

/** Read one game folder into memory. */
export function readGame(dir) {
  const files = new Map();
  for (const name of readdirSync(dir)) if (WANTED.test(name)) files.set(name.toLowerCase(), new Uint8Array(readFileSync(join(dir, name))));
  return files;
}
const clean = ({ name, glyphs }) => ({ ...(typeof name === 'string' && { name }), ...(glyphs && { glyphs }) });
const isGame = dir => { try { return readdirSync(dir).some(n => /^resource\.map$/i.test(n)); } catch { return false; } };

/**
 * Optional taf-sci.json beside a game: {"name": "Title", "glyphs": {"#": "A"}}. glyphs names the
 * letters that a game's own fonts draw in place of ordinary characters.
 */
export function readSettings(dir) {
  try { const { name, glyphs } = JSON.parse(readFileSync(join(dir, 'taf-sci.json'), 'utf8')); return { name, glyphs }; } catch { return {}; }
}

/** The folder itself if it holds a game, otherwise its immediate subfolders that do. */
export function findGames(root) {
  root = resolve(root);
  if (isGame(root)) return [{ name: basename(root), ...clean(readSettings(root)), dir: root }];
  if (!existsSync(root)) return [];
  return readdirSync(root).map(name => ({ name, dir: join(root, name) }))
    .filter(g => { try { return statSync(g.dir).isDirectory() && isGame(g.dir); } catch { return false; } })
    .map(g => ({ ...g, ...clean(readSettings(g.dir)) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Saved games as files in one folder. Give each player their own. */
export function fileStorage(dir) {
  const safe = name => { if (!/^[\w-][\w.-]*$/.test(name)) throw new Error('Bad file name'); return join(dir, name); };
  return {
    list: () => existsSync(dir) ? readdirSync(dir) : [],
    read: name => { try { return readFileSync(safe(name), 'latin1'); } catch { return null; } },
    write(name, data) {
      const path = safe(name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path + '.tmp', data, 'latin1'); // never leave half a save behind
      renameSync(path + '.tmp', path);
    },
  };
}

/** Every song of every game that createLibrary was given, for the host's audio engine. */
export function libraryBank(games) {
  return sciBank(games.map(g => { try { return readGame(g.dir); } catch { return new Map(); } }));
}

/** A TAF app: choose a game, play it, come back. With a single game it starts straight away. */
export function createLibrary({ games, saves = 'saves' }) {
  return async function library(ui) {
    let index = 0, message = '';
    const play = async game => {
      try {
        const result = await ui.push(createPlayer({
          files: readGame(game.dir), glyphs: game.glyphs, song: number => songId(number, games.indexOf(game)), storage: fileStorage(join(resolve(saves), basename(game.dir).replace(/[^\w-]/g, '_'))),
        }), ui.services);
        return result.reason === 'error' ? `${game.name} stopped: ${result.error.message}` : '';
      } catch (error) {
        if (ui.signal.aborted) throw error;
        return `${game.name}: ${error.message}`;
      }
    };
    if (games.length === 1) { message = await play(games[0]); if (!message) return; }
    for (;;) {
      const { screen: s } = ui, bg = 1, room = Math.max(1, s.rows - 8);
      const w = Math.min(64, s.cols - 2), x = s.cols - w >> 1, top = Math.max(0, Math.min(index - room + 1, games.length - room));
      s.clear({ bg: 0 });
      s.hideCursor();
      s.box(x, 1, w, Math.min(room, Math.max(1, games.length)) + 4, { fg: 15, bg }, { kind: 'double', title: 'SCI PLAYER', titleStyle: { fg: 14, bg } });
      if (!games.length) s.put(x + 3, 3, 'No SCI0 games found.'.slice(0, w - 5), { fg: 7, bg });
      games.slice(top, top + room).forEach((g, i) => {
        const on = top + i === index;
        s.put(x + 2, 3 + i, ` ${g.name}`.padEnd(w - 4).slice(0, w - 4), { fg: on ? 0 : 15, bg: on ? 7 : bg });
      });
      s.center(s.rows - 2, (message || 'Enter play    F11 pointer    F12 leave a game    Q quit').slice(0, s.cols - 2), { fg: message ? 12 : 8, bg: 0 });
      ui.flush();
      const key = await ui.key();
      if (key.name === 'escape' || key.ch?.toLowerCase() === 'q') return;
      if (key.name === 'up') index = Math.max(0, index - 1);
      if (key.name === 'down') index = Math.min(games.length - 1, index + 1);
      if (key.name === 'enter' && games[index]) message = await play(games[index]);
    }
  };
}
