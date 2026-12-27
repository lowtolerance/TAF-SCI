// The interpreter owns sound timing. A TAF service can follow it, including
// when it is granted after a game has already started.
import { defineBank, limits } from '@lowtolerance/taf-audio/bank';
import { Resources } from '../sci/resources.js';
import { agiSounds } from './agi-audio.js';

export const songId = (number, game = 0) => `g${game}.${number}`;

/** An iterable of game file maps. Preserve library indices, even for silent games. */
export function sciBank(games) {
  const sounds = {};
  let game = -1, remaining = limits.bytes, pcmBudget = 8 << 20, count = 0;
  for (const files of games) {
    game++;
    if (count >= limits.assets || !remaining) break;
    if (files?.has('snddir') && !files.has('resource.map')) {
      for (const [n, asset] of agiSounds(files, Math.min(pcmBudget, remaining))) {
        sounds[songId(n, game)] = asset;
        remaining -= asset.sample.length;
        pcmBudget -= asset.sample.length;
        if (++count >= limits.assets) break;
      }
      continue;
    }
    let resources, instruments;
    try { resources = new Resources(files); instruments = resources.get('patch', 3); } catch { continue; }
    if (!instruments) continue;
    for (const number of resources.list('sound')) {
      let song;
      try { song = resources.get('sound', number); } catch { continue; }
      if (!song || song.length + instruments.length > remaining) continue;
      // The VM controls loop counts and cuts off the voice at its own end marker.
      sounds[songId(number, game)] = { fm: { song, instruments }, loop: true, gain: 1.4, fadeOut: .012 };
      remaining -= song.length + instruments.length;
      if (++count >= limits.assets) break;
    }
  }
  // A bank may contain only cues for scripts, with no audible notes.
  try { return defineBank(sounds, { onskip() {} }); } catch { return null; }
}

/** A single VM owns only its own cues. Never mute or dispose a borrowed service. */
export function createFollower(audio, id = songId) {
  const heard = new Map();
  let current, paused = false, failed = false;
  function stop() {
    for (const { cue } of heard.values()) {
      try { cue.stop(); } catch { /* Try all remaining handles on backend loss. */ }
    }
    heard.clear();
    current = null;
  }
  function follow(songs) {
    if (failed || !audio) return;
    if (!songs) return stop();
    current = songs;
    try {
      const top = paused ? null : songs.top;
      for (const [song, { cue, turn }] of heard) {
        if (songs.songs.get(song.obj) !== song || !song.playing || song.turn !== turn) {
          cue.stop();
          heard.delete(song);
        }
      }
      if (top) {
        const gain = songs.gain(top), now = heard.get(top);
        if (!now) {
          const cue = audio.play(id(top.number), { gain });
          if (cue) heard.set(top, { cue, turn: top.turn, gain });
        } else {
          if (now.gain !== gain) {
            now.cue.adjust?.({ gain });
            now.gain = gain;
          }
          if (now.cue.paused) now.cue.resume();
        }
      }
      for (const [song, { cue }] of heard) if (song !== top && !cue.paused) cue.pause();
    } catch {
      failed = true;
      stop();
    }
  }
  return {
    follow, stop,
    pause() { paused = true; follow(current); },
    resume() { paused = false; follow(current); },
  };
}
