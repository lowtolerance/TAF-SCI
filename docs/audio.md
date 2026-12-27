# Adventure game audio

Sound is optional. SCI scripts keep receiving timed cues and AGI scripts get
their completion flags even without an audio device. The interpreter owns
the clock and the player stops its own voices on exit. Game data stays
separate from the player.

## Try it

Run `npm run demo -- --audio` in a local interactive terminal. Type
`TAKE KEY` and press Enter. The built-in AGI game has a short pickup effect.
For a game folder, use `npm start -- ./games --audio --music-level 60 --effects-level 90`.
Both percentages default to 100. The local mixer treats sounds lasting up to
one second as effects. Longer sounds use the music channel. This is a
heuristic because SCI has a shared sound-resource type.

| Client | How to enable sound | Behavior |
| --- | --- | --- |
| Local CLI | `--audio` | Uses TAF's local audio worker. Requires both standard streams to be TTYs and no SSH environment markers. |
| Browser preview | `npm run web`, then enable **Sound** | The loopback preview offers audio when a compatible bank is available. Each session receives its own consent and sound controls. |
| SyncTERM | `--detect --syncterm-audio` | Requires positive CTerm identification and a PCM16 WAV report. Uses inline short effects. Add `--syncterm-cache` only if persistent client storage is acceptable. |
| Traditional terminal | Default | No audio probe or local speaker output. |

Local and SyncTERM output are mutually exclusive. Only the trusted host
should open a local speaker service. TTY and SSH checks cannot establish
locality for a custom BBS transport. For remote callers, grant a separate
`ui.services.audio` per player with approved assets and channels. A browser
can retrieve the audio bytes for every approved asset in its bank after
consent. Limit each library to games and samples that may be shared with
that caller. A cached SyncTERM asset can remain on the client after exit.

## Formats and limits

- SCI0 uses the game's AdLib instrument patch (resource 3) and the
  AdLib-enabled channels of its sound resources. The interpreter controls
  priority, loops, fades, volume and script signals. MT-32, PC speaker
  and digitized speech are unsupported.
- AGI v2 uses an approximation of the PCjr's three tone channels and one
  noise channel, rendered to 12 kHz mono PCM. See the
  [AGI SOUND format](https://www.agidev.com/articles/agispec/agispecs-9.html).
  An individual effect can last up to 120 seconds. AGI samples have an
  8 MiB aggregate budget inside TAF's 32 MiB bank limit. Missing, invalid
  or over-budget resources can be silent. Waveforms and envelopes differ
  from real hardware.
- SyncTERM receives at most 16 complete effects of up to 250 ms each,
  converted to stereo PCM16 WAV at 8 kHz. Each fits the native 8192-byte
  limit. The transport cannot decode full AdLib or AGI tracks. One-shot
  playback stops on pause. A cache miss only writes with explicit consent.
- Simulation time drives sound requests. Physical output latency depends
  on buffering, device and network. An unavailable backend cannot stop
  game progress.

## Embedding and verification

Build a bank once with `sciBank([files])` for one game or
`libraryBank(games)` for a mixed library. Both return `null` when silent.
Bank IDs use the original game index, including silent entries. Supply
`song: number => songId(number, index)` to `createPlayer` for a multi-game
bank. The host owns grants, channel levels, revocation and disposal.
The player follows the interpreter without muting the caller's other sounds.

Run `node --test test/audio.test.js` for the synthetic AdLib and AGI
fixtures, simulated CTerm sessions, browser permission changes, cue
timing and cleanup. The external game test requires a separately
installed game. These checks do not establish physical audibility.

## Dependency provenance

The vendored archive `vendor/lowtolerance-taf-audio-0.3.0-dev.1.tgz`
contains the unchanged
[TAF audio package](https://github.com/lowtolerance/TAF/tree/46b427f8013bd8df1c89b7341b36d4108ce0aca7/packages/audio),
packed using `npm pack --ignore-scripts` from that directory. It includes
the MIT license, copyright 2026 lowtolerance. The private package ships
separately from TAF core. SHA-256 digest
`38b2ae38d26177bf87010a135149579c5e7c0f497713c1fdb1aaee9c9a2ec682`.

## SCI01, SCI1 and SCI1.1

The interpreter merges the independent deltas of a compatible device track before clocking its cues. Sound resources and mapped digital clips have separate namespaces and playback handles. A missing instrument patch can silence FM playback while messages, digital effects and script timing remain available. Embedded FE sample tracks, SysEx, CD tracks and some device-specific sound controls are unsupported.

`DoAudio` accepts a sound number or a module, noun, verb, condition and sequence. A local resource, loose clip or an internal map pointing to RESOURCE.AUD or RESOURCE.SFX supplies the bytes. Supported data includes mono PCM WAV and Sierra SOL samples with 8-bit and 16-bit PCM or differential compression. The runtime can obtain a duration without materializing the sample. `DoSync` advances separate time and cue records. `DoAudio` position and completion follow the game clock even when playback is silent.

Decoded AGI and SCI digital samples share an 8 MiB budget within the TAF bank. Larger sets of speech can therefore be silent after the bank fills. The browser file picker also limits the combined input to 64 MiB. The SCI1.1 demonstration generates its own water noise. Enable sound and move the boat to try it. `test/media.test.js` exercises the digital path, including a simulated audio backend.
