// Original dusk harbor, encoded as SCI01 EGA, SCI1 VGA or SCI1.1 VGA resources.
// Palette 0..15 stays free for the terminal UI and 240..254 for script effects.
const word = n => [n & 255, n >> 8 & 255];
const dword = n => [...word(n), ...word(n >> 16)];
const bands = Array.from({ length: 14 }, (_, i) => 42 + 10 * i);
const xy = (x, y) => [(x >> 8) << 4, x & 255, y];

function gradient(start, end, n) {
  return Array.from({ length: n }, (_, i) => start.map((v, j) => Math.round(v + (end[j] - v) * i / n)));
}

const colors = [
  ...gradient([19, 22, 69], [128, 78, 150], 24), ...gradient([128, 78, 150], [250, 127, 111], 24),
  ...gradient([250, 127, 111], [255, 216, 132], 16),
  ...gradient([229, 120, 128], [77, 71, 150], 16), ...gradient([77, 71, 150], [13, 23, 65], 40),
  [13, 12, 39], [27, 24, 62], [51, 40, 90], [85, 55, 113], [140, 69, 116], [198, 87, 115],
  [232, 167, 145], [255, 219, 161], [255, 246, 201], [228, 56, 72], [245, 105, 79], [130, 42, 70],
  [52, 41, 68], [102, 64, 79], [183, 96, 80], [241, 166, 90],
];

function ega(c) {
  if (c < 16 || c === 255) return c;
  if (c < 80) return [1, 1, 9, 5, 13, 12, 12, 14][(c - 16) >> 3];
  if (c < 136) return [13, 9, 9, 3, 3, 1, 1][(c - 80) >> 3];
  return [0, 0, 1, 5, 4, 12, 7, 14, 15, 4, 12, 5, 8, 6, 12, 14][c - 136];
}

function palette(extended) {
  if (extended) {
    const header = new Uint8Array(37);
    header[0] = 14;
    header[10] = 1;
    header.set(word(colors.length * 3 + 22), 13);
    header.set([57, 57, 57], 15); // global PAL 999
    header[25] = 16;
    header[29] = colors.length;
    header[31] = 3;
    header[32] = 1;
    return new Uint8Array([...header, ...colors.flat()]);
  }
  const full = new Uint8Array(1284);
  for (let i = 0; i < 256; i++) full[i] = i;
  colors.forEach((rgb, i) => full.set([1, ...rgb], 260 + (16 + i) * 4));
  return full;
}

function canvas(w, h) {
  const px = new Uint8Array(w * h).fill(255);
  const stripe = (x, y, length, color) => {
    if (x < w && y >= 0 && y < h && length > 0 && x + length > 0)
      px.fill(color, w * y + Math.max(0, x), w * y + Math.min(w, x + length));
  };
  const rect = (x, y, width, height, color) => {
    for (let j = y; j < y + height; j++) stripe(x, j, width, color);
  };
  return { w, h, px, rect, stripe };
}

function harbor() {
  const image = canvas(320, 190), { stripe, rect } = image;
  let seed = 217;
  const rand = n => ((seed = seed * 16807 % 2147483647) % n);
  for (let y = 0; y < 99; y++) stripe(0, y, 320, 16 + Math.floor(y * 64 / 99));
  for (let i = 0; i < 47; i++) stripe(rand(320), rand(43), 1, i % 4 ? 142 : 144);
  for (let y = -19; y <= 19; y++) {
    const r = Math.floor(Math.sqrt(375 - y * y));
    stripe(201 - r, 74 + y, 2 * r + 1, y > 6 ? 143 : 144);
  }
  for (const [x, y, c] of [[16, 36, 47], [240, 52, 58], [96, 60, 62], [185, 82, 73], [285, 26, 39]])
    for (let i = 0; i < 15; i++) stripe(x - 46 + rand(86), y + rand(5), 2 + rand(38), c + rand(4));
  for (const [x, y] of [[125, 43], [146, 38], [160, 48], [153, 54]]) {
    stripe(x - 4, y - 1, 2, 138); stripe(x + 2, y - 1, 2, 138);
    stripe(x - 2, y, 4, 138); stripe(x - 1, y + 1, 2, 138);
  }

  for (let y = 99; y < 190; y++) {
    const c = 80 + Math.floor((y - 99) * 52 / 91);
    stripe(0, y, 320, c);
    for (let i = 0; i < 18; i++) stripe(rand(320), y, 1 + rand(19), c + rand(7) - 3);
    const spread = 9 + (y - 87 >> 2);
    for (let i = 0; i < 3; i++) stripe(196 + rand(spread * 2) - spread, y, 2 + rand(12), rand(145 - c) < 12 ? 144 : 68 + rand(12));
  }
  // Three successively darker headlands.
  const ridge = (color, points) => {
    for (let i = 1; i < points.length; i++) {
      const [left, a] = points[i - 1], [right, b] = points[i];
      for (let x = left; x < right; x++) {
        const y = Math.round(a + (b - a) * (x - left) / (right - left)) + rand(2);
        rect(x, y, 1, 99 - y, color);
      }
    }
  };
  ridge(141, [[0, 57], [49, 79], [74, 65], [113, 90], [145, 80], [184, 98], [220, 97], [288, 61], [320, 70]]);
  ridge(139, [[0, 72], [88, 80], [114, 95], [155, 96], [183, 99], [233, 99], [303, 72], [320, 78]]);
  ridge(138, [[0, 65], [67, 78], [111, 99], [260, 99], [320, 78]]);
  for (let i = 0; i < 45; i++) {
    const x = rand(47) + (i % 2 ? 0 : 273), y = (x < 47 ? 66 + (x >> 2) : 83 + (320 - x >> 2));
    const h = 4 + rand(20);
    for (let j = 0; j < h; j++) stripe(x - (j >> 2), y - h + j, 1 + (j >> 2) * 2, 137);
    rect(x, y, 2, 99 - y, 137);
  }
  // Lighthouse and its lamp.
  for (let y = 0; y < 32; y++) {
    const x = 54 - (y >> 3);
    stripe(x, 48 + y, 116 - 2 * x, 137);
    stripe(x + 2, 48 + y, 60 - x, y < 5 || y > 13 && y < 21 ? 145 : 142);
    stripe(62, 48 + y, 53 - x, 143);
  }
  rect(56, 57, 2, 4, 137); rect(56, 72, 3, 7, 137);
  rect(52, 47, 12, 2, 136); rect(54, 41, 8, 6, 136); rect(55, 42, 6, 5, 151); rect(57, 42, 3, 5, 144);
  for (let j = 0; j < 5; j++) stripe(57 - j, 37 + j, 2 + j * 2, 136);
  rect(57, 33, 1, 5, 136);
  // Timber jetty.
  rect(254, 155, 66, 6, 136); stripe(254, 154, 66, 150);
  for (let x = 257; x < 320; x += 24) {
    rect(x, 145, 7, 32, 136); rect(x, 146, 2, 13, 149);
    stripe(x, 145, 7, 151); stripe(x, 151, 7, 148); stripe(x, 153, 7, 148);
    for (let y = 177; y < 190; y += 2) stripe(x - 4 + rand(8), y, rand(16), 137);
  }
  return image;
}

