// Optional smoke test. Uses a public video and the deployed relay in disposable profiles.
import { chromium } from 'playwright'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const sites = {
  youtube: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
  html: 'https://www.w3schools.com/html/html5_video.asp',
}
const url = sites[process.argv[2]]
if (!url) throw Error('Choose youtube or html')
const folder = await mkdtemp(join(tmpdir(), 'syncview-public-'))
const profiles = []
async function viewer() {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: ['--mute-audio', '--disable-extensions-except=' + folder, '--load-extension=' + folder],
  })
  profiles.push(context)
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const popup = await context.newPage()
  await popup.goto(new URL('/popup.html', worker.url()).href)
  async function send(action, fields = {}) {
    const result = await popup.evaluate((m) => chrome.runtime.sendMessage(m), {
      type: 'ui',
      action,
      ...fields,
    })
    if (result.error) throw Error(result.error)
    return result
  }
  async function wait(label, ok) {
    let s
    for (let i = 0; i < 120; i++) {
      s = await send('state')
      if (ok(s)) return s
      await delay(250)
    }
    throw Error(
      label +
        ' timed out ' +
        JSON.stringify([s.connected, s.following, s.videos, s.members.map((m) => m.status)]),
    )
  }
  return { send, wait, context }
}
async function ready(page) {
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('video')].some(
        (v) => v.readyState >= 2 && !v.closest('.ad-showing,.ad-interrupting'),
      ),
    {},
    { timeout: 60000 },
  )
  await page.evaluate(() =>
    document.querySelectorAll('video').forEach((v) => {
      v.muted = true
    }),
  )
}
async function active(viewer, page) {
  const state = await viewer.wait('player', (s) => s.videos.length)
  console.log('Player choices', state.videos)
  return page.locator('video').nth(state.index)
}
let host
try {
  await cp('.output/chrome-mv3', folder, { recursive: true })
  const manifest = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'))
  manifest.host_permissions = [new URL(url).origin + '/*']
  await writeFile(join(folder, 'manifest.json'), JSON.stringify(manifest))
  host = await viewer()
  const guest = await viewer()
  const first = await host.context.newPage()
  await first.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 })
  await ready(first)
  await first.bringToFront()
  await host.send('start', { name: 'First', password: '' })
  const v = await active(host, first)
  const sample = (el) => [el.paused, el.currentTime, el.playbackRate]
  await v.evaluate((el) => {
    el.pause()
    el.currentTime = 2
  })
  await delay(1200)
  const initial = await v.evaluate(sample)
  console.log('Before join', initial)
  assert.deepEqual((await host.send('mark')).marks, [2])
  assert.ok(initial[0] && Math.abs(initial[1] - 2) < 0.5)
  const { invite } = await host.send('state')
  await guest.send('join', { name: 'Second', password: '', invite })
  await guest.wait('media', (s) => s.connected && s.media?.url === url)
  assert.deepEqual((await guest.send('mark')).marks, [2])
  if (process.argv[2] !== 'youtube') await guest.send('follow', { url })
  await guest.wait('automatic playback', (s) => s.following && s.videos.length)
  const second = guest.context.pages().find((p) => p.url() === url)
  assert.ok(second)
  await ready(second)
  const w = await active(guest, second)
  await delay(1500)
  const late = await w.evaluate(sample)
  assert.equal((await v.evaluate(sample))[0], true, 'Guest autoplay must not restart the room')
  console.log('Late join', late)
  await v.evaluate((el) => el.play())
  await delay(2300)
  const [a, b] = await Promise.all([v.evaluate(sample), w.evaluate(sample)])
  console.log('Playing', a, b)
  assert.ok(!a[0] && !b[0] && Math.abs(a[1] - b[1]) < 0.5)
  await v.evaluate((el) => el.pause())
  await delay(1000)
  assert.equal((await w.evaluate(sample))[0], true)
  await v.evaluate((el) => {
    el.currentTime = 6
    el.playbackRate = 1.25
  })
  await delay(1600)
  const end = await w.evaluate(sample)
  console.log('After seek and speed change', end)
  assert.ok(end[0] && Math.abs(end[1] - 6) < 0.5 && end[2] === 1.25)
  assert.ok(late[0] && Math.abs(late[1] - 2) < 0.5)
} finally {
  await host?.send('end').catch(() => {})
  await Promise.all(profiles.map((c) => c.close()))
  await rm(folder, { recursive: true, force: true, maxRetries: 3 })
}
