// Entry for the TAF tools: taf dev src/app.js, taf start src/app.js
import { createLibrary, findGames } from './taf/library.js';

export default function sci(ui) {
  const games = findGames(process.env.SCI_GAMES ?? 'games');
  return createLibrary({ games, saves: process.env.SCI_SAVES ?? 'saves' })(ui);
}