function boat() {
  const image = canvas(42, 33), { stripe, rect } = image;
  rect(19, 0, 1, 29, 136);
  for (let j = 0; j < 4; j++) stripe(20, j, 9 - j * 2, 145);
  for (let j = 0; j < 21; j++) {
    const width = 1 + Math.floor(15 * j / 20);
    stripe(18 - width, j + 5, width, j < 14 ? 144 : j < 18 ? 145 : 143);
    if (j >= 4) stripe(21, j + 5, width - 2, j < 17 ? 143 : 142);
  }
  stripe(0, 27, 42, 151);
  for (let j = 0; j < 5; j++) stripe(j + 1, 28 + j, 39 - j * 3, j === 3 ? 145 : 136);
  for (let x = 6; x < 34; x += 5) stripe(x, 29, 2, 142);
  return image;
}

// Emit runs only. The decoder tests also cover literal spans and raw cels.
function pack({ px }, vga, extended) {
  const ops = [], data = [];
  for (let i = 0; i < px.length;) {
    const c = px[i];
    let n = 1;
    while (px[i + n] === c && n < (vga ? 63 : 15)) n++;
    if (!vga) ops.push(n << 4 | (c === 255 ? 2 : ega(c)));
    else if (c === 255) ops.push(192 | n);
    else {
      ops.push(128 | n);
      (extended ? data : ops).push(c);
    }
    i += n;
  }
  return { ops, data };
}

function cel(image, vga, at, picture) {
  const { ops, data } = pack(image, vga, !!at);
  const size = [...word(image.w), ...word(image.h)];
  if (!at) return [...size, 0, 0, vga ? 255 : 2, ...(picture || vga ? [0] : []), ...ops];
  const total = ops.length + data.length;
  const extra = picture ? [...dword(0), 1, 4, ...dword(total)] : [];
  const offset = at + 32 + extra.length;
  return [...size, 0, 0, 0, 0, 255, 10, 0, 0, ...dword(total), ...dword(ops.length),
    ...dword(picture ? offset + total : 0), ...dword(offset), ...dword(offset + ops.length), ...extra, ...ops, ...data];
}

export function vgaFixture(dialect) {
  const vga = dialect !== 'sci01', extended = dialect === 'sci11', pal = palette(extended);
  const sprite = cel(boat(), vga, extended ? 32 : 0, false);
  const vectors = [0xf1, 0xfb, 2, 0xf6, ...xy(0, 98), ...xy(319, 98),
    0xfb, 4, 0xf2, 15, 0xf6, ...xy(254, 154), ...xy(319, 154), ...xy(319, 160), ...xy(254, 160), ...xy(254, 154),
    0xf8, ...xy(270, 157), 0xff];
  let view, pic;
  if (extended) {
    view = [14, 0, 1, 0, 1, 0, 1, 0, ...dword(0), 16, 32, 0, 0,
      255, 0, 1, 0, ...dword(0), ...dword(0), ...dword(32), ...sprite];
    const header = new Uint8Array(72), bitmap = cel(harbor(), true, header.length, true);
    const colorsAt = header.length + bitmap.length;
    header.set([38, 0, 16, 14, 1, 0, ...word(160), ...word(98), ...word(45)]);
    header.set(dword(vectors.length), 12);
    header.set(dword(colorsAt + pal.length), 16);
    header.set(dword(colorsAt), 28);
    header.set(dword(header.length), 32);
    header.set(bands.flatMap(word), 40);
    pic = [...header, ...bitmap, ...pal, ...vectors];
  } else {
    view = [1, vga ? 128 : 0, 0, 0, 0, 0, 0, 0, 10, 0, 1, 0, 0, 0, 16, 0, ...sprite];
    const bitmap = cel(harbor(), vga, 0, true);
    pic = [...(vga ? [254, 2, ...pal] : []), 254, vga ? 4 : 8, ...bands,
      254, vga ? 1 : 7, ...xy(0, 0), ...word(bitmap.length), ...bitmap, ...vectors];
  }
  const records = [['pic', 1, new Uint8Array(pic)], ['view', 1, new Uint8Array(view)]];
  if (vga) records.push(['palette', 999, pal]);
  return records;
}
