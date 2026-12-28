import type { Media } from './types'

// Only public video routes qualify. Never forward unrelated browsing or signed queries.
export function episode(previous: Media, next: Media): Media | undefined {
  const before = new URL(previous.url),
    url = new URL(next.url)
  if (before.origin !== url.origin || before.href === url.href || url.protocol !== 'https:') return
  const youtube = ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)
  if (youtube) {
    if (!(
      (url.pathname === '/watch' && /^[\w-]{11}$/.test(url.searchParams.get('v') ?? '')) ||
      /^\/shorts\/[\w-]{11}$/.test(url.pathname)
    ))
      return
    if (before.pathname === url.pathname && before.searchParams.get('v') === url.searchParams.get('v'))
      return
  } else {
    if (url.search || url.hash || before.pathname === url.pathname) return
    const route = /^(.*\/(?:watch|episode|episodes|video|videos|play)\/)([\w-]{1,100})\/?$/i
    const prefix = before.pathname.match(route)?.[1]
    if (!prefix || url.pathname.match(route)?.[1] !== prefix) return
  }
  return next
}

export function publicVideo(input: string) {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return false
  }
  if (!url || url.protocol !== 'https:') return false
  if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) {
    return (
      (url.pathname === '/watch' && /^[\w-]{11}$/.test(url.searchParams.get('v') ?? '')) ||
      /^\/shorts\/[\w-]{11}$/.test(url.pathname)
    )
  }
  return false
}
