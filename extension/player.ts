import { Captions } from './lib/captions'
import { FullscreenChat } from './lib/fullscreen'
import type { State } from './lib/types'
import { browser } from 'wxt/browser'
import { correction, isEcho } from './lib/sync'
import type { Play as Playback } from './lib/types'

type Command =
  | { type: 'apply'; play: Playback; force: boolean; joining?: boolean }
  | { type: 'preferences'; fullscreenChat: boolean; subtitles: string; locale: string }
  | { type: 'chat'; message: State['chat'][number] }
  | { type: 'highlight' | 'pick'; index: number }
  | { type: 'overlay'; enabled: boolean; text: string }
  | { type: 'report' | 'sample' | 'detach' | 'diagnostics' | 'release' }

function mediaId() {
  const url = new URL(location.href)
  return url.pathname + (url.searchParams.get('v') ?? url.search)
}

function visibleScore(video: HTMLVideoElement) {
  const rect = video.getBoundingClientRect()
  const width = Math.max(0, Math.min(rect.right, innerWidth) - Math.max(0, rect.left))
  const height = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(0, rect.top))
  return width * height * (video.paused ? 1 : 2)
}

function highlight(video: HTMLVideoElement) {
  const { top, left, width, height } = video.getBoundingClientRect()
  const frame = document.createElement('div')
  frame.style.cssText = `position:fixed;pointer-events:none;z-index:2147483647;box-shadow:inset 0 0 0 3px white,inset 0 0 0 6px black;top:${top}px;left:${left}px;width:${width}px;height:${height}px`
  document.documentElement.append(frame)
  window.setTimeout(() => frame.remove(), 1300)
}

