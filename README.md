# TAF-SCI 1.6

Play PC SCI0 adventures and try experimental SCI01, SCI1, SCI1.1 and AGI v2 support in [TAF](https://github.com/lowtolerance/TAF). Both interpreters share a game picker, fixed-step clock, keyboard and pointer controls, optional audio and a 320×200 display. Classic ANSI callers get a CP437 version with real text. A 40×15 terminal fits the controls. Use 80×25 or larger for game text.

## Try it

Use Git and Node.js 22.5 or newer. The qualification matrix covers Node 24 and 26.

```sh
npm install
npm run demo                 # original two-room AGI v2 adventure
npm run demo -- --ega        # classic ANSI
npm run demo -- --detect     # negotiate native graphics and input
npm start -- --sci-demo sci01 # EGA harbor scene
npm start -- --sci-demo sci1  # VGA with SCI1 scripts
npm start -- --sci-demo sci11 # VGA with separate script and heap, plus a splash effect
npm run pixels               # pixel player at http://127.0.0.1:3036
```

In the SCI demos, use **Left** and **Right** or click to move the sailboat. Add `--ega` to play through classic ANSI. In the pixel player, choose **SCI demo**. SCI1.1 plays a short splash when sound is enabled. Each variant builds original DOS resources and runs them through the same VM as a game folder.

In the AGI demo, try **LOOK**, **TAKE KEY**, then **OPEN DOOR**. Press Enter after each command and to dismiss a message. **SAVE** and **RESTORE** ask for confirmation. The demo uses normal PC AGI resources assembled in memory, including the logic, pictures, sprite, sound and dictionary.

To play your own games, put one folder per game under `games/`. A single game starts directly. For a particular folder use `npm start -- /path/to/game`. Use `npm run web` for TAF's cell-based browser preview with your installed library. The pixel player has a separate file picker. Select all the files of one game together. That player keeps game data and saves in the browser for the current game session.

| Format | Files | Compatibility |
| --- | --- | --- |
| SCI0 | RESOURCE.MAP and RESOURCE.000 or other volumes | 16-color parser games |
| SCI01 | Flat resource map and volumes | Later parser vocabulary, EGA art, revised kernel dispatch and channel events |
| SCI1 | Flat or directory map, volumes and optional patches | Early, middle and late PC layouts, EGA or VGA, palette effects, pointing, polygon paths and messages |
| SCI1.1 | Directory map, volumes including matching scripts and heaps, optional RESOURCE.MSG, RESOURCE.AUD or RESOURCE.SFX | Split script and heap, scalable VGA actors, messages, mapped digital clips and sync cues |
| PC AGI v2 | LOGDIR, PICDIR, VIEWDIR, SNDDIR, VOL.0 and other volumes, OBJECT, WORDS.TOK | [Experimental subset](docs/agi.md) with one checkpoint per game. No AGI v1, v3 or disk images |

Read the [SCI compatibility notes](docs/sci.md) before testing a new game. The later dialects have been exercised with generated programs. Individual releases may still need additional kernel calls, drivers or resource variants.

Use trusted game files you have permission to run. No commercial title has been qualified. These interpreters run in the host process. Use a separate host isolation layer when required. The built-in budgets are cooperative.

## Controls

| Input | Action |
| --- | --- |
| ? or F1 in picker | Keyboard guide. Esc or Enter returns |
| Arrow keys, Home, End, PgUp, PgDn | Tap to start or stop walking |
| Printable text, Enter, Esc, F1–F10 | Game commands and menus |
| F11 or Ctrl+O | Virtual pointer. Arrows move, Enter or Space clicks, / sends secondary click |
| Ctrl+B | Cycle half blocks, quadrants and sextants |
| Ctrl+P | Pause or resume. A small cell viewport also suspends the game |
| F12 or Ctrl+X | Leave. Save before exiting |
| Click or tap | Use the displayed game position. Drag updates the pointer |
| Shift+click | Secondary click where the host passes Shift. The pixel viewer also supports right-click and touch hold |

The TAF 1.6 view delivers primary gestures in terminal cells. Its surface API does not forward native right clicks or hover. Use the virtual pointer for secondary clicks on those terminals. The canvas viewer accepts exact pixels and hover.

## Host options

Run `npm start -- --help` for every flag. Detection and audio are opt-in. Client requests cannot override classic mode.

| Option | Effect |
| --- | --- |
| `--dialect sci01` | Override ambiguous detection. Also accepts `sci0`, `sci1` and `sci11` |
| `--detect` | Negotiate Kitty graphics, Sixel, measured cells, keyboard and pointer reports |
| `--kitty` or `--sixel` | Assert support on a known client. With detection, restrict the protocols requested |
| `--mouse`, `--scale 1..4` | Enable SGR on a known client or limit Sixel scale |
| `--ega`, `--blocks half` | Force classic ANSI or choose half, quadrant or sextant blocks |
| `--bytes-per-second N`, `--client-report` | Set a link budget or print session diagnostics on exit |
| `--audio` | Local TTY playback. Use `--music-level` and `--effects-level` with percentages |
| `--detect --syncterm-audio` | Short effects on confirmed SyncTERM clients. Add `--syncterm-cache` to allow caching |
| `--saves DIR` | Set a save root. The terminal demo uses the agi-demo subfolder |

[Display and bandwidth](docs/display.md) · [Audio, consent and limits](docs/audio.md) · [AGI compatibility](docs/agi.md)

## Using TAF-SCI from another TAF application

```js
import { createPlayer, fileStorage, readGame } from 'taf-sci'

const player = createPlayer({ files: readGame(gameDir), storage: fileStorage(callerGameSaveDir) })
const { reason, error } = await ui.push(player, { blocks: 'half' })
```

- Give each caller and game its own trusted directory. The storage interface is `list()`, `read(name)`, `write(name, text)`. With no storage, a fresh in-memory store lasts one session.
- Grant only the services this child needs. A host can provide `colors: 16`, `blocks`, a scoped `graphics` presenter and/or an `audio` service over the matching bank. The host owns terminal negotiation. See [client.js](src/taf/client.js).
- A game folder may include `taf-sci.json` with a display `name`, a `glyphs` mapping and optional `dialect`, `era` or `vga` overrides.
- `taf-sci/engine` and `taf-sci/agi` expose the independent interpreters. `taf-sci/canvas` provides browser pixel output.

### Timing and replay

TAF runView drives 60 ticks per second and at most eight catch-up steps per wake. A longer stall drops extra steps. Rendering is capped separately by the host and the requested `fps` (default 20). The view refreshes idle capability state once per second. Pausing and resizing below the cell minimum stop simulation and suspend game audio. Resume discards time spent paused. Keyboard and resolved pointer events are applied in order after the current tick.

```js
import { agiFixture, createPlayer, createRecording } from 'taf-sci'

const files = agiFixture()
const record = createRecording()
await ui.push(createPlayer({ files, record }))
await ui.push(createPlayer({ files, replay: record }))
```

Recording is opt-in and contains typed input. Keep it private. It captures a seed, calendar origin, pointer availability and up to 65,536 resolved events. Truncated traces are rejected. Use the same game, time zone and starting save state for replay. Provide a separate disposable storage copy when testing saves. A replay ignores new game commands and returns `replayed` at the last recorded tick. Leaving early returns `left`.

## Verification and lineage

`npm test` exercises all four SCI variants, the AGI puzzle, resource compression, script loading, parser, saves, sound, replay, terminal wire formats and input handling. Four additional tests depend on an optional local installation of Betrayed Alliance. `npm run check:sessions` opens 200 in-memory AGI sessions across ANSI, Unicode, Kitty and Sixel, checks independent input streams and verifies cleanup. Use `npm run check:sessions -- 200 --mixed` for the same short check split between AGI and all four SCI formats.

The integration includes the compact keyboard guide, W10.9 client branch, shared bandwidth limits and audio work. The pinned [consolidated TAF 1.6 revision](https://github.com/lowtolerance/TAF/commit/46b427f8013bd8df1c89b7341b36d4108ce0aca7) still carries the package label 1.5.0-dev.1. The separate audio SDK is packaged from the same revision.

Historical SCI0 testing covered Betrayed Alliance Book 1 (93 room scripts, walking, typing, menus, save and restore) and the two SCI Companion templates. The original game was not played through. Older SCI0 dialects, textured brush strokes, DoAvoider and SetJump remain approximate. Compressed resources have round-trip tests. Alt shortcuts are unavailable on terminals that send Esc.

MIT licensed. The original interpreters use public format documentation. No third-party game data is bundled.
