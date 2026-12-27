# Nightline and TAF deep links

Run `src/door.js` as a Node child with the application root as its working
directory and advanced IPC serialization. Use `typed: true` so the board
forwards decoded keys. The sysop supplies a trusted library via `SCI_GAMES`
or the local `games` folder. The door uses standard terminal cells, including
CP437 and 16 colors. Audio and browser canvas output remain standalone features.

After `{ t: 'ready', destinations: true }`, send the normal board open message
with a distinct caller ID, cols, rows, per-user saves directory, optional
display limits and optional destination. The board handles access policy.
Acknowledge each frame with shown, send key and resize messages as normal,
and send close on hangup. The door sends end when the user leaves.

- `/sci/library` opens the picker even for a single installed title.
- `/sci/library/second-game` highlights the folder named Second Game. Enter
  starts it. IDs use lowercase folder names with each sequence outside
  `[a-z0-9_-]` replaced by a hyphen. They begin with a letter or digit
  and allow up to 64 characters. Duplicates and missing titles show an error.

A TAF host can set `createLibrary({ games, saves, destination })` or
`ui.services.destination`. Ordinary standalone single-game launches without
a destination keep their existing behavior.
