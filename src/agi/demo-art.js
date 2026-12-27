// Original 160x168 EGA backdrops. The helpers emit only standard AGI v2 PIC
// commands (set ink, absolute line, X corner). All drawing runs in the VM.
function picture() {
  const bytes = [];
  let ink, seed = 461;
  const random = n => ((seed = (seed * 16807) % 2147483647) % n);
  function color(c) {
    if (c !== ink) bytes.push(240, ink = c);
  }
  function line(c, ...xy) {
    color(c);
    bytes.push(246, ...xy);
  }
  function box(c, x, y, r, b) {
    x = Math.max(0, x); r = Math.min(159, r);
    y = Math.max(0, y); b = Math.min(167, b);
    if (x > r || y > b) return;
    color(c);
    // Alternate left and right to fill each row with a single corner command.
    bytes.push(245, x, y, r);
    for (let i = y + 1; i <= b; i++) bytes.push(i, (i - y) & 1 ? x : r);
  }
  function ellipse(c, x, y, w, h) {
    for (let i = -h; i <= h; i++) {
      const span = Math.round(w * Math.sqrt(1 - (i / h) ** 2));
      box(c, x - span, y + i, x + span, y + i);
    }
  }
  return { random, line, box, ellipse, finish: () => [...bytes, 255] };
}