export function attach() {
  const scope = globalThis as typeof globalThis & { syncViewReport?: () => void }
  if (scope.syncViewReport) return scope.syncViewReport()
  let video: HTMLVideoElement | undefined
  let videos: HTMLVideoElement[] = []
  let playback: Playback | undefined
  let applied: Playback | undefined
  let blocked = false
  let ad = false
  let buffering = false
  let pendingSample = false
  let status = ''
  let currentMedia = mediaId()
  const captions = new Captions()
  const chat = new FullscreenChat((text) => send('fullscreenChat', { text }))
  let subtitles = 'default'
  let behind = false
  const adObserver = new MutationObserver(() => checkAd())
  let pinned = false
  let listeners = new AbortController()
  let overlay = false
  let message = ''
  let panel: HTMLElement | undefined
  let disposed = false
  let waitingTimer = 0
  let settlingUntil = 0
  let focusLossUntil = 0
  let localPause = false
  function lostFocus() {
    focusLossUntil = performance.now() + 750
  }
  function restorePlayback() {
    if (document.hidden || !localPause) return
    localPause = false
    send('resync')
  }
  function visibilityChanged() {
    if (document.hidden) lostFocus()
    else restorePlayback()
  }
  window.addEventListener('blur', lostFocus)
  window.addEventListener('focus', restorePlayback)
  document.addEventListener('visibilitychange', visibilityChanged)
  const interaction = (event: Event) => {
    if (event.isTrusted) {
      settlingUntil = focusLossUntil = 0
      localPause = false
    }
  }
  document.addEventListener('pointerdown', interaction, true)
  document.addEventListener('keydown', interaction, true)

  function send(event: string, data = {}) {
    if (disposed) return
    try {
      void browser.runtime.sendMessage({ type: 'player', event, ...data }).catch(() => {
        if (!browser.runtime.id) detach()
      })
    } catch {
      detach()
    }
  }

  function draw() {
    panel?.remove()
    if (!overlay && !blocked) return
    panel = document.createElement('div')
    panel.style.cssText =
      'all:initial;position:fixed;right:16px;bottom:68px;z-index:2147483647;max-width:90vw'
    const root = panel.attachShadow({ mode: 'closed' })
    const strip = document.createElement('div')
    strip.style.cssText =
      'font:14px system-ui;color:white;background:#141414;padding:8px 12px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;border-radius:12px;overflow-wrap:anywhere'
    strip.textContent = blocked ? 'SyncView' : (message || status).slice(0, 100)
    root.append(strip)
    function button(label: string, action: () => void) {
      const button = document.createElement('button')
      button.style.cssText =
        'cursor:pointer;border:none;border-radius:6px;background:#ffffff;color:#111111;padding:7px 10px;font:600 14px system-ui'
      button.textContent = label
      button.onclick = (event) => {
        if (event.isTrusted) action()
      }
      strip.append(button)
    }
    if (blocked)
      button('Click to join playback', () => {
        blocked = false
        apply(true)
        update()
      })
    else {
      button('Resync me', () => send('resync'))
      for (const text of ['👍', '❤️', '😂']) button(text, () => send('reaction', { text }))
      button('Hide', () => {
        overlay = false
        draw()
      })
    }
    const container = document.fullscreenElement || document.documentElement
    container.append(panel)
  }

  function update(force = false) {
    let next = 'In sync'
    if (!video) next = 'No video found'
    else if (ad) next = 'In an ad'
    else if (
      video.error ||
      video.closest('.ytp-error-active') ||
      (!video.readyState &&
        video.closest('.html5-video-player')?.querySelector('.ytp-error')?.textContent?.trim())
    )
      next = 'Video unavailable'
    else if (!video.readyState) next = 'Loading'
    else if (blocked) next = 'Click to join playback'
    else if (buffering) next = 'Buffering'
    else if (behind) next = 'Falling behind'
    if (!force && next === status) return
    status = next
    send('status', { status })
    draw()
  }

  function report() {
    send('list', {
      videos: videos.map(
        (v, i) =>
          'Video ' +
          (i + 1) +
          (v.videoWidth ? ' · ' + v.videoWidth + '×' + v.videoHeight : '') +
          (v.paused ? '' : ' · Playing'),
      ),
      index: video ? videos.indexOf(video) : -1,
    })
    update(true)
  }

  function snapshot(v: HTMLVideoElement): Playback {
    return { time: v.currentTime, rate: v.playbackRate, paused: v.paused, at: Date.now() }
  }

  function sample() {
    pendingSample = !video || !video.readyState || ad
    if (!video || pendingSample) return
    const play = snapshot(video)
    if (playback) play.rate = playback.rate
    send('play', { play })
  }

  function apply(force: boolean) {
    const v = video
    const p = playback
    if (!v || !p || !v.readyState || ad || blocked) return
    const now = Date.now()
    const lag =
      !p.paused && p.time + ((now - p.at) * p.rate) / 1000 - v.currentTime > (behind ? 0.12 : 0.4)
    if (lag !== behind) {
      behind = lag
      update()
    }
    const { rate, seek } = correction(p, v.currentTime, now, force)
    let target = seek ?? v.currentTime
    if (v.seekable.length) {
      target = Math.max(v.seekable.start(0), Math.min(target, v.seekable.end(v.seekable.length - 1)))
    } else if (Number.isFinite(v.duration)) target = Math.min(target, v.duration)
    applied = { time: target, rate, paused: p.paused, at: now }
    if (seek !== undefined && Math.abs(target - v.currentTime) >= 0.06) v.currentTime = target
    if (Math.abs(v.playbackRate - rate) >= 0.001) {
      try {
        v.playbackRate = rate
      } catch {
        applied.rate = v.playbackRate
      }
    }
    if (p.paused && !v.paused) v.pause()
    else if (!p.paused && v.paused && !v.ended) {
      void v.play().catch((error) => {
        if (disposed || video !== v || p !== playback || error.name !== 'NotAllowedError') return
        blocked = true
        update()
      })
    }
  }

  function checkAd() {
    const showing = !!video?.closest('.ad-showing, .ad-interrupting')
    if (showing === ad) return
    ad = showing
    buffering = false
    update()
    if (!ad) {
      settlingUntil = performance.now() + 1500
      if (playback) apply(true)
      if (pendingSample) sample()
      else send('resync')
    }
  }

  function control(event: Event) {
    checkAd()
    if (!video || ad) return
    // Native play and keyboard shortcuts can unblock playback just like the overlay.
    // Catch up before echo detection discards the matching play event.
    if (blocked && event.type === 'play' && !video.paused) {
      blocked = false
      update()
      if (playback && !playback.paused) {
        apply(true)
        return
      }
    }
    if (!video.readyState) return
    const play = snapshot(video)
    if (!play.paused) localPause = false
    if (isEcho(event.type, play, applied)) return
    // Sites may pause on blur or visibility loss. Keep that interruption local.
    if (
      play.paused &&
      !video.ended &&
      (localPause || document.hidden || performance.now() < focusLossUntil)
    ) {
      if (!localPause) {
        localPause = true
        send('resync')
      }
      return
    }
    // A page can autoplay or restore a saved position after metadata arrives.
    // Don't let those startup events move an already established room.
    if (playback && performance.now() < settlingUntil) {
      apply(true)
      return
    }
    // A pause or seek can arrive before a queued ratechange. Only undo our own nudge.
    if (event.type !== 'ratechange' && playback && isEcho('ratechange', play, applied)) {
      play.rate = playback.rate
      if (play.rate !== video.playbackRate) video.playbackRate = play.rate
    }
    playback = undefined
    behind = false
    applied = play
    blocked = false
    update()
    send('play', { play })
  }

  function select(next?: HTMLVideoElement) {
    listeners.abort()
    listeners = new AbortController()
    window.clearTimeout(waitingTimer)
    if (video && playback && applied && !ad && applied.rate !== playback.rate) {
      video.playbackRate = playback.rate
    }
    adObserver.disconnect()
    behind = false
    localPause = false
    video = next
    captions.select(next, subtitles)
    const container = next?.closest('.html5-video-player')
    if (container) adObserver.observe(container, { attributes: true, attributeFilter: ['class'] })
    ad = !!next?.closest('.ad-showing, .ad-interrupting')
    blocked = buffering = false
    applied = undefined
    if (!next) return
    const options = { signal: listeners.signal }
    for (const event of ['play', 'pause', 'seeked', 'ratechange']) {
      next.addEventListener(event, control, options)
    }
    next.addEventListener(
      'waiting',
      () => {
        window.clearTimeout(waitingTimer)
        waitingTimer = window.setTimeout(() => {
          if (next.readyState >= 3 || ad || next.paused) return
          buffering = true
          update()
        }, 350)
      },
      options,
    )
    for (const event of ['playing', 'canplay', 'ended', 'error', 'emptied', 'loadstart']) {
      next.addEventListener(
        event,
        () => {
          buffering = false
          update()
        },
        options,
      )
    }
    function ready() {
      checkAd()
      update()
      if (settlingUntil) settlingUntil = performance.now() + 2500
      if (pendingSample) sample()
      else if (playback) apply(true)
      else send('resync')
    }
    next.addEventListener('loadedmetadata', ready, options)
    if (next.readyState) ready()
  }

  const found = new Set<HTMLVideoElement>()
  // YouTube uses light DOM for its main player. Avoid traversing every comment and recommendation.
  const simple = /(^|\.)youtube\.com$/.test(location.hostname) && window === window.top
  let refreshTimer: number | undefined
  const observer = new MutationObserver((records) => {
    if (simple) {
      if (refreshTimer === undefined)
        refreshTimer = window.setTimeout(() => {
          refreshTimer = undefined
          if (disposed) return
          const current = document.getElementsByTagName('video')
          if (current.length === found.size && Array.from(found).every((v) => v.isConnected)) return
          found.clear()
          for (const v of current) found.add(v)
          refresh()
        }, 100)
      return
    }
    const before = found.size
    const visited = new Set<Element>()
    for (const record of records) {
      if (record.target instanceof Element && visited.has(record.target)) continue
      for (const node of record.addedNodes) {
        if (node instanceof Element && node !== panel && node.isConnected && !visited.has(node)) {
          visited.add(node)
          scan(node)
        }
      }
    }
    if (before !== found.size) return refresh()
    if (records.some((record) => record.removedNodes.length)) {
      for (const v of found) if (!v.isConnected) return refresh()
    }
  })

  function scan(root: Document | Element | ShadowRoot) {
    if (!(root instanceof Element)) observer.observe(root, { subtree: true, childList: true })
    if (simple) {
      for (const v of document.getElementsByTagName('video')) found.add(v)
      return
    }
    if (root instanceof HTMLVideoElement) found.add(root)
    if (root instanceof Element && root.shadowRoot) scan(root.shadowRoot)
    if (root instanceof Element && !root.firstElementChild) return
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
    for (
      let node = walker.nextNode() as Element | null;
      node;
      node = walker.nextNode() as Element | null
    ) {
      if (node instanceof HTMLVideoElement) found.add(node)
      if (node.shadowRoot) scan(node.shadowRoot)
    }
  }

  function refresh() {
    for (const v of found) if (!v.isConnected) found.delete(v)
    videos = Array.from(found).slice(0, 32)
    const next =
      pinned && video?.isConnected
        ? video
        : videos.reduce<HTMLVideoElement | undefined>(
            (best, v) => (!best || visibleScore(v) > visibleScore(best) ? v : best),
            undefined,
          )
    if (next !== video) select(next)
    if (!videos.length && window !== window.top && !status) return
    report()
  }

  function receive(command: Command) {
    switch (command.type) {
      case 'diagnostics': {
        if (!video || ad || !video.readyState) return
        const time = video.currentTime
        let buffered = 0
        const ranges = video.buffered
        for (let i = 0; i < ranges.length; i++)
          if (ranges.start(i) <= time && ranges.end(i) >= time) buffered = ranges.end(i) - time
        return Promise.resolve({ time, buffered, at: Date.now() })
      }
      case 'preferences':
        subtitles = command.subtitles
        captions.select(video, subtitles)
        chat.configure(command.fullscreenChat, command.locale)
        break
      case 'chat':
        chat.receive(command.message)
        break
      case 'release':
        captions.select()
        subtitles = 'default'
        chat.configure(false, 'en')
        if (video && playback && !ad && video.playbackRate !== playback.rate)
          video.playbackRate = playback.rate
        playback = applied = undefined
        blocked = overlay = pendingSample = false
        draw()
        break
      case 'detach':
        detach()
        break
      case 'highlight':
        if (videos[command.index]) highlight(videos[command.index]!)
        break
      case 'pick':
        if (videos[command.index]) {
          pinned = true
          select(videos[command.index])
          report()
        }
        break
      case 'overlay':
        overlay = command.enabled
        message = command.text
        draw()
        break
      case 'report':
        report()
        break
      case 'sample':
        sample()
        break
      case 'apply':
        if (command.joining) settlingUntil = performance.now() + 2500
        playback = command.play
        if (playback.paused && blocked) {
          blocked = false
          update()
        }
        apply(command.force)
        break
    }
  }

  const timer = window.setInterval(() => {
    if (currentMedia !== mediaId()) {
      currentMedia = mediaId()
      playback = undefined
      pinned = false
      send('media')
      refresh()
    }
    checkAd()
    if (video && !video.readyState) update()
    if (videos.length > 1 && !pinned && video) {
      const score = visibleScore(video)
      if (videos.some((v) => v !== video && visibleScore(v) > score)) refresh()
    }
    if (!buffering && !video?.seeking && !video?.ended) apply(false)
  }, 1500)

  function detach() {
    disposed = true
    chat.configure(false, 'en')
    document.removeEventListener('fullscreenchange', chat.mount)
    window.clearInterval(timer)
    window.clearTimeout(refreshTimer)
    found.clear()
    observer.disconnect()
    select()
    panel?.remove()
    document.removeEventListener('fullscreenchange', draw)
    window.removeEventListener('blur', lostFocus)
    window.removeEventListener('focus', restorePlayback)
    document.removeEventListener('visibilitychange', visibilityChanged)
    document.removeEventListener('pointerdown', interaction, true)
    document.removeEventListener('keydown', interaction, true)
    browser.runtime.onMessage.removeListener(receive)
    delete scope.syncViewReport
  }

  scope.syncViewReport = report
  browser.runtime.onMessage.addListener(receive)
  document.addEventListener('fullscreenchange', chat.mount)
  document.addEventListener('fullscreenchange', draw)
  scan(document)
  refresh()
}
