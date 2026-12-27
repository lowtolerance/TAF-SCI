// Small original SCI0 script: paint a rectangle, wait one tick, change
// colour, wait another tick and repeat. Ordinary VM dispatch and Graph calls.
const words = (...values) => values.flatMap(n => [n & 255, n >> 8 & 255]);
const block = (type, ...data) => [...words(type, data.length + 4), ...data];
const call = (kernel, ...args) => [
  ...[args.length, ...args].flatMap(value => [0x38, ...words(value)]), 0x43, kernel, args.length * 2,
];
export function sciFixture() {
  const paint = color => [...call(0x70, 11, 10, 20, 72, 90, 1, color), ...call(0x45, 1)];
  const program = [...paint(2), ...paint(14)];
  const script = [
    ...block(1, ...words(0x1234, 0, 0, 4, 0, 0xffff, 0, 0, 1, 0, 0, 40)),
    ...block(7, ...words(1, 12)),
    ...block(2, ...program, 0x33, 256 - program.length - 2), 0, 0,
  ];
  const files = new Map(), index = [], volume = [];
  for (const [id, data] of [[2 << 11, script], [6 << 11 | 996, words(0,0)],
    [6 << 11 | 997, [...words(0, 4, 4), 112, 108, 97, 121]]]) {
    index.push(...words(id, volume.length, 0));
    volume.push(...words(id, data.length + 4, data.length, 0), ...data);
  }
  files.set('resource.map', new Uint8Array([...index, ...words(65535,65535,65535)]));
  files.set('resource.000', new Uint8Array(volume));
  return files;
}
