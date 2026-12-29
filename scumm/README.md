# Native TAF-SCUMM

Experimental DOS v5/v6 subset. Run node --test scumm/*.test.mjs with the parent dependencies installed. Launch the original demo with ui.push((await import('./scumm/harbor.mjs')).default). Use arrows, S to save, R to restore and Escape to exit.

## Loading trusted files

From a host at the project root, pass one game's Map of filename to Uint8Array. Supply a stable game revision ID and a separate synchronous get/set save store for each caller. The default Map is temporary. Only restore trusted saves.

```js
import {openGame} from './scumm/resources.mjs'
import {adventurePlayer} from './scumm/harbor.mjs'
const pack = openGame(files, {version:6, id:'dock-v1', boot:1})
await ui.push(adventurePlayer(pack, callerStorage))
```

The loader recognizes numbered .000 and .LA0 families, plain or XOR 0x69. It resolves LOFF room locations, DSCR and DCOS, retains indexed sound and charset chunks, and reads room palettes, entry scripts, local scripts, SMAP and BOXD. The original test archives are assembled in archive.test.mjs. No complete third-party game has been qualified.

## Coverage and limits

- Two-axis pan, snap and actor follow over a 320x200 viewport. Use pan(centerX, snap, centerY) for vertical host control. Classic horizontal camera opcodes retain the current vertical target. Strip IDs 1, 2, 3, 4, 7, 8, 9, 10, 149 and selected bit-packed families decode palette indices. Transparency compositing and platform-specific variants are incomplete. ZP masks stay in world coordinates.
- Classic COST picture tables, 16/32 color limb runs, animation masks, looping, redirects, layering and mirroring. Directional movement and talk layers share unchanged limbs. Stop and restart persist per limb. Hide, animation counters and cue slots are supported. Mapped costume slots trigger audio and notify pack.onCue. Some command semantics are approximate. No scaling or AKOS.
- Pixel BFS over convex walkboxes across the decoded room. Unreachable destinations are rejected. No perspective scaling, original routing matrix or actor avoidance.
- Cooperative v5/v6 script start and stop, up to 32 child tasks with independent stacks, locals and instruction pointers. Children run in tick order. Save files include tasks and pending movement. step60 advances a 60 Hz delay clock. tick advances two steps. Movement and regular script dispatch remain at 30 Hz. Save files include the clock phase. Actor, camera and message waits are supported in v6. Exact interpreter parity, freeze, cutscenes, room transitions and opcode coverage remain incomplete.
- The v5 index.mjs standalone player is still the small decoded SCRP demo. Use Adventure for the archive runtime. No production registration is included.

## Audio and diagnostics

Use prepareAdventure(pack, onSkip) from harbor.mjs. Register its sounds with the host audio bank before starting a session, using a separate bank for each game. Pass prepared.player(callerStorage) to ui.push. TAF controls caller consent and levels. Exit and restore stop outstanding voices. Save files do not contain audio or playback positions.

Embedded standard MIDI is played through TAF FM with approximate instruments. WAV and mono PCM VOC samples are supported. No full iMUSE transitions, speech container playback, or original instrument emulation. Sound commands without a supported asset can remain silent. Only use files approved for the intended audience.

Run node scumm/probe.mjs /path/to/one/dos-edition 5 (or 6). The probe indexes local volumes, independently renders bank audio in memory, then attempts 300 VM ticks. It reports the first startup failure. No game assets are included. A mixer check does not verify in-game audio or a live terminal.
