# Native TAF-SCUMM experiments

Run node --test scumm/*.test.mjs with TAF installed. Launch the original fixture via ui.push((await import('./scumm/harbor.mjs')).default) from the project root. Use arrows to redirect the actor, S to save, R to restore and Escape to return. Saves last one session by default. For persistence supply adventurePlayer(pack, storage) with a trusted caller-specific synchronous get/set store and unique pack.id per game revision. Only restore trusted saves.

Adventure accepts decoded resources. See harbor() for the pack contract. Version 6 implements selected stack, arithmetic, branch, room, actor, pickup, ownership and ASCII speech instructions. Room input is a 320 by 200 SMAP chunk with raw codec 1 strips. cel() reads 16-color limb runs from an already located stream. Hosts supply palette, frames, rooms and item mappings. Movement is straight-line with simple animation. Tests exercise Bitmap, createView, Screen and save/resume.

Full game archives, compressed strips, costume headers and choreography, walkboxes, verb scripts, concurrent scripts, extended strings and audio remain unsupported. No commercial title is qualified.

## Original v5 fixture

Run node --test scumm/native.test.mjs from the repository root. With the parent project's TAF dependencies installed, use ui.push((await import('./scumm/index.mjs')).default) from a host at the root. Arrow keys or pointer move the demo square. Escape or F12 returns. Pointer mapping assumes a full viewport.

player(decodedBytes, scriptIndex, rgb565Palette) selects an SCRP by encounter order, not resource ID. Globals 100 and 101 are demo coordinates. The script runs once on entry and resumes after breakHere at 30 Hz. Recreate the player session after an exception.

Only decoded chunks, single-script integer operations, selected branches, yield, stop and solid boxes are implemented. The v5 fixture has no game index resolution, room art, costumes, actors, verbs, concurrent scripts, audio, saves or v6. No complete game is supported. Use trusted fixtures only. No external interpreter required.
