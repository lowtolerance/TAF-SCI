import { Resources } from '/src/sci/resources.js';
import { adventure } from '/fixtures/adventure.js';
import { Screen } from '@lowtolerance/taf/term/screen';
import { createPageAudio } from '/audio/web/page.js';
import { createPlayer } from '/src/taf/player.js';
import { agiFixture } from '/src/agi/fixture.js';
import { createCanvasOutput } from '/src/taf/canvas.js';
import { sciBank } from '/src/taf/audio.js';

globalThis.setImmediate ??= fn => setTimeout(fn, 0);
const $ = selector => document.querySelector(selector);
const canvas = $('canvas'), status = $('#status'), pause = $('#pause'), sound = $('#sound');
const control = name => ({ name, ctrl: true });
let active, loading = false, pressed;
const send = key => active?.send(key);
function paused(value) {
  pause.textContent = value ? 'Resume' : 'Pause';
  pause.setAttribute('aria-pressed', String(value));
  canvas.style.opacity = value ? '.45' : '1';
}

async function launch(files, label, dialect = 'auto') {
  if (loading) return;
  loading = true;
  try {
    if (active) { active.exit(); await active.done; }
    const graphics = createCanvasOutput(canvas);
    const bank = sciBank([{ files, dialect }]), audio = bank && createPageAudio({ bank });
    const queue = [];
    let wake;
    const ui = {
      cols: 80, rows: 25, screen: new Screen(80, 25), services: { graphics, audio: audio?.service },
      get inputPending() { return !!queue.length; },
      flush() {},
      key(_ms, signal) {
        if (queue.length) return queue.shift();
        return new Promise(resolve => {
          const stop = () => wake(null);
          wake = key => { signal.removeEventListener('abort', stop); wake = null; resolve(key); };
          signal.addEventListener('abort', stop, { once: true });
        });
      },
    };
    const game = active = {
      audio, send(key) {
        if (wake) wake(key);
        else if (key.action === 'move' && queue.at(-1)?.action === 'move') queue[queue.length - 1] = key;
        else if (queue.length < 128) queue.push(key);
      },
      exit() { queue.length = 0; this.send(control('x')); },
    };
    pressed = null;
    paused(false);
    sound.disabled = !bank?.ids.length;
    sound.textContent = sound.disabled ? 'Silent' : 'Enable sound';
    status.textContent = label;
    canvas.focus();
    game.done = createPlayer({ files, dialect, onPause: paused })(ui)
      .then(result => { status.textContent = result.error?.message ?? 'Game ended'; })
      .catch(error => { status.textContent = error.message; })
      .finally(() => { active = undefined; audio?.close(); sound.disabled = true; });
    game.point = graphics.point;
  } catch (error) { status.textContent = error.message; }
  finally { loading = false; }
}

$('#demo').onclick = () => launch(agiFixture(), 'AGI v2 • Lock Room');
const formats = { sci0: 'SCI0', sci01: 'SCI01', sci1: 'SCI1', sci11: 'SCI1.1' };
$('#harbor').onclick = () => {
  const choice = $('#dialect').value;
  const dialect = ['sci01', 'sci1'].includes(choice) ? choice : 'sci11';
  launch(adventure(dialect), formats[dialect] + ' • Starlight', dialect);
};
$('#open').onclick = () => $('#files').click();
$('#files').onchange = async event => {
  const selected = [...event.target.files];
  event.target.value = '';
  if (!selected.length) return;
  if (selected.length > 4096 || selected.reduce((n, f) => n + f.size, 0) > 64 * 1024 * 1024) {
    status.textContent = 'Select one game up to 64 MiB'; return;
  }
  try {
    const files = new Map();
    for (const file of selected) files.set(file.name.toLowerCase(), new Uint8Array(await file.arrayBuffer()));
    if (files.has('resource.map')) {
      const { dialect } = new Resources(files, { dialect: $('#dialect').value });
      await launch(files, formats[dialect], dialect);
    } else await launch(files, 'AGI v2');
  } catch (error) { status.textContent = error.message; }
};
pause.onclick = () => { send(control('p')); canvas.focus(); };
sound.onclick = async () => {
  const game = active;
  if (!game?.audio) return;
  if (!game.audio.running) {
    if (!await game.audio.start()) { if (active === game) sound.textContent = 'Retry audio'; return; }
  } else game.audio.service.mute(!game.audio.service.muted);
  if (active === game) sound.textContent = game.audio.service.muted ? 'Unmute' : 'Mute';
  canvas.focus();
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden && active) {
    if (pause.getAttribute('aria-pressed') !== 'true') send(control('p'));
    if (!sound.disabled) sound.textContent = 'Enable sound';
  }
});
for (const button of document.querySelectorAll('[data-key]')) button.onclick = () => {
  send({ name: button.dataset.key }); canvas.focus();
};
$('form').onsubmit = event => {
  event.preventDefault();
  const field = $('form input');
  for (const ch of field.value) send({ name: 'char', ch });
  field.value = '';
  send({ name: 'enter' });
  canvas.focus();
};
canvas.onkeydown = event => {
  if (event.altKey || event.metaKey || ['Control','Alt','Shift','Tab'].includes(event.key)) return;
  event.preventDefault();
  if (event.repeat && (event.key.startsWith('Arrow') || event.ctrlKey)) return;
  const name = event.key.replace(/^Arrow/, '').toLowerCase();
  send(event.key.length === 1 && !event.ctrlKey ? { name: 'char', ch: event.key } : { name, ctrl: event.ctrlKey });
};
canvas.oncontextmenu = event => event.preventDefault();
function pixel(event, action) {
  const at = active?.point?.(event.clientX, event.clientY);
  if (at) send({ name: 'pixel', ...at, action });
}
canvas.onpointerdown = event => {
  if (!event.isPrimary || ![0, 2].includes(event.button)) return;
  canvas.focus();
  canvas.setPointerCapture(event.pointerId);
  pressed = { id: event.pointerId, time: event.timeStamp, x: event.clientX, y: event.clientY };
};
canvas.onpointermove = event => {
  if (!event.isPrimary) return;
  if (pressed && Math.hypot(pressed.x - event.clientX, pressed.y - event.clientY) > 8) pressed = null;
  pixel(event, 'move');
};
canvas.onpointercancel = () => { pressed = null; };
canvas.onpointerup = event => {
  if (pressed?.id !== event.pointerId) return;
  pixel(event, event.button === 2 || event.shiftKey ||
    event.pointerType === 'touch' && event.timeStamp - pressed.time >= 500 ? 'right' : 'click');
  pressed = null;
};
$('#demo').click();
