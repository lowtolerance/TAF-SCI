// Fetch Betrayed Alliance: Book 1, a free fan-made SCI0 game, from its author's own repository.
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';

const dir = 'games/betrayed-alliance';
if (existsSync(dir)) console.log(dir + ' is already here.');
else {
  execFileSync('git', ['clone', '--depth', '1', 'https://github.com/Slattstudio/BetrayedAllianceBook1.git', dir], { stdio: 'inherit' });
  // This game's fonts draw a decorated A and B in place of # and $.
  writeFileSync(dir + '/taf-sci.json', JSON.stringify({ name: 'Betrayed Alliance: Book 1', glyphs: { '#': 'A', $: 'B' } }, null, 2) + '\n');
  console.log('\nReady. Betrayed Alliance is by Ryan Slattery: https://slattstudio.com/betrayed-alliance/\nPlay it with: npm start');
}
