import { createLocalAudio, renderWav } from '@lowtolerance/taf-audio';
import { negotiateMedia } from '@lowtolerance/taf/term/media';

// SyncTERM cannot play SCI FM or raw AGI samples. Send only complete short
// effects that fit its PCM16 WAV protocol. Never truncate a longer asset.
export function terminalEffects(bank) {
  const sounds = {};
  let count = 0;
  for (const id of bank.ids) {
    const { seconds } = bank.get(id);
    if (seconds > .25) continue;
    const sample = renderWav(bank, id, { rate: 8000, seconds, tail: 0 });
    if (sample.length <= 8192) sounds[id] = { sample };
    if (++count >= 16) break;
  }
  return sounds;
}

/** CLI only. Hosts should grant their own service rather than use local speakers. */
export async function openGameAudio(makeBank, { enabled, syncterm, cache, session, music = 100, effects = 100 } = {}) {
  if ((enabled !== true && syncterm !== true) || (enabled && syncterm)) return;
  const musicLevel = Number(music) / 100, effectsLevel = Number(effects) / 100;
  if (![musicLevel, effectsLevel].every(n => n >= 0 && n <= 1)) return;
  if (enabled && (!process.stdin.isTTY || !process.stdout.isTTY || process.env.SSH_CONNECTION ||
      process.env.SSH_CLIENT || process.env.SSH_TTY)) return;
  try {
    const bank = makeBank();
    if (!bank) return;
    if (enabled) {
      const local = createLocalAudio({ bank });
      local.service.setLevel('music', musicLevel);
      local.service.setLevel('effects', effectsLevel);
      // SCI uses one shared resource type. Route short cues as effects for local mixing.
      const service = Object.freeze(Object.create(local.service, {
        play: { value: (id, options) => local.service.play(id, {
          channel: bank.get(id)?.seconds <= 1 ? 'effects' : 'music', ...options,
        }) },
      }));
      return { service, close: local.close };
    }
    const media = await negotiateMedia(session, { granted: true, consent: true, cacheConsent: cache === true,
      sounds: terminalEffects(bank) });
    media.audio.setLevel('effects', effectsLevel);
    // The native backend has no per-cue gain. A muted sound must remain silent.
    const service = Object.freeze(Object.create(media.audio, {
      play: { value: (id, { gain = 1 } = {}) => media.audio.play(gain > 0 ? id : '', { channel: 'effects' }) },
    }));
    return { service, close: () => media.dispose() };
  } catch { /* Silence is preferable to refusing to start a game. */ }
}
