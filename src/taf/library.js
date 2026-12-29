// Finding games on disk, saving progress, and the menu that ties them together.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fits, help, resizeNotice } from './guide.js';
import { GAME_FILE } from '../sci/resources.js';
import { createPlayer } from './player.js';
import { AGI_FILE, isAgiGame } from '../agi/engine.js';
import { sciBank, songId } from './audio.js';

/** Read one game folder into memory. */
export function readGame(dir) {
  const files = new Map();
  for (const name of readdirSync(dir)) {
    if (GAME_FILE.test(name) || AGI_FILE.test(name))
      files.set(name.toLowerCase(), new Uint8Array(readFileSync(join(dir, name))));
  }
  return files;
}
const clean = ({ name, glyphs, dialect, era, vga }) => ({
  ...(typeof name === 'string' && { name }), ...(glyphs && { glyphs }),
  ...(typeof dialect === 'string' && { dialect }), ...(typeof era === 'string' && { era }),
  ...(typeof vga === 'boolean' && { vga }),
});
function isGame(dir) {
  try {
    const names = readdirSync(dir);
    return names.some(n => /^resource\.map$/i.test(n)) || isAgiGame(names);
  } catch { return false; }
}

/**
 * Optional taf-sci.json beside a game: {"name": "Title", "glyphs": {"#": "A"}}. glyphs names the
 * letters that a game's own fonts draw in place of ordinary characters.
 */
export function readSettings(dir) {
  try { return clean(JSON.parse(readFileSync(join(dir, 'taf-sci.json'), 'utf8'))); } catch { return {}; }
}

/** The folder itself if it holds a game, otherwise its immediate subfolders that do. */
export function findGames(root) {
  root = resolve(root);
  if (isGame(root)) return [{ name: basename(root), ...readSettings(root), dir: root }];
  if (!existsSync(root)) return [];
  return readdirSync(root).map(name => ({ name, dir: join(root, name) }))
    .filter(g => { try { return statSync(g.dir).isDirectory() && isGame(g.dir); } catch { return false; } })
    .map(g => ({ ...g, ...readSettings(g.dir) }))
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

// Bank IDs include the original library index even when a game is silent.
export function libraryBank(games) {
  function* banks() {
    for (const game of games) {
      try { yield { ...game, files: readGame(game.dir) }; } catch { yield new Map(); }
    }
  }
  return sciBank(banks());
}

/** A TAF app: choose a game, play it, come back. With a single game it starts straight away. */
import {tier} from './chrome.js'
const themes = [
  [1,14,7], [17,87,153], [0x1142543,0x165e2db,0x1abcafa], [0x1122140,0x195fff2,0x1c3dbff]
]
export function createLibrary({ games, saves = 'saves', destination, fps }) {
  return async function library(ui) {
    let index = 0, message = '', guide = false;
    // A destination only chooses a trusted row. Never append it to a path.
    const path = destination ?? ui.services?.destination;
    if (path != null && path !== '/sci' && path !== '/sci/library') {
      const target = typeof path === 'string' &&
        /^\/sci\/library\/([a-z0-9][a-z0-9_-]{0,63})$/.exec(path);
      const matches = target ? games.filter(g =>
        basename(g.dir).toLowerCase().replace(/[^a-z0-9_-]+/g, '-') === target[1]) : [];
      if (matches.length === 1) index = games.indexOf(matches[0]);
      else message = 'Destination unavailable';
    }
    const play = async game => {
      try {
        const result = await ui.push(createPlayer({
          ...clean(game), fps, files: readGame(game.dir), song: n => songId(n, games.indexOf(game)),
          storage: fileStorage(join(resolve(saves), basename(game.dir).replace(/[^\w-]/g, '_'))),
        }), ui.services);
        return result.reason === 'error' ? `${game.name} stopped: ${result.error.message}` : '';
      } catch (error) {
        if (ui.signal.aborted) throw error;
        return `${game.name}: ${error.message}`;
      }
    };
    if (path == null && games.length === 1) { message = await play(games[0]); if (!message) return; }
    for (;;) {
      const [bg, accent, selection] = themes[tier(ui.capabilities)]
      const { screen: s } = ui, room = Math.max(1, s.rows - 8);
      if (!fits(s)) {
        resizeNotice(s, true);
        ui.flush();
        const key = await ui.key();
        if (key.name === 'escape' || key.ch?.toLowerCase() === 'q') return;
        continue;
      }
      if (guide) {
        s.clear();
        s.hideCursor();
        help.forEach((line, i) => s.center(1 + i, line, { fg: i === 0 ? 14 : i === help.length - 1 ? 11 : 15 }));
        ui.flush();
        const key = await ui.key();
        if (['escape', 'f1', 'enter'].includes(key.name) || key.ch === '?') guide = false;
        continue;
      }
      const w = Math.min(64, s.cols - 2), x = s.cols - w >> 1, top = Math.max(0, Math.min(index - room + 1, games.length - room));
      s.clear({ bg: 0 });
      s.hideCursor();
      s.box(x, 1, w, Math.min(room, Math.max(1, games.length)) + 4, { fg: 15, bg }, { kind: 'double', title: 'SCI / AGI PLAYER', titleStyle: { fg: accent, bg } });
      if (!games.length) s.put(x + 3, 3, 'No SCI or AGI games found.'.slice(0, w - 5), { fg: 7, bg });
      games.slice(top, top + room).forEach((g, i) => {
        const on = top + i === index;
        s.put(x + 2, 3 + i, ` ${g.name}`.padEnd(w - 4).slice(0, w - 4), { fg: on ? 0 : 15, bg: on ? selection : bg });
      });
      if (message) s.center(s.rows - 3, message.slice(0, s.cols - 2), { fg: 12, bg: 0 });
      const hint = !games.length ? '? Help    Q quit' : 'Arrows select   Enter play   ? Help   Q quit';
      s.center(s.rows - 2, hint.length + 2 <= s.cols ? hint : 'Enter play   ? Help   Q quit', { fg: 11, bg: 0 });
      ui.flush();
      const key = await ui.key();
      if (key.name === 'escape' || key.ch?.toLowerCase() === 'q') return;
      if (key.name === 'f1' || key.ch === '?') guide = true;
      if (key.name === 'up') index = Math.max(0, index - 1);
      if (key.name === 'down') index = Math.min(games.length - 1, index + 1);
      if (key.name === 'enter' && games[index]) message = await play(games[index]);
    }
  };
}
