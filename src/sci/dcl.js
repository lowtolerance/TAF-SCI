// PKWARE DCL (SCI1.1 methods 18, 19 and 20). Code widths are the fixed
// tables in Sierra SCI Specifications, chapter 2, DCL-EXPLODE. Symbols
// with the same width are in ascending order, with descending bit codes.
function alphabet(widths) {
  const rows = [];
  for (let i = 0; i < widths.length; i++) (rows[widths[i]] ??= []).push(i);
  return rows;
}
const lengths = alphabet([3, 2, 3, 3, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 7, 7]);
const distances = alphabet(Array.from({ length: 64 }, (_, n) =>
  !n ? 2 : n < 3 ? 4 : n < 7 ? 5 : n < 22 ? 6 : n < 48 ? 7 : 8));
const literals = alphabet([...(
  'bcccccccc87cc7ccccccccccccdccccc4a8caca87789767876777787788cb79b' +
  'c676657886b967667b66679899b8b9c8c566656665b756556a55558788abbccc' +
  'ddddddddddddddddddddddddddddddddddddddddddddddddcccccccccccccccc' +
  'ccccccccccccccccccccccccccccccccdcdddcdddcddddcdddcccddddddddddd'
)].map(c => parseInt(c, 16)));

export function explode(src, size) {
  const [ascii, dictionary] = src;
  if (src.length < 2 || ascii > 1 || dictionary < 4 || dictionary > 6) throw Error('Invalid DCL header');
  const out = new Uint8Array(size);
  let bit = 16, at = 0;
  function read(n) {
    if (bit + n > src.length * 8) throw Error('DCL data ends early');
    const i = bit >> 3, offset = bit & 7;
    bit += n;
    return ((src[i] | src[i + 1] << 8) >> offset) & (1 << n) - 1;
  }
  function symbol(rows) {
    let index = 0;
    for (let width = 1; width < rows.length; width++) {
      index = index * 2 + (read(1) ^ 1);
      if (!rows[width]) continue;
      if (index < rows[width].length) return rows[width][index];
      index -= rows[width].length;
    }
    throw Error('Invalid DCL code');
  }
  while (at < size) {
    if (!read(1)) { out[at++] = ascii ? symbol(literals) : read(8); continue; }
    const n = symbol(lengths);
    const count = n < 8 ? n + 2 : 8 + (1 << (n - 7)) + read(n - 7);
    if (count === 519) throw Error('DCL size mismatch');
    const width = count === 2 ? 2 : dictionary;
    const distance = (symbol(distances) << width) + read(width) + 1;
    if (distance > at || at + count > size) throw Error('Invalid DCL copy');
    for (let end = at + count; at < end; at++) out[at] = out[at - distance];
  }
  return out;
}
