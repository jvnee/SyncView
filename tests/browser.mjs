// Uses the configured relay and two disposable Chromium profiles.
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:https'
import { createHash, X509Certificate } from 'node:crypto'

const url = 'https://video.example.com/'
const build = '.output/chrome-mv3'
const manifest = JSON.parse(await readFile(join(build, 'manifest.json'), 'utf8'))
assert.equal(
  new URL(manifest.homepage_url).origin,
  process.env.SYNCVIEW_RELAY || 'https://join.syncview.workers.dev',
)
const extension = await mkdtemp(join(tmpdir(), 'syncview-test-'))
const profiles = []
let clip
let server
let testPin

function testCertificate() {
  if (process.platform === 'win32') {
    const script = `
      $rsa = [Security.Cryptography.RSA]::Create(2048)
      $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=video.example.com',$rsa,'SHA256',[Security.Cryptography.RSASignaturePadding]::Pkcs1)
      $cert = $request.CreateSelfSigned([datetimeoffset]::Now.AddMinutes(-1),[datetimeoffset]::Now.AddHours(1))
      [Convert]::ToBase64String($cert.RawData)
      [Convert]::ToBase64String($cert.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx,'test'))
    `
    const [der, pfx] = execFileSync('pwsh', ['-NoProfile', '-Command', script], { encoding: 'utf8' })
      .trim()
      .split(/\s+/)
    testPin = pin(Buffer.from(der, 'base64'))
    return { pfx: Buffer.from(pfx, 'base64'), passphrase: 'test' }
  }
  const pem = execFileSync('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-subj',
    '/CN=video.example.com',
    '-keyout',
    '/dev/stdout',
    '-out',
    '/dev/stdout',
  ])
  testPin = pin(pem)
  return { key: pem, cert: pem }
}

function pin(cert) {
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })
  return createHash('sha256').update(spki).digest('base64')
}

async function until(label, check) {
  const end = Date.now() + 12000
  do {
    const result = await check()
    if (result) return result
    await delay(40)
  } while (Date.now() < end)
  throw Error('Timed out waiting for ' + label)
}

async function profile() {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: [
      '--disable-extensions-except=' + extension,
      '--load-extension=' + extension,
      '--ignore-certificate-errors-spki-list=' + testPin,
      '--no-proxy-server',
      '--host-resolver-rules=MAP video.example.com 127.0.0.1:' + server.address().port,
    ],
  })
  profiles.push(context)
  const worker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 10000 }))
  const popup = await context.newPage()
  await popup.goto(new URL('/popup.html', worker.url()).href)

  async function send(action, data = {}) {
    const state = await popup.evaluate((message) => chrome.runtime.sendMessage(message), {
      type: 'ui',
      action,
      ...data,
    })
    if (state.error) throw Error(action + ' failed: ' + state.error)
    return state
  }
  function waitFor(label, condition) {
    return until(label, async () => {
      const state = await send('state')
      return condition(state) && state
    })
  }
  return { context, send, waitFor, popup }
}

async function fixture(page) {
  return page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 90
    const ctx = canvas.getContext('2d')
    const stream = canvas.captureStream(15)
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' })
    const chunks = []
    recorder.ondataavailable = ({ data }) => chunks.push(data)
    const stopped = new Promise((resolve) => {
      recorder.onstop = resolve
    })
    recorder.start()
    for (let i = 0; i < 80; i++) {
      ctx.fillStyle = i % 2 ? '#133' : '#244'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    recorder.stop()
    await stopped
    stream.getTracks().forEach((track) => track.stop())
    const reader = new FileReader()
    const result = new Promise((resolve) => {
      reader.onload = () => resolve(reader.result)
    })
    reader.readAsDataURL(new Blob(chunks, { type: 'video/webm' }))
    return result
  })
}

async function playback(page, event) {
  return page.evaluate((type) => {
    const video = document.querySelector('video')
    const timestamp = Date.now()
    if (type === 'play') void video.play()
    if (type === 'pause') video.pause()
    return { timestamp, time: video.currentTime, paused: video.paused }
  }, event)
}

