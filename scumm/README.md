# TAF-SCUMM experimental v5 core

Run node --test scumm/native.test.mjs from the repository root. With the parent project's TAF dependencies installed, use ui.push((await import('./scumm/index.mjs')).default) from a host at the root. Arrow keys or pointer move the demo square. Escape or F12 returns. Pointer mapping assumes a full viewport.

player(decodedBytes, scriptIndex, rgb565Palette) selects an SCRP by encounter order, not resource ID. Globals 100 and 101 are demo coordinates. The script runs once on entry and resumes after breakHere at 30 Hz. Recreate the player session after an exception.

Only decoded chunks, single-script integer operations, selected branches, yield, stop and solid boxes are implemented. No game index resolution, room art, costumes, actors, verbs, concurrent scripts, audio, saves or v6. No complete game is supported. Use trusted fixtures only. No external interpreter required.
