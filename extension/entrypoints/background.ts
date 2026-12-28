import { signals } from '../../shared/indicators'
import type { RoomUpdate } from '../lib/types'
import { episode, publicVideo } from '../lib/episodes'
import { browser } from 'wxt/browser'
import { defineBackground } from 'wxt/utils/define-background'
import { Connection, roomSocket, type Credentials, type Summary } from '../lib/connection'
import { namedInvite, derive, media, parseInvite, random, type Kind } from '../lib/protocol'
import type { State, Play, Media } from '../lib/types'
import { expectedTime } from '../lib/sync'

function initial(): State {
  return {
    fullscreenChat: false,
    subtitles: 'default',
    locale: 'en',
    unread: 0,
    ready: false,
    adjustment: 0,
    muted: false,
    marks: [],
    connected: false,
    connecting: false,
    error: '',
    invite: '',
    name: '',
    id: '',
    host: '',
    members: [],
    locked: false,
    hostOnly: false,
    wait: false,
    overlay: false,
    auto: true,
    autoShare: true,
    media: null,
    chat: [],
    queue: [],
    videos: [],
    index: 0,
    following: false,
    passwordSet: false,
  }
}
type Session = { state: State; credentials: Credentials; tab?: number }
type Recent = Pick<State, 'name' | 'invite' | 'passwordSet'> & {
  credentials: Credentials
  site: string
  until: number
}
const reactions = ['👍', '❤️', '😂', '👏', '😮']
const waiting = ['Buffering']
function validPlay(p: Play) {
  return (
    p &&
    Number.isFinite(p.time) &&
    p.time >= 0 &&
    p.time < 1e10 &&
    typeof p.paused === 'boolean' &&
    Number.isFinite(p.rate) &&
    p.rate >= 0.05 &&
    p.rate <= 16 &&
    Number.isFinite(p.at) &&
    p.at > 0
  )
}
type Action = {
  type: string
  fullscreenChat: boolean
  subtitles: string
  locale: string
  approval: boolean
  handoff: boolean
  accept: boolean
  points: number[]
  enabled?: boolean
  member?: string
  action: string
  event: string
  name: string
  password: string
  invite: string
  id: string
  locked: boolean
  hostOnly: boolean
  wait: boolean
  auto: boolean
  autoShare: boolean
  roomName?: string
  overlay: boolean
  index: number
  text: string
  url: string
  title: string
  videos: string[]
  status: string
  play: Play
}

