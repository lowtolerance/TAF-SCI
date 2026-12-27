# PC SCI compatibility on TAF 1.6

Choose a game folder with `npm start -- ./games/example`. Keep the original map and all volumes in that folder. Loose patches may change the detected format. For an ambiguous set, try `--dialect sci01` or put the following settings in the game's `taf-sci.json`.

```json
{ "dialect": "sci1", "era": "early", "vga": false }
```

The three optional fields select script format, SCI1 revision (`early`, `middle`, `late`) and the game's image encoding. They are also options on `createPlayer` and `Engine`. Terminal output is selected separately. For instance, `--ega` retains all the VGA game logic but renders it with CP437 and sixteen colors. Browser file selection supports a dialect override and a 64 MiB selection limit. Use the local CLI for larger volumes.

## Milestones

| Stage | Implemented | Reproducible check |
| --- | --- | --- |
| S8 · SCI01 | Flat archives, EGA cels, vocabulary 900, grammar 901, suffixes 902, relocated objects, revised kernel IDs, timed sound channels | `npm start -- --sci-demo sci01 --ega` |
| S9 · SCI1 | Early through late PC map layouts, revised compression, VGA views and pictures, priority bands, palette operations, cursor views, collision, polygon movement, version 2 messages | `npm start -- --sci-demo sci1 --detect` |
| S10 · SCI1.1 | SCR/HEP separation, DCL, scaled actors, version 3 and 4 messages, duration and synchronization of indexed audio clips | `npm start -- --sci-demo sci11 --audio` |

The three original harbor scenes use the same keyboard and mouse targets. The SCI01 program gets its instructions from a text resource. SCI1 uses GetMessage. SCI1.1 uses Message and plays a generated splash from an external audio volume using a five-part key. There are no per-demo paths in the interpreter. Scripts receive the same 60 Hz clock on all outputs. Save files carry a dialect and image encoding. Existing untagged SCI0 saves remain readable as SCI0.

## Scope and limits

These are experimental DOS interpreter paths. The generated scenes are deliberately small. A successful demo proves that its code and resources ran. Compatibility with a specific game needs a separate playthrough of that release. Please include the game's exact edition, selected dialect, first error and a minimal reproduction when reporting a problem. Leave copyrighted game files and private saves out of reports.

- [Resource reader](resources.md) covers map and compression detection, patches and sound tracks. A flat archive can be ambiguous.
- [Script execution](vm.md) covers script layouts, instruction handling, heap constraints and movement. Paths can differ from the original interpreter.
- [Graphics](vga.md) covers cel scaling, priority and color records. Palette remapping, transitions, window bounds and cursor effects are approximate. The renderer targets the DOS 320×200 playfield.
- [Display and input](display.md) covers the 1.6 Bitmap surface, bandwidth handling, text output and the browser picker.
- [Sound](audio.md) covers the audio bank and timing limits. Digital cues can advance without audible output.
- Kernel support is incomplete. Examples include ListOps, Intersections, game-specific extensions, movie playback and some device, file and text subcommands. Unknown kernel IDs report the dialect and function number. There is no general SCI32, Macintosh, Windows-specific game data or CD track emulation.

Run `node --test test/adventure.test.js test/media.test.js` for the cross-layer checks or `npm test` for the full suite. Use `npm run check:sessions -- 200 --mixed` for the in-memory concurrency check. It opens no listeners and uses no game installs or existing saves.
