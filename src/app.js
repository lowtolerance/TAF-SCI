// Entry for the TAF tools: taf dev src/app.js --audio, taf start src/app.js --audio
import { createLibrary, findGames, libraryBank } from './taf/library.js';

const games = findGames(process.env.SCI_GAMES ?? 'games');
/** What the TAF tools play when they are given --audio. */
export const sounds = libraryBank(games);

export default function sci(ui) { return createLibrary({ games, saves: process.env.SCI_SAVES ?? 'saves' })(ui); }
