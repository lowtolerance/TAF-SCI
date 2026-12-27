// Small original 5x7 display face for bitmap output. The Surface also keeps
// the original mixed-case text as independent glyphs for terminal rendering.
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,!?-+=:;()/<>[]"\'_*#%&';
const rows = [
  'ehhVhhh','UhhUhhU','fgggggf','UhhhhhU','VggUggV','VggUggg','fggnhhf','hhhVhhh',
  'e44444e','71111he','hikokih','ggggggV','hrllhhh','hpljhhh','ehhhhhe','UhhUggg',
  'ehhhlid','UhhUkih','fgge11U','V444444','hhhhhhe','hhhhha4','hhhllla','hha4ahh',
  'hha4444','V1248gV','ehjlphe','4c4444e','eh1248V','U11e11U','26aihV2','VggU11U',
  'eggUhhe','V124888','ehhehhe','ehhf11e','0000066','0000064','4444404','eh12404',
  '000V000','004e400','00V0V00','0600060','0600064','2488842','8422248','112448g',
  '1248421','g84248g','e88888e','e22222e','aa00000','4400000','000000V','0alela0',
  'aaVaVaa','hi2489h','cik8lin',
].map(s => [...s].map(c => parseInt(c, 32)));
export const font = {
  height: 8,
  get(code) {
    const c = String.fromCharCode(code).toUpperCase();
    const pattern = rows[alphabet.indexOf(c)] ?? (c === ' ' ? [] : [31, 17, 17, 17, 17, 17, 31]);
    return { w: 8, h: 8, bit: (x, y) => x > 0 && x < 6 && (pattern[y] & 1 << (5 - x)) };
  },
};
