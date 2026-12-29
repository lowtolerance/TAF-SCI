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

- Raw and selected compressed strips, with a fixed top-left 320x200 viewport. No camera scrolling, object overlays, z-plane masking or full transparency handling.
- Classic COST picture tables, 16/32 color limb runs, animation masks, looping, redirects, layering and mirroring. Some commands are approximated or ignored. No complete choreography, scaling, sound triggers or AKOS.
- Pixel BFS over convex walkboxes within the viewport. Unreachable destinations are rejected. No perspective scaling, original routing matrix or actor avoidance.
- Cooperative v5/v6 script start and stop, up to 32 child tasks with independent stacks, locals and instruction pointers. Children run in tick order. Save files include tasks and pending movement. Timing, freeze, cutscenes, room transitions and opcode coverage remain incomplete.
- The v5 index.mjs standalone player is still the small decoded SCRP demo. Use Adventure for the archive runtime. No production registration is included.
