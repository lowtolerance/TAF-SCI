# PC SCI resources

Open a game directory with its original `resource.map`, the numbered volumes
that map references and any loose patches. The browser and terminal use the
same `Resources` reader. It accepts a map of filenames to byte arrays,
normalizes case, and keeps decoded resources in memory on first use.

| Dialect | Map records | Volume header | Common compression |
| --- | --- | --- | --- |
| SCI0 and SCI01 | Flat, 6-bit disk and 26-bit byte offset | 8 bytes | Stored, LSB-first LZW, Huffman |
| SCI1 early | Same flat layout | 8 bytes | Stored, Huffman, MSB-first LZW |
| SCI1 middle | Flat, 4-bit disk and 28-bit byte offset | 8 bytes | As above |
| SCI1 late | Directory, six bytes per record | 9 bytes | Also reordered LZW views and pictures |
| SCI1.1 | Directory, five bytes per record with word offsets | 9 bytes | Also PKWARE DCL methods 18–20 |

The loader checks candidate offsets against volume IDs. It also distinguishes
the two packed-size conventions, including six-byte directory records with
SCI1.1 headers. If multiple disks contain a resource, the first available
copy with a matching header wins. A paired `message.map` and `resource.msg`
can replace messages. Loose patches take precedence over either archive.

## Detection and overrides

A flat map on disk zero can be identical across several generations. The
reader looks for palette and view data, compression methods, the SCI01
word-list structure in vocab 900 and the kernel-name table in vocab 999.
It falls back to SCI0 for an ambiguous flat game. SCI1 uses the VGA flag of
the first readable view when available and otherwise defaults to VGA.

For an ambiguous game, an embedding application can supply the known
dialect and SCI1 era when creating the engine.

```js
const engine = new Engine(files, { dialect: 'sci1', era: 'middle', vga: false });
```

The dialect values are `auto`, `sci0`, `sci01`, `sci1` and `sci11`. SCI1 eras
are `early`, `middle` and `late`. These select interpreter behavior independently
of the on-disk directory width.

## Patches and sound

Both `script.123` and `123.scr` naming conventions are recognized. For
SCI1.1, include matching script and heap patches when both have changed.
Numeric audio patches retain the SOL or RIFF header for the digital decoder.
Speech and sync patches with base-36 names remain available in the file map.

SCI01 and later SOUND resources have separate event streams per device
and channel. The player selects one arrangement, merges the channels by
tick, and expands running status so the VM clock and audio host share the
same event order. A channel containing only sampled audio is skipped by
this converter. Digital resources are handled separately. MIDI system
exclusive commands are skipped. Device-specific instrument behavior can
differ from Sierra's original hardware.

## Scope and checks

This reader targets the little-endian PC archives listed above. It does
not support Macintosh resource forks, SCI32 maps or every regional or
transitional layout. Archive detection alone cannot establish that a
particular game plays through.

Run `node --test test/resources.test.js test/resources-tracks.test.js`
for synthetic archives, compression vectors, corrupted records and
timing-only sound fixtures. The fixtures contain no game files.

## Format references

- [SCI specifications, resource files and DCL tables](https://sciwiki.sierrahelp.com/index.php/SCI_Specifications:_Chapter_2_-_Resource_files)
- [SCI Companion patch naming](https://scicompanion.com/Documentation/importexport.html)
- [ScummVM resource format and detection reference](https://sources.debian.org/src/scummvm/2.9.0%2Bdfsg-1/engines/sci/resource/resource.cpp/)
- [Notes on the SCI1 view and picture layouts](https://lists.scummvm.org/pipermail/scummvm-git-logs/2026-July/117451.html)
