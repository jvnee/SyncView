import type { Play as Playback } from './types'

export function expectedTime(play: Playback, now: number) {
  return play.time + (play.paused ? 0 : Math.max(0, now - play.at) * play.rate / 1000)
}

export function correction(play: Playback, current: number, now: number, force = false) {
  const target = expectedTime(play, now)
  const gap = target - current
  const distance = Math.abs(gap)
  const { rate } = play
  if (distance < 0.06) return { rate }
  if (force || play.paused || distance >= 0.5) return { rate, seek: target }
  if (distance < 0.12) return { rate }
  return { rate: rate * (1 + Math.sign(gap) * 0.04) }
}

export function isEcho(event: string, current: Playback, applied?: Playback) {
  if (!applied) return false
  switch (event) {
    case 'ratechange': return Math.abs(current.rate - applied.rate) < 0.001
    case 'play':
    case 'pause': return current.paused === applied.paused
    case 'seeked':
      return Math.abs(current.time - expectedTime(applied, current.at)) < (applied.paused ? 0.06 : 0.3) ||
        Math.abs(current.time - applied.time) < 0.06
    default: return false
  }
}