export default defineBackground(() => {
  const origin = new URL(browser.runtime.getManifest().homepage_url!).origin
  let state = initial()
  let recent: Recent | undefined
  const popupUrl = browser.runtime.getURL('/popup.html')
  const viewers = new Set<(snapshot: RoomUpdate) => void>()
  function push(update: RoomUpdate = state) {
    for (const render of viewers) render(update)
  }
  let lastBadge: string | undefined
  function badge(count = state.unread) {
    state.unread = count
    const pending = state.requests?.length || state.candidate || (state.episode && !state.following)
    const text = count ? (count > 99 ? '99+' : String(count)) : pending ? '▶' : ''
    if (text === lastBadge) return
    lastBadge = text
    void browser.action.setBadgeText({ text })
  }
  let expiry: ReturnType<typeof setTimeout> | undefined
  function forget() {
    clearTimeout(expiry)
    recent = undefined
    delete state.recent
    void browser.storage.session.remove('recent')
  }
  function offerRejoin() {
    if (recent && recent.until > Date.now()) {
      state.recent = { site: recent.site, until: recent.until }
      clearTimeout(expiry)
      expiry = setTimeout(() => {
        forget()
        push()
      }, recent.until - Date.now())
    } else if (recent) forget()
  }
  let tab: number | undefined
  let credentials: Credentials | undefined
  let link: Connection | undefined
  let anchor: Play | undefined
  let frame = 0
  let awaitingSample = false
  let held = false
  let ignored = false
  let status = 'No video found'
  let starting = false
  const frames = new Map<number, string[]>()
  const isHost = () => !!state.id && state.host === state.id
  // A worker restart can show the last known names while the socket reconnects.
  let savedRoster = ''
  function rememberRoster() {
    if (!state.connected || !credentials) return
    const members = state.members.map(({ id, name }) => ({ id, name, status: 'Connecting' }))
    const roster = { room: credentials.room, members }
    const key = JSON.stringify(roster)
    if (key === savedRoster) return
    savedRoster = key
    void browser.storage.session.set({ roster })
  }
  const manages = (id = state.id) => !!id && (id === state.host || !!state.cohosts?.includes(id))
  const save = () =>
    credentials &&
    browser.storage.session.set({
      session: {
        state: { ...state, chat: [], videos: [], members: [] },
        credentials,
        tab,
      },
    })
  const fail = (e: unknown) => {
    state.error =
      e instanceof Error && e.message
        ? e.message
        : 'Could not complete that action. Check the room and site access.'
    push()
  }
  function player(type: string, extra: object = {}, target = frame) {
    if (tab === undefined) return
    return browser.tabs.sendMessage(tab, { type, ...extra }, { frameId: target }).catch(() => {})
  }
  function detach() {
    pendingWatch = undefined
    if (tab !== undefined) void browser.tabs.sendMessage(tab, { type: 'detach' }).catch(() => {})
    frames.clear()
    awaitingSample = false
    state.videos = []
    frame = 0
  }
  function reset(message = '', silent = false) {
    link?.close()
    detach()
    tab = credentials = link = anchor = undefined
    held = ignored = false
    status = 'No video found'
    state = { ...initial(), auto: state.auto, autoShare: state.autoShare, error: message }
    badge()
    offerRejoin()
    savedRoster = ''
    void browser.storage.session.remove(['session', 'roster'])
    if (!silent) push()
  }
  function apply(force = false, joining = false) {
    if (anchor && state.following)
      void player('apply', {
        play: {
          ...anchor,
          time: Math.max(0, anchor.time + state.adjustment),
          at: anchor.at - (link?.offset ?? 0),
        },
        force,
        joining,
      })
    else if (manages() && state.following && state.videos.length && !awaitingSample) {
      awaitingSample = true
      void player('sample')
    }
  }
  function syncPreferences() {
    void player('preferences', {
      fullscreenChat: state.fullscreenChat,
      subtitles: state.subtitles,
      locale: state.locale,
    })
  }
  function overlay(text = '') {
    if (!text) syncPreferences()
    void player('overlay', { enabled: state.overlay, text })
  }
  function resync() {
    if (state.connected) link?.send({ type: 'resync' })
    else apply(true)
  }
  function setPaused(paused: boolean) {
    if (!anchor || !isHost() || !state.connected) return
    anchor = { ...anchor, time: position(), paused, at: Date.now() + (link?.offset ?? 0) }
    link?.publish('play', anchor)
    apply(true)
  }
  function checkWait() {
    if (!isHost()) {
      held = false
      return
    }
    if (!state.connected) return
    const blocked = state.members.some(
      (m) => m.status === 'In an ad' || (state.wait && waiting.includes(m.status)),
    )
    if (!blocked) ignored = false
    if (blocked && !ignored && anchor && !anchor.paused) {
      held = true
      setPaused(true)
    } else if (!blocked && held) {
      held = false
      setPaused(false)
    }
  }
  function report(next = status) {
    status = next
    if (state.following) {
      delete state.candidate
      delete state.episode
    }
    badge()
    const me = state.members.find((m) => m.id === state.id)
    if (!me) return
    me.name = state.name
    me.status = state.away ? 'Away' : state.following ? status : 'Different video'
    me.ready = state.ready
    me.suggestion = state.suggestion
    if (!state.connected) return
    link?.publish('status', {
      name: me.name,
      status: me.status,
      ready: me.ready,
      suggestion: me.suggestion,
    })
    checkWait()
    push()
  }
  function summary(room: Summary, id?: string) {
    if (id) state.id = id
    const { host, locked, hostOnly, wait } = room
    const members = room.members.map(
      (id) => state.members.find((m) => m.id === id) ?? { id, name: 'Guest', status: 'Connecting' },
    )
    if (Array.isArray(room.offline))
      for (const offline of room.offline.slice(0, 12)) {
        const old = state.members.find((m) => m.id === offline)
        if (old && !room.members.includes(offline))
          members.push({ ...old, status: 'Disconnected', ready: false })
      }
    const cohosts = Array.isArray(room.cohosts)
      ? room.cohosts.filter((id) => room.members.includes(id) && id !== host)
      : []
    if (host !== state.id && !cohosts.includes(state.id)) {
      state.requests = []
      badge()
    }
    delete state.waitingCode
    Object.assign(state, {
      host,
      cohosts,
      locked,
      hostOnly,
      wait,
      members,
      approval: !!room.approval,
      handoff: room.handoff !== false,
      revoked: !!room.revoked,
    })
    checkWait()
    if (!id) {
      rememberRoster()
      push()
    }
  }
  function chat(name: string, text: string, own = true, reaction = false) {
    const message = { id: (state.chat.at(-1)?.id ?? 0) + 1, name, text, at: Date.now(), own }
    if (state.chat.length >= 100) state.chat.shift()
    state.chat.push(message)
    if (state.fullscreenChat && !reaction) void player('chat', { message })
    if (!own) badge(state.unread + 1)
    push({ memberId: state.id, message, unread: state.unread })
  }
  function change(next: Media) {
    if (state.media?.url === next.url) return
    state.episode = !!state.media && !!episode(state.media, next)
    delete state.candidate
    const auto =
      state.auto &&
      !isHost() &&
      !state.away &&
      (publicVideo(next.url) || (state.following && state.episode))
    const previous =
      state.following && state.episode && state.media && tab !== undefined
        ? { tab, url: state.media.url }
        : undefined
    detach()
    state.following = false
    state.media = next
    clearPosition()
    anchor = undefined
    report()
    if (state.connected) void save()
    if (auto) void follow(true, previous).catch(fail)
  }
  function clearPosition() {
    delete state.diagnostics
    state.adjustment = 0
    state.marks = []
    state.ready = false
    held = ignored = false
  }
  function position() {
    if (!anchor) throw Error('Wait for playback to start.')
    return expectedTime(anchor, Date.now() + (link?.offset ?? 0))
  }
  function jump(time: number) {
    if (!anchor || !state.following || !state.connected) return
    if (state.hostOnly && !manages()) throw Error('Only hosts can move the room.')
    anchor = { ...anchor, time: Math.max(0, time), at: Date.now() + (link?.offset ?? 0) }
    link?.publish('play', anchor)
    apply(true)
  }
  function data(sender: string, kind: Kind, value: unknown, snapshot: boolean) {
    const member = state.members.find((m) => m.id === sender)
    if (!member && !snapshot) return
    if (
      !snapshot &&
      !manages(sender) &&
      (kind === 'media' || kind === 'queue' || (kind === 'play' && state.hostOnly))
    )
      return
    if (kind === 'media') {
      const m = value as Media
      change(media(m.url, m.title))
    } else if (kind === 'play') {
      const p = value as Play
      if (!validPlay(p) || p.at > Date.now() + (link?.offset ?? 0) + 60000) return
      anchor = p
      if (held && !p.paused) {
        held = false
        ignored = true
      }
      apply()
      checkWait()
    } else if (kind === 'queue' && Array.isArray(value) && value.length <= 20) {
      state.queue = value.map((m) => media(m.url, m.title))
    } else if (kind === 'status' && member) {
      const v = value as { name: string; status: string; ready?: boolean; suggestion?: Media }
      if (
        typeof v.name !== 'string' ||
        v.name.length > 24 ||
        typeof v.status !== 'string' ||
        !Object.hasOwn(signals, v.status)
      )
        return
      const renamed = member.name !== v.name
      member.name = v.name
      if (renamed) rememberRoster()
      member.status = v.status
      member.ready = v.ready === true
      member.suggestion = v.suggestion ? media(v.suggestion.url, v.suggestion.title) : undefined
      checkWait()
    } else if (member && typeof value === 'string' && value.length <= 500) {
      if (kind === 'chat') chat(member.name, value, false)
      if (kind === 'reaction' && !state.muted && reactions.includes(value)) {
        chat(member.name, value, false, true)
        overlay(value)
      }
    }
  }
  async function inject(retry = true): Promise<void> {
    if (tab === undefined || !state.following || !state.connected) return
    const id = tab
    const [current, prefs] = await Promise.all([
      browser.tabs.get(id),
      browser.storage.local.get('frames'),
    ])
    if (!current.url?.startsWith('https://') || tab !== id || !state.following) return
    if (media(current.url, '').url !== state.media?.url) return
    try {
      await browser.scripting.executeScript({
        target: { tabId: id, allFrames: prefs.frames !== false && !publicVideo(current.url) },
        injectImmediately: true,
        files: ['/player.js'],
      })
    } catch {
      try {
        await browser.scripting.executeScript({
          target: { tabId: id },
          injectImmediately: true,
          files: ['/player.js'],
        })
      } catch {
        if (id !== tab || !state.following || !matches(current.url, state.media?.url ?? '')) return
        if (retry) {
          await new Promise((resolve) => setTimeout(resolve, 500))
          if (id === tab && state.following) await inject(false)
          return
        }
        state.following = false
        state.error = 'Could not reach the player. Check site access and try again.'
        push()
        return
      }
    }
    // The player's list event selects the frame before the first sample.
  }
  let creatingRoom = false
  function connect(create = false, opening?: WebSocket) {
    creatingRoom = create
    if (!credentials) return
    link?.close()
    state.connected = false
    state.connecting = true
    link = new Connection(origin, credentials, {
      summary,
      requests(ids) {
        state.requests = ids
        badge()
        push()
      },
      waiting(code) {
        state.waitingCode = code
        push()
      },
      data(sender, kind, value, snapshot) {
        data(sender, kind, value, snapshot)
        if (!snapshot && (kind === 'queue' || kind === 'status' || kind === 'media')) push()
      },
      resync: () => apply(true),
      ready(created) {
        forget()
        Object.assign(state, { connected: true, connecting: false, error: '' })
        if (created && state.media) {
          link?.publish('media', state.media)
          // The relay clears its previous playback snapshot on every media change.
          if (anchor) link?.publish('play', anchor)
        }
        report()
        rememberRoster()
        void save()
        if (state.videos.length) apply(true, true)
        else void inject().catch(fail)
      },
      error(message, fatal) {
        if (state.roomName && !state.id) {
          if (message === 'Room already exists.')
            return reset('That room already exists. Choose Join room.')
          if (message === 'Room has ended.')
            return reset('Room not found. Check the name or ask the host to create it.')
          if (message === 'Check your invite and password.')
            return reset(
              state.passwordSet ? 'Incorrect room password. Try again.' : 'Enter the room password.',
            )
        }
        if (
          fatal ||
          message === 'Check your invite and password.' ||
          message === 'You were removed from the room.'
        ) {
          if (message === 'Check your invite and password.')
            message = state.passwordSet
              ? 'Incorrect password or invite. Check both and try again.'
              : 'Enter the room password. If there is none, check the invite link.'
          return reset(message)
        }
        state.error = message
        if (message.includes('Retrying') || message.includes('Reconnecting')) {
          state.connected = state.connecting = false
        }
        push()
      },
    })
    link.connect(create, opening)
  }

  async function start(m: Action, create: boolean, reuse = false) {
    if (starting) return
    starting = true
    try {
      const roomName = (!reuse && m.roomName?.trim()) || undefined
      const invite = roomName
        ? await namedInvite(origin, roomName)
        : create
          ? origin + '/j/' + random(16) + '#' + random()
          : m.invite.trim()
      const { room, secret } = parseInvite(invite, origin)
      const name = m.name.trim().slice(0, 24) || 'Guest'
      const selected =
        create && !reuse ? (await browser.tabs.query({ active: true, currentWindow: true }))[0] : null
      const current = selected
        ? roomName && (!state.autoShare || !publicVideo(selected.url ?? ''))
          ? null
          : media(selected.url ?? '', selected.title ?? 'Video')
        : reuse
          ? state.media
          : null
      if (create && !roomName && !current) throw Error('Open a video first.')
      const id = selected?.id ?? tab
      // The handshake and password derivation are independent. Send credentials only after both finish.
      const opening = roomSocket(origin, room)
      const keys = await derive(room, secret, m.password).catch((error) => {
        opening.close()
        throw error
      })
      if (reuse) link?.send({ type: 'end' })
      reset('', true)
      credentials = { room, token: random(), ...keys }
      tab = create && current ? id : undefined
      Object.assign(state, {
        invite,
        roomName,
        name,
        passwordSet: !!m.password,
        following: create && !!current,
        media: create ? current : null,
      })
      connect(create, opening)
    } finally {
      starting = false
    }
  }
  // An action popup can disappear while the browser is asking for access.
  // The grant event and the popup response may arrive in either order.
  let pendingWatch: { id: string; url: string; session: Connection; expires: number } | undefined
  async function resumeWatch() {
    const request = pendingWatch
    if (!request) return
    const valid = () =>
      request.session === link &&
      request.url === state.media?.url &&
      state.connected &&
      !state.following &&
      Date.now() < request.expires
    if (!valid()) {
      pendingWatch = undefined
      return
    }
    const allowed = await browser.permissions.contains({ origins: [new URL(request.url).origin + '/*'] })
    if (!allowed || pendingWatch !== request || !valid()) return
    pendingWatch = undefined
    state.error = ''
    await follow()
  }

  let openingVideo: { session: Connection | undefined; url: string; task: Promise<void> } | undefined
  function follow(automatic = false, previous?: { tab: number; url: string }) {
    const url = state.media?.url
    if (!url || state.following) return Promise.resolve()
    if (openingVideo?.session === link && openingVideo?.url === url) return openingVideo.task
    const task = openVideo(automatic, previous).finally(() => {
      if (openingVideo?.task === task) openingVideo = undefined
    })
    openingVideo = { session: link, url, task }
    return task
  }
  function matches(raw: string | undefined, url: string) {
    if (!raw) return false
    try {
      return media(raw, '').url === url
    } catch {
      return false
    }
  }
  async function openVideo(automatic: boolean, previous?: { tab: number; url: string }) {
    if (!state.media) return
    const session = link
    const { url } = state.media
    if (!(await browser.permissions.contains({ origins: [new URL(url).origin + '/*'] })))
      throw Error('Allow access to the video site before following.')
    if (url !== state.media?.url || session !== link || (automatic && state.following)) return
    detach()
    const [active] = await browser.tabs.query({ active: true, currentWindow: true })
    const old = previous ? await browser.tabs.get(previous.tab).catch(() => undefined) : undefined
    if (session !== link || state.media?.url !== url || state.following) return
    const reuse = previous && matches(old?.url, previous.url)
    const opened =
      matches(active?.url, url) && active
        ? active
        : reuse
          ? await browser.tabs.update(previous.tab, { url })
          : await browser.tabs.create({ url })
    if (!opened) return
    if (session !== link || state.media?.url !== url) return
    tab = opened.id
    state.following = true
    report('Loading')
    await save()
    if (tab !== undefined) {
      const current = await browser.tabs.get(tab)
      if (current.status === 'complete' && matches(current.url, url)) await inject()
    }
  }
  function reaction(text: string) {
    if (!reactions.includes(text)) return
    link?.publish('reaction', text)
    chat(state.name, text, true, true)
    overlay(text)
  }
  function choose(index: number, highlight: boolean) {
    let cursor = index
    for (const [id, videos] of frames) {
      if (cursor < videos.length) {
        if (highlight) return player('highlight', { index: cursor }, id)
        if (id !== frame) void player('release')
        frame = id
        state.index = index
        void player('pick', { index: cursor })
        overlay()
        apply(true)
        return
      }
      cursor -= videos.length
    }
  }
  async function ui(m: Action) {
    if (m.action === 'state') {
      if (recent && recent.until <= Date.now()) forget()
      return
    }
    if (m.action !== 'watchDenied' && m.action !== 'watchGranted') state.error = ''
    switch (m.action) {
      case 'read':
        badge(0)
        push({ memberId: state.id, unread: 0 })
        return
      case 'forgetRoom':
        forget()
        return
      case 'rejoin': {
        if (state.invite || starting) return
        if (!recent || recent.until <= Date.now()) {
          forget()
          throw Error('This shortcut expired. Use the original invite.')
        }
        const { name, invite, passwordSet, credentials: saved } = recent
        forget()
        credentials = { ...saved, token: random() }
        state = { ...initial(), auto: state.auto, autoShare: state.autoShare, name, invite, passwordSet }
        connect()
        return
      }
      case 'scan': {
        if (!state.following) return
        detach()
        await inject()
        return
      }
      case 'diagnostics': {
        const room = link
        const result = (await player('diagnostics')) as
          { time: number; at: number; buffered: number } | undefined
        if (room !== link) return
        state.diagnostics = {
          latency: room?.latency,
          buffered: result?.buffered,
          drift:
            anchor && result
              ? Math.round(
                  1000 *
                    (result.time -
                      state.adjustment -
                      expectedTime(anchor, result.at + (room?.offset ?? 0))),
                )
              : undefined,
        }
        return
      }
      case 'focus':
        if (tab !== undefined) {
          const target = await browser.tabs.update(tab, { active: true })
          if (target) await browser.windows.update(target.windowId, { focused: true })
        }
        return
      case 'policy':
        if (!isHost()) return
        link?.send({ type: 'policy', approval: m.approval, handoff: m.handoff })
        return
      case 'decide':
        if (!manages()) return
        link?.send({ type: 'decide', id: m.id, accept: m.accept })
        return
      case 'revoke':
        if (!isHost()) return
        link?.send({ type: 'revoke' })
        return
      case 'restoreMarks':
        if (m.url === state.media?.url && Array.isArray(m.points))
          state.marks = [
            ...new Set([...state.marks, ...m.points.filter((n) => Number.isSafeInteger(n) && n >= 0)]),
          ].slice(0, 10)
        return
      case 'retryVideo': {
        if (tab === undefined || !state.following || !state.media) return
        const id = tab,
          room = link
        const current = await browser.tabs.get(id)
        if (
          room !== link ||
          id !== tab ||
          !current.url ||
          media(current.url, '').url !== state.media?.url
        )
          return
        await browser.tabs.reload(id)
        return
      }
      case 'away':
        state.away = !state.away
        state.ready = false
        report()
        void save()
        if (!state.away) resync()
        return
      case 'ready':
        state.away = false
        state.ready = !state.ready
        report()
        void save()
        return
      case 'mute':
        state.muted = !state.muted
        void save()
        return
      case 'rename':
        if (m.name.trim()) state.name = m.name.trim().slice(0, 24)
        report()
        rememberRoster()
        void save()
        return
      case 'adjust':
        if (!Number.isFinite(m.index) || Math.abs(m.index) > 120) return
        state.adjustment = Math.round(m.index * 10) / 10
        apply(true)
        void save()
        return
      case 'mark': {
        const point = Math.floor(position())
        state.marks = [point, ...state.marks.filter((t) => t !== point)].slice(0, 10)
        void save()
        return
      }
      case 'forget':
        state.marks = state.marks.filter((t) => t !== m.index)
        void save()
        return
      case 'jump':
        if (state.marks.includes(m.index)) jump(m.index)
        return
      case 'rewind':
        jump(position() - 10)
        return
      case 'suggest':
        if (m.url && encodeURI(m.url).length > 1000) throw Error('Use a shorter video link.')
        state.suggestion = m.url ? media(m.url, new URL(m.url).hostname) : undefined
        report()
        void save()
        return
      case 'start':
      case 'join':
        if (!state.invite) await start(m, m.action === 'start')
        return
      case 'retry':
        connect(!state.id && creatingRoom)
        return
      case 'leave':
        if (!state.revoked && state.connected && !isHost() && credentials && state.media) {
          recent = {
            name: state.name,
            invite: state.invite,
            passwordSet: state.passwordSet,
            credentials,
            site: new URL(state.media.url).hostname,
            until: Date.now() + 10 * 60_000,
          }
          await browser.storage.session.set({ recent })
        }
        link?.send({ type: 'leave' })
        reset()
        return
      case 'useTab': {
        const [selected] = await browser.tabs.query({ active: true, currentWindow: true })
        if (!selected?.id || !selected.url || media(selected.url, '').url !== state.media?.url)
          throw Error('Open the same video as the room and try again.')
        detach()
        tab = selected.id
        state.following = true
        delete state.candidate
        report('Loading')
        await save()
        return inject()
      }
      case 'watch':
        if (
          !link ||
          !state.connected ||
          state.following ||
          !state.media ||
          m.member !== state.id ||
          m.url !== state.media.url
        )
          throw Error('The video changed. Check the new link.')
        pendingWatch = { id: m.id, url: m.url, session: link, expires: Date.now() + 60000 }
        return resumeWatch()
      case 'watchGranted':
        if (pendingWatch?.id === m.id) return resumeWatch()
        return
      case 'watchDenied':
        if (pendingWatch?.id === m.id) {
          pendingWatch = undefined
          throw Error('Allow video access to follow the room.')
        }
        return
      case 'follow':
        if (m.url && m.url !== state.media?.url) throw Error('The video changed. Check the new link.')
        return follow()
      case 'personal': {
        if (!state.invite) return
        if (
          typeof m.fullscreenChat !== 'boolean' ||
          !['default', 'off', 'en', 'ar', 'es', 'fr', 'de', 'pt', 'hi', 'ja', 'ko', 'zh'].includes(
            m.subtitles,
          ) ||
          !['en', 'ar', 'es', 'de', 'fr'].includes(m.locale)
        )
          return
        if (
          state.fullscreenChat === m.fullscreenChat &&
          state.subtitles === m.subtitles &&
          state.locale === m.locale
        )
          return
        Object.assign(state, {
          fullscreenChat: m.fullscreenChat,
          subtitles: m.subtitles,
          locale: m.locale,
        })
        syncPreferences()
        await save()
        return
      }
      case 'prefs':
        state.auto = m.auto
        state.autoShare = m.autoShare ?? state.autoShare
        await browser.storage.local.set({ auto: state.auto, autoShare: state.autoShare })
        state.overlay = m.overlay
        overlay()
        void save()
        return
      case 'pick':
      case 'highlight':
        await choose(m.index, m.action === 'highlight')
        return
      case 'resync':
        resync()
        return
      case 'reaction':
        reaction(m.text)
        return
      case 'chat':
        if (!m.text.trim() || m.text.length > 500) return
        link?.publish('chat', m.text)
        chat(state.name, m.text)
        return
    }
    if (!manages()) return
    if (m.action === 'kick') {
      if (!state.connected) throw Error('Reconnect to manage guests.')
      if (m.id === state.host || (!isHost() && manages(m.id)))
        throw Error('You cannot remove this person.')
      link?.send({ type: 'kick', id: m.id })
      return
    }
    if (!isHost() && !['share', 'enqueue', 'first', 'next', 'remove'].includes(m.action)) return
    switch (m.action) {
      case 'cohost':
        link?.send({ type: 'cohost', id: m.id, enabled: m.enabled })
        return
      case 'share': {
        const session = link
        const [selected] = await browser.tabs.query({ active: true, currentWindow: true })
        if (!selected?.id || !selected.url || session !== link || !manages() || !state.connected)
          throw Error('Reconnect and choose a video tab.')
        const item = media(selected.url, selected.title || 'Video')
        if (item.url !== m.url || item.url.startsWith(origin + '/j/'))
          throw Error('The tab changed. Check the video and try again.')
        if (item.url === state.media?.url) return
        detach()
        clearPosition()
        anchor = undefined
        tab = selected.id
        state.following = true
        delete state.candidate
        state.media = item
        link?.publish('media', item)
        report('Loading')
        await save()
        return inject()
      }
      case 'settings':
        link?.send({ type: 'settings', locked: m.locked, hostOnly: m.hostOnly, wait: m.wait })
        return
      case 'transfer':
        link?.send({ type: 'transfer', id: m.id })
        return
      case 'end':
        link?.send({ type: 'end' })
        reset()
        return
      case 'rotate':
        if (!state.connected) throw Error('Reconnect before changing the invite.')
        return start({ ...m, name: state.name }, true, true)
      case 'continue':
        ignored = true
        held = false
        setPaused(false)
        return
      case 'enqueue':
        if (state.queue.length >= 20) throw Error('The queue is full.')
        const entry = media(m.url, m.title)
        if (state.queue.some((item) => item.url === entry.url)) throw Error('Already in the queue.')
        const next = [...state.queue, entry]
        if (new TextEncoder().encode(JSON.stringify(next)).length > 10500)
          throw Error('The queue is full.')
        state.queue = next
        break
      case 'first': {
        const item = state.queue[m.index]
        if (!item) return
        state.queue.splice(m.index, 1)
        state.queue.unshift(item)
        break
      }
      case 'next':
      case 'remove':
        if (!state.queue[m.index]) return
        const [item] = state.queue.splice(m.index, 1)
        if (m.action === 'next') {
          if (!item) return
          change(item)
          link?.publish('media', item)
        }
        break
      default:
        return
    }
    link?.publish('queue', state.queue)
  }
  async function onPlayer(m: Action, id: number, frameUrl?: string) {
    if (m.event === 'list') {
      const host = id && frameUrl && frameUrl.startsWith('https://') ? new URL(frameUrl).hostname : ''
      frames.set(
        id,
        m.videos.slice(0, 50).map((label) => (id ? (host || 'Embedded player') + ' · ' + label : label)),
      )
      if (!m.videos.length) frames.delete(id)
      const empty = !state.videos.length
      state.videos = [...frames.values()].flat()
      if (!frames.has(frame) && state.videos.length && !empty) {
        frame = frames.keys().next().value!
        void player('report')
        overlay()
        apply(true, true)
      }
      if (empty && m.videos.length) {
        frame = id
        state.index = m.index
        overlay()
        apply(true, true)
      }
      if (id === frame) {
        state.index = m.index
        for (const [other, list] of frames) {
          if (other === id) break
          state.index += list.length
        }
      }
      push()
    }
    if (id !== frame) return
    switch (m.event) {
      case 'play':
        if (state.away || !validPlay(m.play)) return
        awaitingSample = false
        if (state.hostOnly && !manages()) return apply(true)
        anchor = {
          ...m.play,
          time: Math.max(0, m.play.time - state.adjustment),
          at: m.play.at + (link?.offset ?? 0),
        }
        if (held && !anchor.paused) {
          held = false
          ignored = true
        }
        link?.publish('play', anchor)
        checkWait()
        break
      case 'fullscreenChat':
        if (
          state.fullscreenChat &&
          state.connected &&
          typeof m.text === 'string' &&
          m.text.trim() &&
          m.text.length <= 500
        ) {
          link?.publish('chat', m.text)
          chat(state.name, m.text)
        }
        break
      case 'status':
        if (
          m.status !== status ||
          state.members.find((member) => member.id === state.id)?.status === 'Different video'
        )
          report(m.status)
        break
      case 'reaction':
        reaction(m.text)
        break
      case 'resync':
        if (state.videos.length) apply(true)
        break
      case 'media':
        await navigation()
        break
    }
  }
  async function navigation() {
    if (tab === undefined || !state.following) return
    const t = await browser.tabs.get(tab)
    if (t.id !== tab || t.status !== 'complete' || t.url === 'about:blank') return
    let next: Media | undefined
    try {
      next = media(t.url ?? '', t.title ?? 'Video')
    } catch {}
    if (next?.url === state.media?.url) return
    if (next && state.media && publicVideo(next.url) && publicVideo(state.media.url)) {
      const before = new URL(state.media.url),
        after = new URL(next.url)
      if (
        before.pathname === after.pathname &&
        before.searchParams.get('v') === after.searchParams.get('v')
      )
        return
    }
    const candidate = next && state.media && isHost() ? episode(state.media, next) : undefined
    if (next && candidate && state.autoShare) {
      state.media = next
      clearPosition()
      report()
      anchor = undefined
      link?.publish('media', next)
      void save()
      void player('sample')
    } else {
      detach()
      state.candidate = candidate
      state.following = false
      report()
      void save()
    }
  }
  const restored = Promise.all([
    browser.storage.session.get(['session', 'recent', 'roster']),
    browser.storage.local.get(['auto', 'autoShare']),
  ]).then(([{ session, recent: savedRecent, roster }, prefs]) => {
    state.auto = prefs.auto !== false
    state.autoShare = prefs.autoShare !== false
    if (!session && savedRecent) {
      recent = savedRecent as Recent
      offerRejoin()
    }
    if (!session) return
    const saved = session as Session
    state = { ...state, ...saved.state }
    credentials = saved.credentials
    const cached = roster as { room: string; members: State['members'] } | undefined
    if (cached?.room === credentials.room) state.members = cached.members
    tab = saved.tab
    state.connected = false
    connect()
  })
  browser.runtime.onConnect.addListener((port) => {
    if (
      port.name !== 'room-view' ||
      port.sender?.id !== browser.runtime.id ||
      port.sender.url !== popupUrl
    )
      return
    const render = (snapshot: RoomUpdate) => {
      try {
        port.postMessage(snapshot)
      } catch {
        viewers.delete(render)
      }
    }
    viewers.add(render)
    port.onDisconnect.addListener(() => viewers.delete(render))
    void restored.then(() => {
      if (recent && recent.until <= Date.now()) forget()
      if (viewers.has(render)) render(state)
    })
  })
  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.id !== browser.runtime.id || !message || typeof message !== 'object') return
    const m = message as Action
    if (m.type === 'ui' && sender.url === popupUrl) {
      return restored
        .then(() => ui(m))
        .catch(fail)
        .then(() => {
          if (m.action === 'highlight') return null
          if (m.action === 'read') return { unread: state.unread }
          if (!['state', 'diagnostics', 'chat', 'reaction'].includes(m.action)) push()
          return state
        })
    }
    if (m.type === 'player' && sender.tab?.id !== undefined && sender.tab.id === tab && state.following)
      void onPlayer(m, sender.frameId ?? 0, sender.url).catch(fail)
  })
  browser.tabs.onUpdated.addListener((id, info) => {
    if (id !== tab || !state.connected) return
    if (!state.following) {
      if (state.candidate && info.url && info.url !== state.candidate.url) {
        delete state.candidate
        badge()
        push()
      }
      return
    }
    if (info.status === 'loading') {
      frames.clear()
      awaitingSample = false
      state.videos = []
    }
    if (info.url && !info.status) {
      void navigation()
        .then(() => inject())
        .catch(fail)
      return
    }
    if (info.url && info.status === 'loading' && publicVideo(info.url)) void inject().catch(fail)
    if (info.status !== 'complete') return
    void navigation()
      .then(() => inject())
      .catch(fail)
  })
  browser.tabs.onRemoved.addListener((id) => {
    if (id === tab) {
      tab = undefined
      delete state.candidate
      state.following = false
      report()
      void save()
    }
  })
  browser.commands.onCommand.addListener((name) => {
    if (name === 'resync') void restored.then(resync)
  })
  browser.permissions.onAdded.addListener(({ origins }) => {
    if (origins?.length && pendingWatch) void resumeWatch().catch(fail)
  })
  browser.permissions.onRemoved.addListener(({ origins }) => {
    const current = state.media
    const session = link
    if (tab === undefined || !origins?.length || !current || !state.following) return
    void browser.permissions
      .contains({ origins: [new URL(current.url).origin + '/*'] })
      .then((allowed) => {
        if (allowed || session !== link || current !== state.media || !state.following) return
        detach()
        state.following = false
        state.error = 'Allow video access to follow the room.'
        report()
        void save()
      })
      .catch(fail)
  })
})