function dungeon() {
  const { random, line, box, ellipse, finish } = picture();
  // Deep mortar and staggered stone courses. Light skims the uneven faces.
  box(0, 0, 0, 159, 167);
  for (let row = 0; row < 9; row++) {
    const y = 6 + 11 * row;
    for (let x = row % 2 ? -6 : 1; x < 160; x += 14) {
      const warm = Math.abs(y - 52) < 24 && (Math.abs(x - 77) < 12 || Math.abs(x - 133) < 11);
      const cold = x > 10 && x < 55 && y < 86;
      box(warm ? 4 : cold && random(4) ? 1 : 8, x, y, x + 12, y + 9);
      box(warm ? 6 : cold ? 8 : 0, x + 1, y, x + 10, y);
      box(0, x + 12, y + 6, x + 12, y + 9);
      const dx = x + random(9);
      box(warm ? 6 : cold ? 9 : 0, dx, y + 2, dx + 1, y + 2);
      if (random(3)) box(0, x, y + 8, x + 3 + random(7), y + 9);
    }
  }

  // A low vanishing point for the flagstones. Pools of reflected light
  // alternate with cold shadow along the edges of the room.
  const rows = [104, 110, 118, 129, 143, 160, 168];
  for (let i = 0; i + 1 < rows.length; i++) {
    const start = rows[i], end = rows[i + 1];
    for (let y = start; y < end - 1; y++) {
      const w = 16 + (y - 104) * .48;
      for (let j = -7; j <= 6; j++) {
        const x = Math.round(80 + (j - i % 2 / 2) * w), r = Math.round(80 + (j + 1 - i % 2 / 2) * w) - 2;
        const mid = (x + r) / 2;
        const warm = mid >= 83 && mid < 134 && i <= 2;
        const c = warm ? 6 : mid < 30 || mid > 145 || i >= 5 ? 0 : i % 2 && mid < 70 ? 1 : 8;
        box(c, x, y, r, y);
        if (y === start) box(warm ? 12 : mid < 75 ? 9 : 7, x + 2, y, r - 3, y);
      }
    }
  }
  for (let i = 0; i < 110; i++) {
    const y = 105 + random(60), x = 6 + random(145);
    box(x > 84 && x < 125 && y < 127 ? 4 : 0, x, y, x + random(4), y);
  }

  // Arches in perspective-correct EGA proportions.
  function arch(c, cx, y, w, bottom) {
    const h = Math.round(1.65 * w);
    for (let dx = -w; dx <= w; dx++) {
      const top = y - Math.round(h * Math.sqrt(1 - (dx / w) ** 2));
      line(c, cx + dx, top, cx + dx, bottom);
    }
  }
  // A barred window and its cool, raking moonlight.
  arch(0, 35, 34, 15, 68);
  arch(8, 35, 35, 13, 64);
  arch(0, 35, 35, 12, 62);
  arch(9, 35, 36, 10, 60);
  box(3, 25, 44, 45, 60);
  ellipse(11, 38, 32, 5, 8);
  ellipse(15, 38, 32, 4, 7);
  box(11, 25, 42, 45, 43);
  line(1, 25, 51, 31, 46, 36, 53, 42, 48, 45, 51);
  for (let x = 25; x <= 45; x++) line(1, x, 55 - random(5), x, 60);
  for (let x = 28; x <= 43; x += 5) {
    line(0, x, 26, x, 60);
    line(1, x + 1, 27, x + 1, 60);
  }
  box(0, 23, 38, 46, 40);
  box(7, 22, 61, 48, 63); box(9, 22, 64, 47, 65);
  for (let i = 0; i < 4; i++) {
    const x = 27 + i * 5;
    for (let y = 67; y <= 123; y += 2) {
      const dx = Math.floor((y - 67) * .53);
      if (y % 4) box(9, x + dx, y, x + dx + 1, y);
    }
    box(9, x + 30, 123, x + 33, 123);
    box(11, x + 31, 124, x + 32, 124);
    box(9, x + 32, 125, x + 34, 125);
  }
  box(0, 4, 88, 20, 105);

  // Carved arch and wedge-shaped keystones.
  arch(0, 112, 58, 21, 106);
  arch(7, 112, 58, 19, 104);
  arch(8, 112, 59, 18, 104);
  for (let i = 0; i <= 10; i++) {
    const theta = i * Math.PI / 10;
    line(0, 112 + Math.round(20 * Math.cos(theta)), 58 - Math.round(33 * Math.sin(theta)),
      112 + Math.round(12 * Math.cos(theta)), 58 - Math.round(19 * Math.sin(theta)));
  }
  for (const x of [93, 126]) for (let y = 58; y < 103; y += 11) {
    box(0, x, y, x + 5, y + 1); box(7, x + 1, y + 2, x + 4, y + 2);
    box(6, x === 93 ? x : x + 5, y + 3, x === 93 ? x : x + 5, y + 8);
  }
  line(0, 109, 25, 110, 38, 114, 38, 115, 25);
  box(7, 110, 24, 114, 29);
  line(15, 110, 24, 114, 24);
  arch(0, 112, 58, 14, 105);
  // Timber door. Draw the planks up to the curved lintel.
  for (let x = 100; x <= 124; x++) {
    const y = 58 - Math.round(20 * Math.sqrt(1 - ((x - 112) / 12) ** 2));
    const tone = [0, 6, 6, 4, 4][(x - 100) % 5];
    line(tone, x, y, x, 104);
    if (tone === 6) line(12, x, y + 4, x, y + 7 + random(10));
    if (tone && random(2)) line(0, x, y + 24, x, y + 31);
  }
  for (const y of [58, 90]) {
    box(0, 109, y, 124, y + 4);
    line(8, 110, y, 124, y);
    box(8, 123, y - 1, 125, y + 5);
    for (const x of [111, 117, 123]) line(7, x, y + 2, x, y + 3);
  }
  box(0, 102, 65, 108, 79);
  ellipse(6, 105, 71, 3, 5);
  ellipse(14, 105, 71, 2, 4);
  line(15, 104, 68, 106, 68);
  box(0, 105, 70, 105, 73);
  line(0, 104, 70, 106, 70);
  box(14, 101, 105, 122, 105);
  box(7, 95, 106, 129, 107); box(0, 94, 108, 130, 109);

  // Tall stone piers cast a heavy foreground shadow.
  for (const x of [2, 56, 149]) {
    box(0, x - 2, 4, x + 11, 111);
    for (let y = 8; y < 101; y += 14) {
      box(8, x, y, x + 8, y + 12);
      box(1, x, y + 3, x + 2, y + 12);
      box(7, x + 2, y, x + 8, y);
      box(x === 149 ? 6 : 9, x + 7, y + 1, x + 8, y + 11);
    }
    for (const y of [12, 98, 104]) {
      box(0, x - 2, y, x + 10, y + 5);
      box(8, x - 1, y, x + 10, y + 3);
      box(7, x, y, x + 8, y);
    }
  }
  // Black iron sconces with white-hot cores.
  for (const x of [82, 141]) {
    ellipse(6, x, 48, 6, 14);
    ellipse(12, x, 49, 4, 10);
    box(0, x - 1, 56, x + 1, 77);
    line(0, x - 5, 55, x, 64, x + 5, 55, x - 5, 55);
    for (let i = 0; i < 5; i++) box(0, x - 5 + i, 56 + i, x + 5 - i, 56 + i);
    line(7, x - 4, 57, x + 3, 57);
    line(6, x + 1, 63, x + 1, 74);
    for (let i = -3; i <= 3; i++) line(14, x + i, 40 + random(6), x + i, 54);
    box(15, x - 1, 47, x + 1, 53);
    line(14, x + 1, 35, x + 1, 39, x - 1, 42);
    line(12, x - 3, 30, x - 3, 32);
    line(14, x + 4, 37, x + 4, 38);
  }

  // Oak barrel and iron bands, half in shadow by the window.
  ellipse(0, 25, 121, 21, 5);
  for (let i = -11; i <= 11; i++) {
    const y = 82 + Math.max(0, Math.abs(i) - 8) * 3;
    line([0, 4, 6, 6][(i + 11) % 4], 24 + i, y, 24 + i, 200 - y);
  }
  for (const y of [89, 107]) {
    box(0, 12, y, 36, y + 4);
    box(8, 14, y + 1, 34, y + 2);
    box(7, 28, y + 1, 31, y + 1);
  }
  ellipse(0, 24, 82, 10, 4); ellipse(6, 24, 82, 9, 3);
  line(0, 17, 81, 31, 81); line(0, 16, 83, 31, 83);
  line(7, 19, 78, 29, 78, 32, 80);
  // Key on a dark stone. The eye, teeth and glint remain distinct at 1x.
  ellipse(0, 94, 115, 10, 3);
  box(14, 90, 111, 99, 112);
  for (const x of [96, 99]) line(14, x, 113, x, 115);
  ellipse(14, 89, 112, 3, 4); ellipse(0, 89, 112, 1, 2);
  line(15, 88, 109, 90, 109);
  line(15, 92, 105, 92, 109); line(15, 91, 107, 93, 107);
  return finish();
}

