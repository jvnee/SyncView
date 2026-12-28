type Entry = { key: string; points: number[] }
const storageKey = 'savedMoments'
function entries(): Entry[] {
  return JSON.parse(localStorage.getItem(storageKey) ?? '[]')
}
async function fingerprint(url: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}
export function clearMoments() {
  localStorage.removeItem(storageKey)
}
export async function savedMoments(url: string) {
  const key = await fingerprint(url)
  return entries().find((item) => item.key === key)?.points ?? []
}
export async function saveMoments(url: string, points: number[]) {
  const key = await fingerprint(url)
  if (localStorage.getItem('keepMarks') !== 'true') return
  const items = entries().filter((item) => item.key !== key)
  if (points.length) items.unshift({ key, points })
  localStorage.setItem(storageKey, JSON.stringify(items.slice(0, 30)))
}
