// SCI01+ SOUND directories contain alternative arrangements for different
// devices. A device's channels have independent delta times and MIDI running
// status. Present one merged stream to both the script clock and the TAF host.
const u16 = (b, i) => b[i] | b[i + 1] << 8;
const cache = new WeakMap();

function tracks(data) {
  const choices = [];
  let p = 0;
  while (p < data.length && data[p] !== 255) {
    const device = data[p++], parts = [];
    while (p < data.length && data[p] !== 255) {
      if (p + 6 > data.length) return [];
      const start = u16(data, p + 2), length = u16(data, p + 4);
      p += 6;
      // A priority descriptor has no event stream. FE is a sampled effect.
      if (device === 0xf0 || length < 2 || start + length > data.length || data[start] === 0xfe) continue;
      parts.push(data.subarray(start, start + length));
    }
    if (parts.length) choices.push({ device, parts });
    p++;
  }
  if (p >= data.length) return [];
  // Prefer the FM arrangement. General MIDI and MT-32 can still provide
  // script cues when the game has no track for the local synthesizer.
  const order = [0, 4, 7, 12];
  const rank = id => order.includes(id) ? order.indexOf(id) : order.length;
  return choices.sort((a, b) => rank(a.device) - rank(b.device));
}

function collect(part, events) {
  let at = 2, tick = 0, status = 0;
  while (at < part.length) {
    while (part[at] === 0xf8) { tick += 240; at++; }
    if (at >= part.length) break;
    tick += part[at++];
    if (part[at] & 128) status = part[at++];
    if (status === 0xfc) return tick;
    if (status === 0xf0) {
      const end = part.indexOf(0xf7, at);
      if (end < 0) return -1;
      at = end + 1;
      status = 0;
      continue;
    }
    if (status < 128 || status >= 0xf0) return -1;
    const n = status >= 0xc0 && status < 0xe0 ? 1 : 2;
    if (at + n > part.length || part[at] >= 128 || (n === 2 && part[at + 1] >= 128)) return -1;
    events.push({ tick, status, a: part[at], b: n === 2 ? part[at + 1] : undefined });
    at += n;
  }
  return tick;
}

function merge(parts) {
  const bytes = new Array(33).fill(0), events = [];
  let last = 0, end = 0, size = 0;
  for (const part of parts) {
    // Bound work even if a damaged directory points to one channel many times.
    size += part.length;
    if (size > 65535) return null;
    const channel = part[0] & 15;
    bytes[1 + channel * 2] = part[1] & 15;
    bytes[2 + channel * 2] = 4;
    const ticks = collect(part, events);
    if (ticks < 0) return null;
    end = Math.max(end, ticks);
  }
  const delay = tick => {
    while (tick - last >= 240) { bytes.push(0xf8); last += 240; }
    bytes.push(tick - last);
    last = tick;
  };
  for (const { tick, status, a, b } of events.sort((a, b) => a.tick - b.tick)) {
    delay(tick);
    bytes.push(status, a);
    if (b !== undefined) bytes.push(b);
  }
  delay(end);
  bytes.push(0xfc);
  return Uint8Array.from(bytes);
}

export function songData(resources, number) {
  const data = resources.get('sound', number);
  if (!data || !resources.dialect || resources.dialect === 'sci0') return data ?? null;
  if (cache.has(data)) return cache.get(data);
  let result = null;
  for (const track of tracks(data)) {
    result = merge(track.parts);
    if (result) break;
  }
  cache.set(data, result);
  return result;
}
