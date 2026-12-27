# Playing AGI v2 adventures

Run `npm run demo` for an original two-room puzzle. Type `LOOK` and press
Enter. Dismiss messages with Enter or Esc. Try the door, take the key and try
the door again. Arrow keys toggle walking. On a pointer-enabled host, clicking
the scene sets a walking target. Clicks on a dialog confirm it.

The demo uses the same directory, volume, picture, view, logic, dictionary,
inventory and sound readers as a game loaded from disk. Its source is in
[fixture.js](../src/agi/fixture.js).

## Loading a game

Use `npm start -- /path/to/game` or put a separate folder for each game
under `games/`. A PC AGI v2 installation typically has these files.

| Files | Contents |
| --- | --- |
| LOGDIR, PICDIR, VIEWDIR, SNDDIR | Indexes into the volumes |
| VOL.0, VOL.1 and so on | Uncompressed PC v2 resources |
| OBJECT | Inventory names and starting locations |
| WORDS.TOK | Vocabulary and synonym groups |

File names are case insensitive. The library looks for LOGDIR with VOL.0.
SCI takes precedence if RESOURCE.MAP is present. Only install games you have
permission to use. Keep each player's storage separate for every game.

## Embedding

```js
import { createPlayer, fileStorage, readGame } from 'taf-sci'

const files = readGame(gameDir)
const storage = fileStorage(callerGameSaveDir)
const result = await ui.push(createPlayer({ files, storage }), ui.services)
```

The standalone interpreter is available as `AgiEngine` from `taf-sci/agi`.
Pass a map of filenames to Uint8Array values and, optionally, a clock, a
random function and storage. Its `run()`, `key()`, `click()` and `frame()`
methods follow the SCI player interface. The VM retains a 160×168 playfield
and priority plane. It doubles pixels horizontally into the shared 320×200
surface and emits text glyphs separately for terminal clients. Audio is
optional. The simulation advances SOUND completion flags even without an
audio service. See [audio](audio.md) for playback details.

The game's save and restore actions use a **single** `agi-v2.sav` slot when
storage is connected. Confirm with Enter or cancel with Esc. A save replaces
the previous slot. The demo binds these actions to `SAVE` and `RESTORE`.
A restore resumes the game logic on a new cycle with the restore flag set.
TAF checkpoints have their own format and cannot import original DOS saves.

## Compatibility and verification

**Experimental PC v2 subset.** The implementation follows the public
[AGI specifications](https://agiwiki.sierrahelp.com/index.php/AGI_Specifications).
It includes logic calls, conditional groups and branches, command parsing,
inventory, room changes, dialogs, keyboard controllers, menus, actors,
priority and control checks, picture drawing, sprite decoding and timing.

The included puzzle has been played through in automated tests. No commercial
game has been qualified. A game can be detected successfully and still use
behavior this implementation lacks.

- AGI v1, v3, booter disk images, platform variants and compressed volumes
  are outside this implementation.
- The small bitmap font, brush textures, motion, path obstruction, cycling,
  menus, text positioning, status and message formatting are approximations.
  The parser primarily handles English ASCII input.
- Hardware configuration, diagnostics and some display effects are ignored.
  Unsupported bytecode reports the logic and action number. Titles that
  require interpreter-specific timing loops or instructions can stop early.
- Per-session limits include a 32-frame call stack, a 64-key input queue,
  10,000 actions per interpreter pass, bounded picture fills and bounded
  decoded-resource caches. These limits help a malformed game fail promptly.
  Use trusted local game data.
- Save state excludes the active sound, host random generator and in-flight
  script stack. Use one storage directory per caller and game.

Run `node --test test/agi.test.js` for the VM checks. These exercise the
two-room game, control flow, timing, inventory, save recovery, parser,
palette planes, mirroring, occlusion, malformed resources and runaway logic.
