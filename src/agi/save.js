// One TAF-format checkpoint per game folder and caller. Save the two planes,
// never the temporary sprite composition or the interpreter call stack.
const slot = 'agi-v2.sav';
const scalar = ['player', 'horizon', 'top', 'statusRow', 'inputRow', 'fg', 'bg', 'status', 'textOnly', 'accept', 'menu'];
const valid = ok => { if (!ok) throw new Error('Invalid AGI checkpoint'); };
const vector = (v, n) => Array.isArray(v) && v.length === n;
const value = (v, limit = 255) => Number.isInteger(v) && v >= 0 && v <= limit;
const text = v => typeof v === 'string' && v.length <= 1024;
const numbers = (v, n, limit) => vector(v, n) && v.every(x => value(x, limit));
const maxBytes = 1024 * 1024;
export function save(vm) {
  const checkpoint = {
    format: 'TAF AGI 1', title: vm.title, elapsed: vm.clock.now() - vm.start,
    v: [...vm.v], f: [...vm.f], scan: [...vm.scan], rooms: [...vm.rooms], objects: vm.objects,
    vis: [...vm.picture.vis], pri: [...vm.picture.pri], block: vm.block, lines: [...vm.lines],
    bindings: [...vm.bindings], strings: vm.strings, disabled: [...vm.disabled], menus: vm.menus,
  };
  if (vm.sound) checkpoint.f[vm.sound.flag] = 1;
  for (const key of scalar) checkpoint[key] = vm[key];
  const data = JSON.stringify(checkpoint);
  valid(data.length <= maxBytes);
  vm.storage.write(slot, data);
}

export function restore(vm) {
  const data = vm.storage.read(slot);
  if (!data) return false;
  valid(typeof data === 'string' && data.length <= maxBytes);
  const state = JSON.parse(data);
  valid(state.format === 'TAF AGI 1' && state.title === vm.title && Number.isFinite(state.elapsed));
  for (const key of ['v', 'f', 'rooms']) valid(numbers(state[key], 256, 255));
  valid(numbers(state.scan, 256, 65535));
  valid(numbers(state.vis, 160 * 168, 15) && numbers(state.pri, 160 * 168, 15));
  valid(state.block == null || numbers(state.block, 4, 255));
  valid(vector(state.strings, 256) && state.strings.every(text));
  valid(vector(state.objects, 256));
  for (const obj of state.objects) {
    valid(value(obj.view) && value(obj.loop) && value(obj.cel) && value(obj.dir, 8));
    valid(Number.isInteger(obj.x) && Number.isInteger(obj.y));
    for (const [key, field] of Object.entries(obj)) {
      if (key === 'target' && field) valid(Object.values(field).every(i => Number.isFinite(i) || typeof i === 'boolean'));
      else valid(field == null || Number.isFinite(field) || typeof field === 'boolean');
    }
    if (obj.draw) vm.cel(obj);
  }
  valid(state.lines.length <= 1000 && state.lines.every(([id, l]) =>
    value(id, 999) && value(l.row, 24) && value(l.col, 39) && value(l.fg, 15) && value(l.bg, 15) && text(l.text)));
  valid(state.bindings.length <= 256 && state.bindings.every(([k, n]) => value(k, 65535) && value(n)));
  valid(state.menus.length <= 256 && state.menus.every(m => value(m.id) && text(m.label)));
  valid(state.disabled.length <= 256 && state.disabled.every(n => value(n)));
  for (const key of scalar) {
    const item = state[key];
    valid(item == null || typeof item === 'boolean' || value(item) || (key === 'menu' && text(item)));
  }
  // Validate before replacing the current session.
  for (const key of ['v', 'f', 'rooms', 'scan']) vm[key].set(state[key]);
  for (const key of [...scalar, 'objects', 'block', 'strings', 'menus']) vm[key] = state[key];
  vm.picture.vis.set(state.vis); vm.picture.pri.set(state.pri);
  vm.lines = new Map(state.lines); vm.bindings = new Map(state.bindings); vm.disabled = new Set(state.disabled);
  vm.sound = vm.songs.top = null; vm.songs.songs.clear();
  vm.f[2] = vm.f[4] = vm.f[5] = 0; vm.f[12] = 1;
  vm.keys.length = vm.stack.length = 0; vm.command = vm.last = '';
  vm.next = vm.clock.now(); vm.start = vm.next - state.elapsed;
  return true;
}
