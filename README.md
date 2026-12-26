# taf-sci

An interpreter for SCI0 adventure games (Sierra's 16-color, type-a-command era) that runs as a [TAF](https://github.com/lowtolerance/TAF) application. Each cell gets the two colors and the block character that best match its pixels, so edges stay sharp, and the game's text is printed as real characters. 80x25 is enough to play. A bigger window shows more detail. Terminals with Sixel graphics can show the original pixels.

## Play

You need Node.js 22.5 or newer, and git.

```sh
npm install
npm run get-games     # fetches Betrayed Alliance: Book 1, a free fan-made game
npm start             # in this terminal, with music
npm run web           # in the browser, at http://127.0.0.1:3000. Press Sound for music
```

To play a game you own, put its files (`resource.map`, `resource.001` and so on) in a folder under `games/`, or name a folder: `npm start -- /path/to/game`.

| Option | Effect |
| --- | --- |
| `--sixel`, `--scale 1..4` | Original pixels, for terminals with Sixel graphics |
| `--blocks half`, `quadrant` or `sextant` | How finely to draw. `quadrant` is the default. `sextant` is sharpest, but needs a font with Unicode 13 block characters |
| `--ega` | For classic ANSI clients: 16 colors, CP437 blocks and `▒` shading |
| `--saves <dir>` | Where saved games go (default `saves`) |
| `--no-sound` | Play in silence |

## Keys

| Key | Action |
| --- | --- |
| Arrows, Home, End, PgUp, PgDn | Walk. Tap once to start and again to stop. Do not hold the key |
| Letters | Type a command, then Enter |
| Esc | Menus. Function keys and Ctrl keys work as each game shows them |
| F11 or Ctrl+O | Pointer on or off, for games that need a mouse. Arrows move it, Enter clicks, `/` right-clicks |
| Ctrl+B | Switch between half, quadrant and sextant blocks |
| F12 or Ctrl+X | Leave the game |

## What works

Tested by automated play:

- **Betrayed Alliance: Book 1.** All 93 room scripts numbered 1 to 204 load, animate and take input without an error. Walking, typed commands, menus, saving and restoring were checked in play. The game has not been played through to the end.
- **SCI Companion's SCI0 template** and **SCI0 Template Redux.** Start-up, dialogs, menus, the parser and walking. Saving, restoring and restarting were checked on the first.

Not tested, for want of a game that may be shared: **any of Sierra's own games**. The compressed resources they use are covered only by round-trip tests. Expect to find bugs there.

Known limits:

- Music plays on an emulated AdLib card, with the instruments in the game's own `patch.003`. A game without one is silent. Scenes that wait on music keep time either way. There is no PC speaker, MT-32 or digitized sound.
- In a terminal, sound needs PipeWire, PulseAudio, ALSA, SoX or FFplay. Windows needs nothing extra, but sound there has not been tried yet. TAF's audio engine is kept in `vendor/` until it is published.
- SCI0 only. SCI01, SCI1 and later (256-color or point-and-click) games are refused with a message. The very earliest SCI0 interpreters may misbehave.
- Textured brush strokes use this interpreter's own speckle, so foliage has the right density but not Sierra's exact dots.
- `DoAvoider` and `SetJump` are approximations.
- Alt-key shortcuts are not available, because terminals send them as Esc.

## Use it from another TAF app

```js
import { createPlayer, fileStorage, readGame } from 'taf-sci'

const player = createPlayer({ files: readGame(dir), storage: fileStorage(`saves/${callerId}`) })
const { reason, error } = await ui.push(player)   // 'quit', 'left' or 'error'
```

- Each player has its own 64 KB machine and yields whenever its game waits, so many can share one process.
- `storage` is any `{ list(), read(name), write(name, text) }`. Give each caller their own.
- For music, grant `services.audio` from TAF's audio engine over `sciBank([files])`.
- A host can grant `services.blocks` (`half`, `quadrant` or `sextant`), `services.colors = 16` for classic terminals, or `services.graphics` from `sixelOutput(session, transport)` for real pixels.
- `taf-sci/engine` is the interpreter alone. It uses no Node or TAF APIs, so it can also run in a browser page.
- A game folder may hold a `taf-sci.json` with a display `name` and `glyphs`, a map for fonts that draw one letter in place of another.

## Layout

`src/sci` is the interpreter: `vm` (heap, objects, bytecode), `kernel`, `ui` (windows, controls, menus), `parser`, `art` (views, fonts, vector pictures), `sound`, `engine`. `src/taf` is the display: `cells`, `sixel`, `audio`, `player`, `library`.

Written from public format documentation and by observing freely available games. It contains no code from ScummVM, FreeSCI or SCI Companion, and no game data. MIT licensed.
