// Recording is opt-in. Commands may contain private text. Nothing is persisted
// or transmitted by this module. Events are ordered *after* the named tick.
const limit = 65536;
export function createRecording({ seed = Math.floor(Math.random() * 2 ** 32), epoch = Date.now() } = {}) {
  return { version: 1, seed, epoch, events: [], ticks: 0 };
}

function valid([tick, type, a, b]) {
  return Number.isSafeInteger(tick) && tick >= 0 && Number.isInteger(a) && Number.isInteger(b) &&
    (type === 'key' ? a > 0 && a < 65536 && b >= 0 && b <= 15 :
      ['move','click','right','pointer','hide'].includes(type) && a >= 0 && a < 320 && b >= 0 && b < 200);
}

export function timeline(record, replay) {
  if (record && replay) throw TypeError('Choose either recording or replay');
  const data = record ?? replay;
  if (!data) return {};
  if (data.pointer !== undefined && typeof data.pointer !== 'boolean' ||
      data.version !== 1 || !Number.isSafeInteger(data.epoch) || !Number.isFinite(new Date(data.epoch).getTime()) ||
      !Number.isSafeInteger(data.ticks) || data.ticks < 0 || data.seed !== (data.seed >>> 0) ||
      !Array.isArray(data.events) || data.events.length > limit || data.truncated ||
      record && (record.events.length || record.ticks)) throw TypeError('Invalid or incomplete game recording');
  let state = data.seed, next = 0, previous = 0;
  const events = data.events.map(event => {
    if (!Array.isArray(event) || event.length !== 4 || !valid(event) ||
        event[0] < previous || event[0] > data.ticks) throw TypeError('Invalid game event');
    previous = event[0];
    return event.slice();
  });
  return {
    epoch: data.epoch,
    random() { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; },
    append(...event) {
      if (!record) return;
      if (record.events.length < limit) record.events.push(event);
      else record.truncated = true;
    },
    after(tick, dispatch) {
      if (record) record.ticks = tick;
      while (events[next]?.[0] === tick) {
        const [, type, a, b] = events[next++];
        dispatch(type, a, b);
      }
    },
  };
}