function dawn() {
  const { random, line, box, ellipse, finish } = picture();
  // Bands of sky behind a rising sun and wind-streaked clouds.
  box(1, 0, 0, 159, 167);
  for (const [y, c] of [[8, 9], [20, 5], [26, 13], [41, 12], [59, 14]]) {
    box(c, 0, y, 159, 79);
    for (let i = 0; i < 16; i++) {
      const x = random(160), dy = random(4);
      box(c, x, y - dy, x + random(12), y - dy);
    }
  }
  for (const [x, y, w] of [[5, 32, 34], [27, 22, 16], [79, 35, 42], [112, 15, 25]]) {
    for (let i = 0; i < w; i++)
      line(5, x + i, y - random(4) - Math.round(4 * Math.sin(i * Math.PI / w)), x + i, y);
    line(12, x, y, x + w - 1, y); line(14, x + 5, y + 1, x + w - 4, y + 1);
  }
  ellipse(14, 58, 52, 15, 25); ellipse(15, 58, 52, 13, 22);
  for (const [x, y, w] of [[35, 47, 18], [64, 51, 22], [36, 57, 24], [52, 63, 25]]) {
    box(14, x, y, x + w, y + 1);
    line(12, x + 4, y, x + w, y);
  }
  for (const [x, y] of [[73, 20], [82, 15], [87, 22]])
    line(1, x - 3, y - 2, x, y, x + 2, y - 3);

  // The peak silhouettes leave a bright notch at the head of the lake.
  function ridge(c, points, base, snow) {
    for (let i = 1; i < points.length; i++) {
      const [x1, y1] = points[i - 1], [x2, y2] = points[i];
      for (let x = x1; x <= x2; x++) {
        const y = y1 + Math.round((y2 - y1) * (x - x1) / (x2 - x1)) + random(4);
        line(c, x, y, x, base);
        if (snow && y < 55) line(y2 > y1 ? 7 : 15, x, y, x, y + random(4));
      }
    }
  }
  ridge(9, [[0, 54], [18, 39], [40, 72], [44, 65], [58, 76], [84, 43], [100, 67], [126, 36], [159, 55]], 86, true);
  ridge(5, [[0, 49], [25, 64], [37, 75], [40, 72], [53, 83], [82, 65], [86, 69], [130, 50], [159, 54]], 90);
  box(3, 0, 87, 159, 148);
  box(11, 7, 87, 140, 89);
  for (let i = 0; i < 140; i++) {
    const x = random(155), y = 88 + random(49);
    box(random(2) ? 9 : 11, x, y, x + random(9), y);
  }
  for (let y = 87; y < 134; y++) {
    const w = 9 - Math.floor((y - 87) / 6);
    box([14, 12, 15][random(3)], 57 - w - random(5), y, 59 + w + random(5), y);
    if (random(2)) box(11, 49 + random(9), y, 56 + random(11), y);
  }
  ridge(1, [[0, 50], [14, 72], [23, 74], [44, 96]], 98);
  ridge(1, [[74, 91], [89, 82], [103, 66], [131, 65], [159, 47]], 95);
  line(1, 74, 95, 111, 95);
  // A distant keep above the water, roof spires backlit by the eastern sky.
  function tower(x, top, w, flag) {
    box(1, x - w, top, x + w, 74);
    box(5, x - w, top + 3, x - 1, 70);
    line(12, x - w, top + 2, x - w, 64);
    box(1, x - w - 1, top - 1, x + w + 1, top + 2);
    if (flag) {
      const tip = top - w * 3 - 6;
      box(1, x, tip, x, top);
      box(4, x + 1, tip, x + 6, tip + 4);
      line(12, x + 1, tip, x + 4, tip);
      line(4, x + 7, tip + 2, x + 10, tip + 2, x + 6, tip + 4);
      for (let i = -w - 1; i <= w + 1; i++)
        line(i < 0 ? 4 : 1, x + i, top - (w + 1 - Math.abs(i)) * 3, x + i, top - 1);
    } else for (let i = -w; i <= w; i += 3) box(1, x + i, top - 5, x + i + 1, top);
    for (let y = top + 7; y <= 63; y += 11) line(14, x - 1, y, x - 1, y + 3);
  }
  tower(114, 33, 5, true); tower(123, 46, 4, false);
  tower(105, 48, 4, true); tower(97, 61, 3, false);
  ridge(0, [[82, 94], [95, 73], [113, 65], [123, 61], [137, 69], [159, 59]], 96);
  for (let x = 98; x < 132; x += 2) {
    const y = 75 + random(9);
    line(1, x, y, x, y + random(12));
    line(1, x, 99, x, 100 + random(12));
  }
  // A ribbon of sunlight leads through the foreground meadow.
  ridge(2, [[0, 105], [30, 119], [60, 128], [78, 119], [87, 114], [114, 120], [159, 99]], 167);
  for (let x = 0; x < 159; x += 2) {
    const y = 130 + random(35);
    box(random(3) ? 0 : 10, x, y - random(4), x, y);
  }
  for (let y = 117; y < 168; y++) {
    const t = (y - 117) / 50, x = 85 - Math.round(35 * t + 9 * Math.sin(7 * t));
    const w = 2 + Math.round(23 * t ** 2);
    box(6, x - w - 2, y, x + w + 1, y);
    box(12, x - w + random(3), y, x + w - random(3), y);
    box(14, x - w + 2, y, x - w + random(w + 2), y);
  }
  function pine(x, y, h, w, c) {
    box(c, x - 1, y - h, x + 1, y);
    for (let i = 1; i <= h * .89; i++) {
      const size = Math.round(i * w / h * (.7 + (i % 11) / 21));
      const yy = y - h + i;
      box(c, x - size - random(2), yy, x + size + random(2), yy);
    }
  }
  for (const [x, y, h, w] of [[29, 122, 46, 10], [39, 126, 30, 7], [133, 124, 74, 13],
    [113, 123, 27, 6], [6, 134, 114, 24], [20, 134, 81, 12], [153, 131, 126, 24], [126, 128, 53, 13]])
    pine(x, y, h, w, 0);
  for (let x = 0; x < 160; x++) {
    if (x < 23 || x > 105) {
      const h = Math.min(61, Math.max(3, x < 23 ? 49 - x * 2 : x - 102));
      line(0, x, 167 - h - random(6), x, 167);
    }
  }
  for (let i = 0; i < 49; i++) {
    const x = random(2) ? 7 + random(27) : 95 + random(57);
    const y = 133 + random(30);
    line(2, x, y, x + 1, y - random(10));
    if (i % 3 === 0) box(i % 2 ? 14 : 13, x, y - 5, x + 1, y - 4);
  }
  return finish();
}

// Share compilation across demo sessions, keeping each game's bytes private.
let pictures;
export function roomArt() {
  pictures ??= [dungeon(), dawn()];
  return pictures.map(bytes => bytes.slice());
}
