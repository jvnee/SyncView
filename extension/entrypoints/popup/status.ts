const symbols: Record<string, [string, string]> = {
  'In sync': ['green', 'M5 12l4 4L19 6'],
  Disconnected: ['red', 'M6 6l12 12M6 18L18 6'],
  'Video unavailable': ['red', 'M12 6v7m0 4v.3'],
  'No video found': ['red', 'M5 12h14'],
  'Falling behind': ['yellow', 'M12 5v7l5 3'],
  Buffering: ['yellow', 'M5 6h14L6 18h12L5 6'],
  'In an ad': ['yellow', 'M8 7v10M16 7v10'],
  'Different video': ['yellow', 'M8 6l10 6-10 6z'],
}
export function indicator(status: string, label: string) {
  const [tone, path] = symbols[status] ?? ['yellow', 'M6 12h.1m5.9 0h.1m5.9 0h.1']
  const icon = document.createElement('span')
  icon.className = 'signal end ' + tone
  icon.setAttribute('role', 'img')
  icon.tabIndex = 0
  icon.title = label
  icon.setAttribute('aria-label', label)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  const glyph = document.createElementNS(svg.namespaceURI, 'path')
  glyph.setAttribute('d', path)
  svg.append(glyph)
  icon.append(svg)
  return icon
}
