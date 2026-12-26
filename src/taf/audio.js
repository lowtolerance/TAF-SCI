// A game's songs on TAF's audio engine, played through an emulated AdLib card with the game's own
// instruments. The interpreter keeps time and decides what is heard. This only follows it.
import { defineBank } from '@lowtolerance/taf-audio/bank';
import { Resources } from '../sci/resources.js';

/** The name of a song in a bank, for the nth game in it. */
export const songId = (number, game = 0) => `g${game}.${number}`;

/** games: a list of file maps, as readGame returns. Null when none of them has music for an AdLib. */
export function sciBank(games) {
  const sounds = {};
  games.forEach((files, game) => {
    let resources, instruments;
    try { resources = new Resources(files); instruments = resources.get('patch', 3); } catch { return; } // the player will say why
    if (!instruments) return;
    for (const number of resources.list('sound')) {
      let song;
      try { song = resources.get('sound', number); } catch { continue; }
      sounds[songId(number, game)] = { fm: { song, instruments }, loop: true, gain: 1.4 };
    }
  });
  // Some songs are only a cue for the script, with no notes. Those are skipped.
  try { return defineBank(sounds, { onskip() {} }); } catch { return null; }
}

/** Keeps the engine's sound in step with an interpreter's songs. Call follow() after each run. */
export function createFollower(audio, id = songId) {
  const heard = new Map(); // song -> { cue, turn }
  return {
    follow(songs) {
      const { top } = songs;
      for (const [song, { cue }] of heard) if (songs.songs.get(song.obj) !== song || !song.playing) { cue.stop(); heard.delete(song); }
      if (top) {
        let now = heard.get(top);
        if (now?.turn !== top.turn) {
          now?.cue.stop();
          heard.set(top, now = { cue: audio.play(id(top.number), { gain: songs.gain(top) }), turn: top.turn });
        } else { if (now.cue.paused) now.cue.resume(); now.cue.adjust?.({ gain: songs.gain(top) }); }
      }
      // A song under a more important one waits, as it did on one sound card.
      for (const [song, { cue }] of heard) if (song !== top && !cue.paused) cue.pause();
    },
    stop() { for (const { cue } of heard.values()) cue.stop(); heard.clear(); },
  };
}
