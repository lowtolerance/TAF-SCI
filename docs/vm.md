# SCI script execution

All players share the same JavaScript interpreter implementation. Each player owns a separate 16-bit data heap, stack, class table and script state. A suspended game yields to TAF while it waits for input or the next tick. The VM also yields after a fixed instruction budget to keep long computations from blocking other sessions.

| PC dialect | Mutable data | Method table | `lofsa` and `lofss` |
| --- | --- | --- | --- |
| SCI0 | Whole script on the heap | Selector list, separator, code offsets | Signed displacement from the next instruction |
| SCI01 | Objects, locals, said expressions and strings from script blocks | As in SCI0 | Signed displacement from the next instruction |
| SCI1 early | As in SCI01 | As in SCI0 | Relative unless wide exports indicate the later format |
| SCI1 middle and late | As in SCI01 | As in SCI0 | Offset from the script start |
| SCI1.1 | Matching HEP resource | Selector and code-offset pairs in SCR | Offset from the HEP start |

## Loading and dispatch

The SCI0 loader retains its original heap representation. For newer releases `src/sci/script.js` reads the dictionaries and relocation records, leaving the bytecode in the resource cache. A table of byte ranges maps original data offsets into the live heap. This lets an SCI1 script contain 50 KB of code without using 50 KB of the game's data heap. The VM identifies each instruction by its script number and byte offset. Variables, arguments, event objects and strings still use 16-bit values.

SCI01 and SCI1 accept narrow and wide exports, including the extra zero before some relocation lists. Early SCI1 resources can use a flat map identical to SCI01. For an ambiguous archive, pass the dialect and era explicitly when constructing the engine.

```js
const engine = new Engine(files, { dialect: 'sci1', era: 'early' });
```

The SCI1.1 loader pairs each numbered script with the same numbered heap. An SCR relocation entry identifies an export pointing into the heap. Other exports can point to procedures even when their numeric offsets coincide with objects. HEP relocations cover strings and other data references. Objects start at their magic word and include their header in the property count. Classes record their property selector IDs in SCR. Instances inherit the property dictionary from their class.

The loader registers classes before resolving superclass numbers so a class can appear later in the resource. It loads external classes on demand through vocab.996. Sending a selector first checks the receiver's property table, then searches methods up the inheritance chain. Clones own a separate copy of the properties and keep the defining script loaded. Saving records plain script metadata and the live heap. Restoring uses the matching game's resources for code.

## Polygon movement

`AvoidPath(x, y, polygon)` tests the interior and boundary, including concave shapes. The longer call takes start and destination coordinates, a list handle, list size and an optional optimization level. The returned heap allocation contains signed word pairs and ends with two `0x7777` words. The caller can release it with the Memory kernel.

Movement uses the 320 × 190 playfield. It rasterizes polygons into blocked pixels, searches eight directions without cutting blocked corners and shortens the route using line of sight. Barred polygons exclude their interior. Contained polygons restrict travel to their interior or edge. Total access allows travel to or from a point inside, and nearest access adds a waypoint at the edge. Level zero relaxes total and nearest obstacles for keyboard movement.

This grid search can choose different turns from the original engine. Intersections of multiple access types and movement beyond the playfield are approximate. A disconnected route returns the starting position twice. Missing point arrays, invalid sizes, more than 64 polygons or more than 2,048 total vertices return zero. No screen or terminal dimensions enter the search.

`MergePoly` takes a terminated array, a polygon list and a work-size hint. It returns a new terminated outline. It sets bit `0x10` on the type of each absorbed polygon only after the result is allocated. The routine splits edges at crossings, keeps the outer segments and rounds new vertices to integer coordinates. It handles single outlines, including concave polygons and shared edges. Disconnected components, point-only contacts and holes remain separate. The same input limits apply, with an additional budget of four million edge comparisons for merges.

## Verification and scope

Run `node --test test/vm.test.js test/path.test.js` on Node 22.5 or later. The tests generate original uncompressed PC resources in memory. They exercise loaded code, relocations, cross-script procedure calls, clones, saved metadata and malformed inputs. They demonstrate the tested VM behavior and do not establish end-to-end compatibility with individual retail releases. Mac byte order, SCI32, compiler-specific opcode extensions and title-specific script fixes are outside this implementation.

Format references include the [SCI virtual machine specification](https://sciwiki.sierrahelp.com/index.php/SCI_Specifications%3A_Chapter_5_-_The_SCI_Virtual_Machine), [HEP resource notes](https://www.wiki.sierrahelp.com/index.php/HEAP_Resource_%28SCI%29), [SCI Companion polygon documentation](https://scicompanion.com/Documentation/polygons.html) and the public [SCI Companion script reader](https://github.com/icefallgames/SCICompanion/blob/master/SCICompanionLib/Src/Compile/CompiledScript.cpp).
