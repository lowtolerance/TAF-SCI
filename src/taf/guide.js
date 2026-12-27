// Cell-mode guidance stays outside the game image. A game owns F1, Escape,
// printable text and its own menus while running.
export const fits = ({ cols, rows }) => cols >= 40 && rows >= 15;
export const leave = key => key?.name === 'f12' || (key?.ctrl && key.name === 'x');

export function resizeNotice(screen, library = false) {
  screen.clear();
  screen.hideCursor();
  const wide = screen.cols >= 20;
  const lines = [
    wide ? 'Minimum 40x15' : '40x15',
    library ? 'Q quit' : wide ? 'F12 or Ctrl+X leave' : '^X exit',
    wide ? '80x25 recommended' : 'Try 80x25',
  ];
  lines.slice(0, screen.rows).forEach((line, index) =>
    screen.put(0, index, line.slice(0, screen.cols), { fg: index ? 15 : 14, bg: 0 }));
}

export function hint(screen, pointer) {
  const long = pointer ? 'POINTER   Arrows move   Enter click   / right' : 'TYPE   Arrows walk   Enter sends   Esc menu';
  const keys = '   F11/Ctrl+O switch   F12/Ctrl+X leave';
  const short = pointer ? 'POINTER  Enter click  / right' : 'TYPE  Arrows walk  Enter sends';
  const modes = (pointer ? 'POINTER' : 'TYPE') + '  F11/Ctrl+O  F12/Ctrl+X leave';
  const text = [long + keys, short + keys, modes].find(line => line.length < screen.cols);
  screen.put(0, screen.rows - 1, text.padEnd(screen.cols - 1), { fg: 14, bg: 0 });
}

export const help = [
  'SCI0 + AGI   /   KEYBOARD',
  '40x15 minimum. Try 80x25 or larger.',
  'Type a command. Enter sends it.',
  'Tap arrows to start and stop walking.',
  'Esc opens the game menu.',
  'F11 or Ctrl+O switches pointer mode.',
  'Arrows move the pointer. Enter clicks.',
  '/ clicks the right button.',
  'Ctrl+B blocks. Ctrl+P pause/resume.',
  'F12 or Ctrl+X leaves the game.',
  'Save inside the game before leaving.',
  'Enter or Esc returns to the library.',
];
