import { signal } from '../../../shared/indicators'
export function indicator(status: string, label: string) {
  const [tone, path] = signal(status)
  const icon = document.createElement('span')
  icon.className = 'signal ' + tone
  icon.setAttribute('role', 'img')
  icon.dataset.loading = String(status === 'Loading')
  icon.tabIndex = 0

  icon.setAttribute('aria-label', label)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  const glyph = document.createElementNS(svg.namespaceURI, 'path')
  glyph.setAttribute('d', path)
  svg.append(glyph)
  icon.append(svg)
  return icon
}
