# Display and input

Both engines expose a 320×200 indexed image, a text-free background and glyphs. The host chooses a display per caller. A normal startup sends no graphics probes.

| Host | How to try it | What reaches the player |
| --- | --- | --- |
| Classic ANSI | `npm run demo -- --ega` | 16 colors, CP437 blocks and shading, keyboard controls |
| Unicode terminal | `npm run demo -- --blocks quadrant` | Half blocks, quadrants or sextants. Ctrl+B cycles the choices |
| Negotiating terminal | `npm run demo -- --detect --client-report` | Verified Kitty first, then measured Sixel, then cells |
| Known terminal | `npm run demo -- --kitty` or `npm run demo -- --sixel --scale 1` | The selected graphics protocol, subject to host and link limits |
| TAF web tools | `npm run web` | The regular TAF cell grid |
| Local pixel viewer | `npm run pixels` | A 320×200 canvas scaled to 4:3 |

Use a forced flag only for a known compatible terminal. With detection enabled, those flags restrict the protocols requested. CP437 and 16-color clients always use cells. Cell mode reserves the last line for key hints. The minimum is 40×15 and 80×25 or larger works better for long messages. Printed characters and a visible caret keep parser input legible. The cell renderer retains its shape and color decisions where the background and adjacent pixels are unchanged.

## Native graphics

Kitty uses the TAF 1.6 fullscreen Bitmap component and the session's managed bitmap surface. An RGB565 buffer expands the vertical dimension to 240 rows to restore a 4:3 display on typical 8×16 cells. Actual aspect depends on the terminal font. TAF suppresses identical images and sends a full compressed image for a changed frame. TAF handles a rejected image with half blocks, then the player switches to the regular cell renderer for the next paint.

Measured Sixel uses the indexed palette and TAF's bounded bitmap writer. Scale is capped by the requested whole number, physical fit and wire budget. The initial 4:3 picture is centered with a row reserved to avoid scrolling. Subsequent updates send one rectangle containing every changed pixel, extending it back to a cell-aligned origin. The comparison uses the last accepted frame. An identical frame sends no bitmap. Without a geometry measurement, forced Sixel keeps the original top-left 320×200 presentation at the requested scale. It sends whole images, and pointer placement assumes 8×16 cells. A small screen or a different font can make forced output inaccurate.

Use `--bytes-per-second` for TAF's soft scheduling budget. Backpressure skips intermediate images. Sustained slow writes switch to cells. When the link recovers, native presentation can resume. An image that cannot fit at any permitted scale disables further attempts for that viewport until resize or a new visit. Pausing, changing games and exiting retire native output. A disconnect may prevent final cleanup controls from reaching the terminal.

The canvas keeps the unscaled indexed image in a 320×200 backing store. Only changed rectangles are uploaded. Embedded browser hosts can use `createCanvasOutput(canvas)` from `taf-sci/canvas`. The host controls CSS width with automatic height and supplies a border-free canvas. Call `point(clientX, clientY)` to map a browser pointer into game coordinates. Call `release()` on exit.

## Controls and verification

Terminal pointer reports use the center of the presented cell. Padding and the footer are excluded. TAF's pixel mouse negotiation improves terminal coordinate handling, but the app still receives cell positions. The browser viewer can report exact game pixels. F11 or Ctrl+O keeps the virtual pointer available on keyboard-only connections.

Run `node --test test/display.test.js test/client-w10.test.js test/compact.test.js test/formats.test.js` for in-memory protocol, fallback, rendering, and game-loop checks. The display tests drive the bundled AGI game through pause, resume, resize, two commands and exit over three terminal profiles. These checks inspect wire bytes and simulated displays. A physical client can have additional palette, font or Sixel quirks.

## Indexed VGA

Each VGA session owns its palette and publishes a new color table on change. A palette-only update repaints Canvas, Bitmap and cell colors even when all 64,000 indices are identical. A host implementing indexed output accepts `present(indices, palette)`, with the EGA palette implied when the second argument is absent. Priority and control debugging use EGA. A view cursor is composited on a copy, so it cannot enter sprite backgrounds or saved windows.

A Sixel client with at least 256 measured color registers can receive the full table. Smaller register sets use sixteen-color mapping. The same 60,000-byte packet limit and fallback apply. In cell mode the renderer compares VGA colors in Oklab, maps classic clients to EGA and keeps text as characters. Native and virtual pointers share the same game coordinates.
