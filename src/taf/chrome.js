// Only selects chrome colors. Transport permissions stay with the host.
export function tier(caps) {
  if (!caps || caps.plain || caps.encoding === 'cp437') return 0
  if (caps.color === 256) return 1
  if (caps.color !== 'truecolor') return 0
  return caps.encoding === 'utf8' && !caps.cells && !caps.graphicsDisabled &&
    (caps.graphicsMode === 'kitty' || caps.graphicsMode === 'sixel') ? 3 : 2
}
