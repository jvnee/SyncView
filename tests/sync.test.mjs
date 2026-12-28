import { episode } from '../extension/lib/episodes.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { correction, expectedTime, isEcho } from '../extension/lib/sync.ts'

const play = { time: 12, rate: 1.5, paused: false, at: 1000 }

test('projects a remote playback sample onto the local clock', () => {
  assert.equal(expectedTime(play, 3000), 15)
  assert.equal(expectedTime({ ...play, paused: true }, 3000), 12)
  assert.equal(expectedTime(play, 950), 12)
})

test('gently catches up or slows down and restores the original speed', () => {
  assert.ok(correction(play, 14.6, 3000).rate > play.rate)
  assert.ok(correction(play, 15.4, 3000).rate < play.rate)
  assert.deepEqual(correction(play, 15.05, 3000), { rate: 1.5 })
  assert.deepEqual(correction(play, 11, 3000), { rate: 1.5, seek: 15 })
})

test('manual resync and paused playback correct even small gaps', () => {
  assert.equal(correction(play, 14.8, 3000, true).seek, 15)
  assert.equal(correction({ ...play, paused: true }, 11.8, 3000).seek, 12)
})

test('remote controls and drift nudges do not bounce back to the room', () => {
  const current = { ...play, time: 12.3, at: 1200, rate: 1.56 }
  const applied = { ...play, rate: 1.56 }
  for (const event of ['play', 'ratechange', 'seeked']) {
    assert.equal(isEcho(event, current, applied), true)
  }
  assert.equal(isEcho('pause', { ...current, paused: true }, applied), false)
  assert.equal(isEcho('seeked', { ...current, time: 50 }, applied), false)
  assert.equal(isEcho('ratechange', { ...current, rate: 1 }, applied), false)
  assert.equal(isEcho('seeked', current, undefined), false)
})

test('episode changes stay on the same video route and ignore private query links', () => {
  const item = (url) => ({ url, title: 'Episode' })
  const from = item('https://video.example.com/episodes/1')
  const next = item('https://video.example.com/episodes/2')
  assert.equal(episode(from, next), next)
  for (const url of [
    'https://other.example.com/episodes/2',
    next.url + '?token=private',
    'https://video.example.com/account',
    'https://video.example.com/episodes/1',
  ])
    assert.equal(episode(from, item(url)), undefined)
  const watch = item('https://www.youtube.com/watch?v=aaaaaaaaaaa')
  assert.ok(episode(watch, item('https://www.youtube.com/watch?v=bbbbbbbbbbb')))
  assert.equal(episode(watch, item(watch.url + '&list=42')), undefined)
})

test('small deliberate seeks while paused still reach friends', () => {
  const paused = { ...play, paused: true }
  assert.equal(isEcho('seeked', { ...paused, time: 12.15 }, paused), false)
  assert.equal(isEcho('seeked', { ...paused, time: 12.01 }, paused), true)
})