async function run() {
  await cp(build, extension, { recursive: true })
  // Pre-grant the fixture origin in a throwaway copy. The native prompt needs a separate manual check.
  manifest.host_permissions = [url + '*']
  await writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest))

  // Simulate a grant delivered after the action popup has closed.
  const background = join(extension, 'background.js')
  await writeFile(
    background,
    `
    const add = chrome.permissions.onAdded.addListener.bind(chrome.permissions.onAdded)
    chrome.permissions.onAdded.addListener = listener => {
      globalThis.grant = listener
      add(listener)
    }
  ` + (await readFile(background, 'utf8')),
  )

  // Simulate a browser denying the extension's first play request on the next video.
  const script = join(extension, 'player.js')
  await writeFile(
    script,
    `
    if (location.pathname === '/next' && !navigator.userActivation.hasBeenActive) {
      const original = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function () {
        HTMLMediaElement.prototype.play = original
        return Promise.reject(new DOMException('Autoplay blocked', 'NotAllowedError'))
      }
    }
  ` + (await readFile(script, 'utf8')),
  )

  server = createServer(testCertificate(), (_, response) => {
    response.setHeader('Content-Type', 'text/html')
    response.end(`<title>Test clip</title><div class="html5-video-player"><video controls muted preload="auto" src="${clip}"></video></div>
        <script>
          window.times = {}
          for (const event of ['play', 'pause']) document.querySelector('video').addEventListener(event, () => {
            window.times[event] = Date.now()
          })
        </script>`)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const host = await profile()
  const video = await host.context.newPage()
  clip = await fixture(video)
  const guest = await profile()
  await video.goto(url)
  await video.bringToFront()
  await video.waitForFunction(() => document.querySelector('video').readyState >= 3)
  const password = 'browser-test'
  await host.send('start', { name: 'Alex', password })
  const { invite } = await host.waitFor('host player', (s) => s.connected && s.invite && s.videos.length)
  const defaults = await host.send('state')
  assert.ok(defaults.auto && defaults.autoShare && !defaults.handoff)
  const popup = guest.popup
  await popup.locator('#mode').click()
  await popup.locator('#name').fill('Lee')
  await popup.locator('#link').fill(invite)
  await popup.locator('#connect').click()
  await popup.locator('#confirm [value=cancel]').click()
  assert.equal((await guest.send('state')).invite, '')
  await popup.locator('#connect').click()
  await popup.locator('#approve').click()
  await popup.waitForFunction(
    () =>
      !document.querySelector('#home').hidden &&
      document.querySelector('#error').textContent.includes('password'),
  )
  assert.equal(await popup.locator('#link').inputValue(), invite)
  assert.ok(await popup.locator('#connect').isEnabled())
  assert.ok(await popup.locator('#password').isVisible())
  await popup.locator('#password').fill(password)
  await popup.locator('#connect').click()
  await popup.locator('#approve').click()
  await popup.locator('#room').waitFor()
  await guest.waitFor('invitation', (s) => s.connected && s.media?.url === url)
  assert.ok(
    guest.context.pages().every((page) => page.url() !== url),
    'Must ask before opening a link',
  )
  const worker = guest.context.serviceWorkers()[0]
  await worker.evaluate(() => {
    const contains = chrome.permissions.contains.bind(chrome.permissions)
    chrome.permissions.contains = async () => {
      globalThis.checked = true
      return false
    }
    globalThis.allow = () => {
      chrome.permissions.contains = contains
      globalThis.grant({ origins: ['https://video.example.com/*'] })
    }
  })
  const action = await guest.context.newPage()
  await action.goto(popup.url())
  await action.evaluate(() => {
    chrome.permissions.request = () => new Promise(() => {})
  })
  await action.locator('#follow').click()
  await until('background received Watch', () => worker.evaluate(() => globalThis.checked))
  await action.close()
  assert.equal((await guest.send('state')).following, false)
  await worker.evaluate(() => {
    globalThis.allow()
    globalThis.allow()
  })
  const second = await until('guest video', () =>
    guest.context.pages().find((page) => page.url() === url),
  )
  await guest.waitFor('guest player', (s) => s.following && s.videos.length)
  assert.equal(guest.context.pages().filter((page) => page.url() === url).length, 1)
  await second.waitForFunction(() => document.querySelector('video').readyState >= 3)
  await host.waitFor(
    'two players',
    (s) => s.members.length === 2 && s.members.every((m) => m.status === 'In sync'),
  )
  await second.evaluate(() =>
    document
      .querySelector('video')
      .play()
      .catch(() => {}),
  )
  await delay(500)
  assert.equal((await playback(video)).paused, true, 'A guest autoplayed into a paused room')
  assert.equal((await playback(second)).paused, true)
  await second.evaluate(() => {
    window.times = {}
  })
  const latency = {}
  for (const event of ['play', 'pause']) {
    const { timestamp } = await playback(video, event)
    await second.waitForFunction((key) => window.times[key] >= 0, event, { timeout: 5000 })
    latency[event] = (await second.evaluate((key) => window.times[key], event)) - timestamp
    assert.equal((await playback(second)).paused, event === 'pause')
    if (event === 'play') {
      await delay(2000)
      const [a, b] = await Promise.all([playback(video), playback(second)])
      assert.ok(a.time > 1 && b.time > 1, 'Both videos should be advancing')
      const drift = Math.abs(a.time - b.time - (a.timestamp - b.timestamp) / 1000)
      console.log('Playback drift (s)', drift)
      assert.ok(drift < 0.5)
      await second.bringToFront()
      await second.evaluate(() => {
        window.dispatchEvent(new Event('blur'))
        document.querySelector('video').pause()
        if (!document.querySelector('video').paused) throw Error('Expected site pause')
      })
      await guest.popup.bringToFront()
      await guest.popup.reload()
      await guest.popup.locator('#members bdi').first().waitFor()
      await delay(550)
      assert.equal((await playback(video)).paused, false, 'A site pause on blur reached the host')
      await second.bringToFront()
      await second.evaluate(() => window.dispatchEvent(new Event('focus')))
      await second.waitForFunction(() => !document.querySelector('video').paused, null, { timeout: 4000 })
      await second.evaluate(() => { delete window.times.pause })
    }
  }
  const drift = Math.abs((await playback(video)).time - (await playback(second)).time)
  console.log('Playback latency (ms)', latency, 'Paused drift (s)', drift)
  assert.ok(drift < 0.5)
  assert.ok(latency.play >= 0 && latency.play < 500)
  assert.ok(latency.pause >= 0 && latency.pause < 500)
  // Both viewers seek before either command has made a round trip.
  await host.send('restoreMarks', { url, points: [1] })
  await guest.send('restoreMarks', { url, points: [5] })
  await Promise.all([host.send('jump', { index: 1 }), guest.send('jump', { index: 5 })])
  await delay(800)
  const winner = (await playback(video)).time
  assert.ok([1, 5].some((t) => Math.abs(t - winner) < 0.1))
  assert.ok(Math.abs((await playback(second)).time - winner) < 0.1, 'Simultaneous seeks split the room')
  await guest.send('resync')
  await delay(400)
  for (const page of [video, second]) {
    assert.ok(Math.abs((await playback(page)).time - winner) < 0.1, 'The room must agree with the relay')
  }
  console.log('Concurrent seeks settled at', winner)
  await host.send('forget', { index: 1 })
  await guest.send('forget', { index: 5 })
  await video.evaluate(() => {
    document.querySelector('video').currentTime = 4
  })
  await second.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 4) < 0.1)
  await guest.send('resync')
  await video.evaluate(() => {
    document.querySelector('video').playbackRate = 1.25
  })
  await second.waitForFunction(() => document.querySelector('video').playbackRate === 1.25)
  await playback(video, 'play')
  await second.waitForFunction(() => !document.querySelector('video').paused)
  await second.evaluate(() => {
    const player = document.querySelector('video')
    player.pause()
    player.currentTime = 4
    player.playbackRate = 1
  })
  await video.waitForFunction(() => {
    const player = document.querySelector('video')
    return player.paused && Math.abs(player.currentTime - 4) < 0.1 && player.playbackRate === 1
  })
  await host.send('enqueue', { url: url + 'episode2', title: 'Next episode' })
  await guest.waitFor('queue', (s) => s.queue[0]?.title === 'Next episode')
  if (process.env.SCREENSHOT_DIR) {
    await host.popup.locator('.signal.green').nth(1).waitFor()
    await host.popup.locator('body').screenshot({ path: join(process.env.SCREENSHOT_DIR, 'room.png') })
    await guest.popup.locator('#settings').click()
    await guest.popup.locator('#theme').selectOption('dark')
    await guest.popup.locator('#settings').click()
    await guest.popup.locator('body').screenshot({ path: join(process.env.SCREENSHOT_DIR, 'dark.png') })
  }
  await guest.send('chat', { text: 'Ready to watch?' })
  await host.waitFor('chat', (s) => s.chat.some((message) => message.text === 'Ready to watch?'))
  const unread = await host.send('state')
  assert.ok(unread.unread > 0 && unread.chat.at(-1).at > 0)
  assert.equal((await host.send('read')).unread, 0)
  const diagnostics = (await guest.send('diagnostics')).diagnostics
  assert.ok(Number.isFinite(diagnostics.drift) && diagnostics.buffered >= 0)
  await host.popup.locator('[data-view=chat]').click()
  await guest.send('chat', { text: 'Ready to watch?' })
  await host.popup.locator('#messages bdi').nth(1).waitFor()
  await host.waitFor('chat read', (s) => s.unread === 0)
  await host.popup.locator('[data-view=people]').click()
  await second.evaluate(() => {
    const v = document.querySelector('video')
    v.addTextTrack('captions', 'English', 'en').mode = 'showing'
    v.addTextTrack('subtitles', 'Arabic', 'ar-SA')
  })
  await guest.send('personal', { fullscreenChat: true, locale: 'en', subtitles: 'ar' })
  await second.waitForFunction(() => document.querySelector('video').textTracks[1]?.mode === 'showing')
  await guest.send('personal', { fullscreenChat: false, locale: 'en', subtitles: 'default' })
  await second.waitForFunction(() => document.querySelector('video').textTracks[0]?.mode === 'showing')
  await playback(video, 'play')
  await second.waitForFunction(() => !document.querySelector('video').paused)
  await second.evaluate(() => document.querySelector('.html5-video-player').classList.add('ad-showing'))
  await host.waitFor('detected ad', (s) => s.members.some((m) => m.status === 'In an ad'))
  await video.waitForFunction(() => document.querySelector('video').paused)
  assert.equal((await playback(second)).paused, false)
  await second.evaluate(() =>
    document.querySelector('.html5-video-player').classList.remove('ad-showing'),
  )
  await video.waitForFunction(() => !document.querySelector('video').paused)
  await playback(video, 'pause')
  await second.waitForFunction(() => document.querySelector('video').paused)
  await video.evaluate(() => {
    document.querySelector('video').currentTime = 4
  })
  await second.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 4) < 0.1)
  const away = guest.popup.locator('#away')
  assert.equal(await away.getAttribute('title'), 'AFK')
  await away.click()
  await host.waitFor('guest away', (s) => s.members.some((m) => m.status === 'Away'))
  await away.click()
  await host.waitFor('guest back', (s) => s.members.every((m) => m.status !== 'Away'))
  await guest.send('rename', { name: 'Sam' })
  await guest.send('suggest', { url: url + 'episode3' })
  await host.waitFor('guest suggestion', (s) =>
    s.members.some((m) => m.name === 'Sam' && m.suggestion?.url === url + 'episode3'),
  )
  await host.send('enqueue', { url: url + 'episode3', title: 'Finale' })
  await host.send('first', { index: 1 })
  await guest.waitFor('reordered queue', (s) => s.queue[0]?.title === 'Finale')
  await guest.send('adjust', { index: 1 })
  await second.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 5) < 0.1)
  assert.ok(Math.abs((await playback(video)).time - 4) < 0.1)
  await guest.send('adjust', { index: 0 })
  const saved = await host.send('mark')
  assert.equal(saved.marks.length, 1)
  await host.send('rewind')
  await second.waitForFunction(() => document.querySelector('video').currentTime < 0.1)
  await host.send('jump', { index: saved.marks[0] })
  await second.waitForFunction(
    (t) => Math.abs(document.querySelector('video').currentTime - t) < 0.1,
    saved.marks[0],
  )
  assert.ok((await guest.send('mute')).muted)
  await host.send('settings', { locked: true, hostOnly: true, wait: false })
  const member = await guest.waitFor('lock', (s) => s.locked && s.hostOnly)
  const retry = await guest.send('retry')
  assert.equal(retry.connected, false)
  const rejoined = await guest.waitFor('reconnect', (s) => s.connected && s.locked && !s.connecting)
  assert.equal(rejoined.id, member.id)
  assert.equal(rejoined.queue[0].title, 'Finale')
  await second.evaluate(() => {
    document.querySelector('video').currentTime = 1
  })
  await second.waitForFunction(
    (t) => Math.abs(document.querySelector('video').currentTime - t) < 0.1,
    saved.marks[0],
    { timeout: 5000 },
  )
  await host.send('transfer', { id: member.id })
  await guest.waitFor('host transfer', (s) => s.host === s.id)
  await guest.send('transfer', { id: member.host })
  await host.waitFor('host returned', (s) => s.host === s.id)
  await guest.waitFor('guest role restored', (s) => s.host === member.host && s.id !== s.host)
  const remember = guest.popup.locator('#keepMarks')
  assert.equal(await remember.isChecked(), false)
  await guest.popup.locator('#settings').click()
  await guest.popup.locator('#playbackGroup > summary').click()
  await remember.check()
  await guest.popup.locator('#settings').click()
  await guest.popup.locator('#tools > summary').click()
  await guest.popup.locator('#mark').click()
  await guest.popup.waitForFunction(() => !!localStorage.getItem('savedMoments'))
  const point = (await guest.send('state')).marks[0]
  await guest.send('leave')
  await host.waitFor('guest departure', (s) => s.members.length === 1)
  await host.send('settings', { locked: false, hostOnly: false, wait: false })
  await host.waitFor('unlock', (s) => !s.locked)
  await second.bringToFront()
  const shortcut = (await guest.send('state')).recent
  assert.equal(shortcut.site, new URL(url).hostname)
  assert.ok(shortcut.until > Date.now())
  await guest.send('rejoin', { invite: 'untrusted' })
  await guest.waitFor('readmission', (s) => s.connected && s.media?.url === url)
  await guest.waitFor('restored saved moment', (s) => s.marks.includes(point))
  await guest.popup.locator('#settings').click()
  await remember.uncheck()
  assert.equal(await guest.popup.evaluate(() => localStorage.getItem('savedMoments')), null)
  await guest.popup.locator('#settings').click()
  await second.bringToFront()
  const returned = await guest.send('state')
  assert.equal(returned.invite, invite)
  assert.equal(returned.following, false)
  assert.equal(returned.recent, undefined)
  const count = guest.context.pages().length
  await guest.send('useTab')
  await guest.waitFor('existing tab', (s) => s.following && s.videos.length)
  assert.equal(guest.context.pages().length, count)
  await second.evaluate(() => {
    const frame = document.createElement('iframe')
    frame.src = '/embed'
    document.body.append(frame)
  })
  await until('embedded frame', () => second.frames().find((frame) => frame.url().endsWith('/embed')))
  await guest.send('scan')
  const players = await guest.waitFor('embedded video', (s) => s.videos.length === 2)
  const index = players.videos.findIndex((label) => label.includes('video.example.com'))
  assert.ok(index >= 0)
  assert.equal((await guest.send('pick', { index })).index, index)
  await host.send('focus')
  const other = await host.context.newPage()
  await other.goto(url + 'next')
  await other.bringToFront()
  await host.send('share', { url: url + 'next' })
  const changed = await guest.waitFor('shared tab', (s) => s.media?.url === url + 'next')
  assert.equal(changed.following, false)
  assert.equal(await guest.popup.locator('[data-view=queue]').isVisible(), false)
  await guest.popup.locator('#follow').click()
  await guest.waitFor('watch', (s) => s.following && s.videos.length)
  const next = guest.context.pages().find((page) => page.url() === url + 'next')
  await next.waitForFunction(() => document.querySelector('video').readyState >= 3)
  await delay(2600)
  // Activate the host first, leaving only the guest subject to autoplay denial.
  await playback(other, 'play')
  await guest.waitFor('blocked autoplay', (s) =>
    s.members.some((m) => m.id === s.id && m.status === 'Click to join playback'),
  )
  await delay(1200)
  await playback(next, 'play')
  await guest.waitFor('native play recovery', (s) =>
    s.members.some((m) => m.id === s.id && m.status === 'In sync'),
  )
  const [leader, follower] = await Promise.all([playback(other), playback(next)])
  assert.ok(!leader.paused && !follower.paused && Math.abs(leader.time - follower.time) < 0.5)
  await next.evaluate(() => {
    const video = document.querySelector('video')
    video.removeAttribute('src')
    video.load()
  })
  await guest.waitFor('unloaded video', (s) =>
    s.members.some((m) => m.id === s.id && m.status === 'Loading'),
  )
  await next.evaluate(() => {
    document.querySelector('video').src = 'data:video/webm;base64,AAAA'
  })
  await guest.waitFor('broken video', (s) =>
    s.members.some((m) => m.id === s.id && m.status === 'Video unavailable'),
  )
  const beforeRetry = await guest.send('state')
  await Promise.all([next.waitForEvent('load'), guest.popup.locator('#retryVideo').click()])
  await guest.waitFor(
    'playback recovered',
    (s) =>
      s.connected &&
      s.id === beforeRetry.id &&
      s.members.some((m) => m.id === s.id && ['In sync', 'Click to join playback'].includes(m.status)),
  )
  console.log('Passed bookmark recovery and video retry')
  console.log('Passed room controls, chat, timing, saved moments, autoplay recovery and player errors')
  await host.send('end')
}

try {
  await run()
} finally {
  server?.close()
  await Promise.all(profiles.map((context) => context.close()))
  await rm(extension, { recursive: true, force: true, maxRetries: 3 })
}
