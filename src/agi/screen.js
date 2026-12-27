import { font } from './font.js';
import { stamp, priorityAt, paint } from './art.js';

function line(surface, row, col, text, fg, bg) {
  if (row >= 25 || col >= 40) return;
  const chars = text.replace(/[^ -~]/g, ' ').slice(0, 40 - col);
  surface.fill({ x: col * 8, y: row * 8, w: chars.length * 8, h: 8 }, bg);
  surface.text(chars, col * 8, row * 8, font, fg);
}

function dialog(surface, box) {
  let text = box.text;
  if (box.kind === 'menu') text = 'Arrows select, Enter chooses\n' + box.items[box.index].label;
  if (box.value != null) text += '\n' + box.value + '_';
  const lines = [];
  for (let part of text.split('\n')) {
    while (part.length > 32 && lines.length < 19) {
      const end = part.lastIndexOf(' ', 32);
      lines.push(part.slice(0, end > 0 ? end : 32));
      part = part.slice(end > 0 ? end + 1 : 32);
    }
    if (lines.length >= 19) break;
    lines.push(part);
  }
  const y = Math.floor((25 - lines.length) / 2);
  if (box.cel) {
    const { w, h, px, clear } = box.cel;
    const pixels = new Uint8Array(2 * w * h);
    for (let i = 0; i < px.length; i++) pixels[2 * i] = pixels[2 * i + 1] = px[i];
    surface.cel({ w: 2 * w, h, px: pixels, clear }, 160 - w, Math.max(0, (y - 2) * 8 - h), -1);
  }
  surface.fill({ x: 16, y: (y - 2) * 8, w: 288, h: (lines.length + 4) * 8 }, 15);
  surface.frame({ x: 20, y: (y - 2) * 8 + 4, w: 280, h: (lines.length + 3) * 8 }, 4);
  lines.forEach((s, i) => line(surface, y + i, 4, s, 0, 15));
}

export function compose(vm) {
  const { surface: s, v, f } = vm;
  s.caret = null;
  s.fill({ x: 0, y: 0, w: 320, h: 200 }, 0);
  if (!vm.textOnly) {
    const picture = { vis: vm.picture.vis.slice(), pri: vm.picture.pri };
    const priority = o => o.priority ?? priorityAt(o.y);
    const actors = vm.objects.filter(o => o.draw).sort((a, b) => priority(a) - priority(b) || a.y - b.y);
    for (const o of actors) stamp(picture, vm.cel(o), o.x, o.y, priority(o));
    paint(s, picture, vm.top * 8);
  }
  if (vm.status)
    line(s, vm.statusRow, 0, (' Score: ' + v[3] + ' of ' + v[7]).padEnd(28) + (f[9] ? 'Sound: on   ' : 'Sound: off  '), 0, 15);
  for (const { row, col, text, fg, bg } of vm.lines.values()) line(s, row, col, text, fg, bg);
  if (vm.accept && vm.inputRow < 25) {
    const prompt = (vm.strings[0] + vm.command).slice(-39);
    line(s, vm.inputRow, 0, prompt + '_', 15, 0);
  }
  if (vm.dialog) dialog(s, vm.dialog);
}
