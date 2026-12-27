# PC graphics through SCI1.1

The interpreter decodes a picture into three 320×200 maps. The visual map holds EGA color pairs or VGA palette indices. Priority determines which sprites can cover each pixel. Control stores regions used by game logic. Picture coordinates normally start below the ten-line status area. SCI1 uses the first readable view's color flag and defaults to VGA when ambiguous. Pass `{ vga: false }` when constructing the engine for an EGA release. Text glyphs remain available separately to the terminal renderer.

| Resource | SCI01 and SCI1 EGA | SCI1 VGA | SCI1.1 VGA |
| --- | --- | --- | --- |
| PIC | Vector commands, embedded EGA cels, explicit priority bands | Vector commands, embedded VGA cels and palettes, explicit or evenly spaced bands | Header offsets for bitmap, palette and vectors, fourteen word-sized band thresholds |
| VIEW | Nibble runs and mirrored loops | Raw pixels or interleaved runs, mirror mask, optional palette | Variable record sizes, loop references, raw pixels or separate control and literal streams, optional palette |
| Colors | Existing sixteen-color EGA table | Full or partial indexed palettes | Full or partial indexed palettes |

## Inspecting a scene

Run `node --test test/vga.test.js test/scaling.test.js` from the repository root. These tests generate an original sunset harbor with a sailboat in memory. No game download is required. The tests compare both VGA encodings pixel for pixel after reading them through the resource maps. Small independent byte sequences exercise the less common encodings and malformed inputs.

For a quick visual check, the boat in VIEW 1, loop 0, cel 0 is 42×33 pixels. A baseline at picture coordinates (154, 135) places it in open water. The horizon has control 2 at y=98. The jetty has control 4 and priority 15 across x=254–319 and y=154–160. The picture uses local priority thresholds 42, 52, …, 172. VGA palette 999 leaves colors 0–15 available for text and controls.

## Decoder behavior and limits

- `readPalette` returns 256 slots. Missing entries leave the active palette unchanged. A used black entry is distinct from a missing entry. Both the 260-byte mapping and timestamp prefix and the shorter 37-byte header are recognized.
- `readView` returns arrays of loops and cels. Each cel carries its own dimensions, origin offsets, transparent index and unpacked byte pixels. A mirrored loop reverses rows and adjusts horizontal displacement.
- `drawPicture` writes the visual, priority, control and touched maps and returns optional palette and band data. SCI1.1 bitmap data precedes vector drawing. The picture header supplies the final priority bands.
- SCI1.1 actors can request independent X and Y scaling in units of 1/128. Perspective scaling uses the current room's `vanishingY`, the actor's `maxScale` and the standard 190-line picture port. Resampling uses nearest neighbors and can differ by a pixel from an original interpreter. Fixed-size views bypass scaling.
- The reader checks offsets and dimensions before decoding. A single cel may contain up to 1,048,576 pixels. A resource may expand to 4,194,304 pixels or 4,096 cels, counting mirrored copies. The picture renderer limits vector plotting to 8,388,608 operations.
- The target is little-endian DOS data. Platform-specific Mac and Amiga encodings, SCI32 high-resolution graphics, game-specific palette remapping and exact historical stipple patterns are outside this implementation. The generated fixtures establish format coverage only.

## Format references

The [SCI graphics specifications](https://sciwiki.sierrahelp.com/index.php/SCI_Specifications:_Chapter_3_-_The_Graphics_subsystem) explain the maps and vector commands. SCI Companion documents [pictures](https://scicompanion.com/Documentation/pics.html), [palettes](https://scicompanion.com/Documentation/palettes.html) and [actors](https://scicompanion.com/Documentation/Classes/Actor.html). For later PC record offsets, loop references and scaling flags, compare the [SCI Companion resource formats](https://github.com/icefallgames/SCICompanion/tree/master/SCICompanionLib/Src/Resources) and [ScummVM SCI graphics readers](https://github.com/scummvm/scummvm/tree/master/engines/sci/graphics).
