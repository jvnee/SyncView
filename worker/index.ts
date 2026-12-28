import { guide, guideStyle } from './guide'
import { DurableObject } from 'cloudflare:workers'

interface Env {
  ROOMS: DurableObjectNamespace<Room>
  CONNECT: RateLimit
  ADMISSION: RateLimit
}

function page(privacy: boolean, indicators = false) {
  const title = indicators ? 'Connection indicators' : privacy ? 'Your privacy' : 'Join a watch party'
  const body = indicators
    ? guide
    : privacy
      ? `
    <p class="lead">Your browser encrypts what you share before it leaves your device. People in the room can read it. The SyncView server can’t.</p>
    <aside><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></svg><div><strong>Keep the invite private</strong><br>Anyone with the link and password can ask to join. Hosts can require approval or close the room to new guests. Share the password separately.</div></aside>
    <section><h2>What friends see</h2><p>Your name, status, messages and reactions, plus the video link, title, playback controls and queue. Each person streams directly from the video site.</p></section>
    <section><h2>What the server sees</h2><p>Room and member IDs, connection times, room settings, event types and message sizes. Cloudflare uses your IP address to route traffic and limit requests.</p></section>
    <section><h2>What stays on file</h2><p>The server keeps hashed access credentials and the latest encrypted video link, title, playback position and queue. It saves no chat history.</p></section>
    <section><h2>When rooms close</h2><p>Rooms expire after 24 hours or 10 minutes empty, whichever comes first. The host can end a room sooner.</p></section>
    <section><h2>Fullscreen chat</h2><p>This optional chat box appears inside the video page. The site could capture your keystrokes. Use the extension popup for private conversations on sites you don’t trust.</p></section>
    <section><h2>Saved moments</h2><p>If you turn on “Keep saved moments”, this browser remembers timestamps for up to 30 videos. It uses a fingerprint of each link to find them again. Turn it off to clear them.</p></section><section><h2>On a shared browser</h2><p>When you leave as a guest, SyncView keeps a rejoin shortcut in this browser session for up to 10 minutes. Anyone using this profile can use it. Choose <strong>Forget</strong> to remove it.</p></section>`
      : `<p class="lead">Open SyncView in your browser toolbar and choose Join room.</p>
    <section><h2>Missing the invite?</h2><p>Copy the full address from this tab and paste it into the extension. Keep the link private.</p></section>
    <section><h2>Need SyncView?</h2><p>Ask your host for the extension and install it in this browser.</p></section><a href="/privacy">Your privacy</a>`
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title} | SyncView</title>
    <style>
    :root{color-scheme:light dark;--bg:#fafafa;--text:#111;--sub:#505054;--line:#ddd;--card:#efefef}
    @media(prefers-color-scheme:dark){:root{--bg:#101011;--text:#fafafa;--sub:#bcbcc2;--line:#303033;--card:#1e1e21}}
    body{margin:0;background:var(--bg);color:var(--text);font:15px/1.6 system-ui}
    main{max-width:700px;padding:32px 6vw 48px;margin:auto}
    header,aside{display:flex;align-items:center;gap:10px}
    header{font-weight:700;letter-spacing:-.05em;font-size:20px}
    header span{margin-left:auto;font-size:12px;color:var(--sub);letter-spacing:0;font-weight:500}
    h1{font-size:clamp(38px,6vw,56px);line-height:1.1;letter-spacing:-.06em;margin:44px 0 14px}
    p{margin:0;color:var(--sub)}.lead{font-size:18px;max-width:620px;line-height:1.5}
    aside{background:var(--card);border-radius:18px;margin:26px 0 12px;padding:20px;align-items:flex-start;gap:16px;color:var(--sub)}
    svg{flex:none}aside svg{margin-top:2px}strong,a,svg{color:var(--text)}
    section{display:grid;grid-template-columns:31% auto;gap:16px;padding:20px 0}
    section+section{border-top:1px solid var(--line)}
    h2{font-size:16px;letter-spacing:-.025em;margin:0}
    @media(max-width:650px){section{display:block}h2{margin-bottom:6px}main{padding-top:22px}}
    ${indicators ? guideStyle : ''}</style>
    <main class="${indicators ? 'guide' : ''}"><header><svg width="34" height="26" viewBox="0 0 40 30"><path fill="currentColor" fill-rule="evenodd" d="M0 15Q20 -11 40 15Q20 41 0 15M16 8V22L27 15Z"/></svg>SyncView${indicators ? '<a href="/privacy">Privacy</a>' : privacy ? '<a style="margin-inline-start:auto;font-size:14px;letter-spacing:0" href="/indicators">Connection indicators</a>' : '<span>No ads or analytics</span>'}</header><h1>${title}</h1>${body}</main></html>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  )
}

export default {
  async fetch(request, env) {
    if (request.method !== 'GET') return new Response(null, { status: 405 })
    const path = new URL(request.url).pathname
    if (path === '/indicators' || path === '/indicators/') return page(false, true)
    if (path === '/privacy' || path === '/') return page(true)
    if (/^\/j\/[\w-]{22}$/.test(path)) return page(false)
    const room = /^\/ws\/([\w-]{22})$/.exec(path)?.[1]
    if (!room) return new Response(null, { status: 404 })
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
      return new Response(null, { status: 426 })
    const key = request.headers.get('CF-Connecting-IP') ?? 'local'
    // Each upgrade allows a single authentication attempt, including on room creation.
    if (
      !(await env.CONNECT.limit({ key })).success ||
      !(await env.ADMISSION.limit({ key: key + '/' + room })).success
    )
      return new Response('Too many attempts. Try again in a minute.', { status: 429 })
    return env.ROOMS.getByName(room).fetch(request)
  },
} satisfies ExportedHandler<Env>

type Message = Record<string, unknown>
type Peer = {
  pending?: { id: string; tokenHash: string; until: number }
  id?: string
  seen: number
  count: number
  since: number
  status?: Message
}
type Session = { id: string; tokenHash: string; seq: number; until?: number }
type State = {
  expires: number
  verifier: ArrayBuffer
  host: string
  revoked?: boolean
  approval?: boolean
  handoff?: boolean
  locked: boolean
  hostOnly: boolean
  wait: boolean
  sessions: Session[]
  emptySince?: number
}

const grace = 90_000
const expiry = 600_000
const maxMembers = 12
const credentials = /^[\w-]{43}$/
const digest = (value: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
const peer = (socket: WebSocket): Peer => socket.deserializeAttachment()
const exact = (m: Message, fields: string) =>
  Object.keys(m).sort().join(' ') === fields.split(' ').sort().join(' ')

function send(socket: WebSocket, message: Message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
}

function fail(socket: WebSocket, message: string, code?: number) {
  send(socket, { type: 'error', message })
  if (code) socket.close(code, message)
}

export class Room extends DurableObject<Env> {
  private kv = this.ctx.storage.kv
  private room = this.kv.get<State>('room')

  async fetch() {
    if (this.ctx.getWebSockets().length >= maxMembers + 8)
      return new Response('Too many connections', { status: 429 })
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ seen: Date.now(), since: 0, count: 0 })
    const deadline = Date.now() + 15_000
    const alarm = await this.ctx.storage.getAlarm()
    if (!alarm || alarm > deadline) await this.ctx.storage.setAlarm(deadline)
    return new Response(null, { status: 101, webSocket: client })
  }

  private active() {
    return this.ctx.getWebSockets().filter((s) => s.readyState === WebSocket.OPEN && peer(s).id)
  }

  private broadcast(message: Message, except?: WebSocket) {
    for (const s of this.active()) if (s !== except) send(s, message)
  }

  private publish(except?: WebSocket) {
    if (!this.room) return
    this.kv.put('room', this.room)
    const { host, locked, hostOnly, wait } = this.room
    const members = this.active().map((s) => peer(s).id)
    const offline = this.room.sessions.filter((session) => session.until).map((session) => session.id)
    const summary = {
      host,
      locked,
      hostOnly,
      wait,
      members,
      offline,
      approval: !!this.room.approval,
      revoked: !!this.room.revoked,
      handoff: this.room.handoff !== false,
    }
    this.broadcast({ type: 'room', ...summary }, except)
    return summary
  }

  private requests() {
    const host = this.active().find((s) => peer(s).id === this.room?.host)
    if (host)
      send(host, {
        type: 'requests',
        ids: this.ctx.getWebSockets().flatMap((s) => {
          const pending = peer(s).pending
          return pending && pending.until > Date.now() && s.readyState === WebSocket.OPEN
            ? [pending.id]
            : []
        }),
      })
  }

  private rejectWaiting() {
    for (const s of this.ctx.getWebSockets()) {
      const p = peer(s)
      if (!p.pending) continue
      delete p.pending
      s.serializeAttachment(p)
      fail(s, 'Join request closed.', 4003)
    }
  }

  private async enter(s: WebSocket, m: Message) {
    if (
      !exact(m, 'type auth token') ||
      (m.type !== 'create' && m.type !== 'join') ||
      typeof m.auth !== 'string' ||
      !credentials.test(m.auth) ||
      typeof m.token !== 'string' ||
      !credentials.test(m.token)
    )
      return fail(s, 'Invalid credentials.', 4003)
    const [verifier, hash] = await Promise.all([digest(m.auth), digest(m.token)])
    if (s.readyState !== WebSocket.OPEN) return
    const tokenHash = btoa(String.fromCharCode(...new Uint8Array(hash)))
    const id = crypto.randomUUID()
    if (m.type === 'create') {
      if (this.room) return fail(s, 'Room already exists.', 4003)
      this.room = {
        verifier,
        host: id,
        locked: false,
        hostOnly: false,
        wait: false,
        sessions: [],
        expires: Date.now() + 86_400_000,
      }
    }
    const room = this.room
    if (!room || Date.now() >= room.expires) return fail(s, 'Room has ended.', 4004)
    if (!crypto.subtle.timingSafeEqual(room.verifier, verifier))
      return fail(s, 'Check your invite and password.', 4003)
    this.admit(s, room, tokenHash, id, false)
  }

  private admit(s: WebSocket, room: State, tokenHash: string, id: string, approved: boolean) {
    let session = room.sessions.find((item) => item.tokenHash === tokenHash)
    if (!session) {
      if (room.revoked) return fail(s, 'Invite revoked.', 4003)
      if (room.locked) return fail(s, 'Room is locked.', 4003)
      if (room.sessions.length >= maxMembers) return fail(s, 'Room is full.', 4003)
      if (room.approval && !approved) {
        const until = Date.now() + 90000
        s.serializeAttachment({ ...peer(s), pending: { id, tokenHash, until } })
        send(s, { type: 'waiting', id })
        this.requests()
        return
      }
      session = { id, tokenHash, seq: 0 }
      room.sessions.push(session)
    }
    for (const old of this.active()) {
      if (peer(old).id === session.id) {
        old.serializeAttachment({ ...peer(old), id: undefined })
        old.close(4003, 'Reconnected elsewhere.')
      }
    }
    if (room.emptySince && !room.sessions.some((item) => item.id === room.host && !item.until)) {
      const owner = room.sessions.find((item) => item.id === room.host)
      if (owner?.until && owner.until <= Date.now() && session.id !== room.host) {
        if (room.handoff === false) return fail(s, 'Room has ended.', 4004)
        room.host = session.id
      }
    }
    delete session.until
    delete room.emptySince
    s.serializeAttachment({ ...peer(s), id: session.id })
    const summary = this.publish(s)
    const snapshot = ['media', 'play', 'queue'].map((key) => this.kv.get<Message>(key))
    snapshot.push(...this.active().map((socket) => peer(socket).status))
    send(s, {
      type: 'welcome',
      now: Date.now(),
      id: session.id,
      lastSeq: session.seq,
      ...summary,
      snapshot: snapshot.filter(Boolean),
    })
    if (room.approval && session.id === room.host) this.requests()
  }

  async webSocketMessage(s: WebSocket, raw: string | ArrayBuffer) {
    const now = Date.now()
    const p = peer(s)
    if (typeof raw !== 'string' || raw.length > 16384) return fail(s, 'Invalid frame.', 4002)
    if (now - p.since >= 1000) {
      p.since = now
      p.count = 0
    }
    if (++p.count > 20) return fail(s, 'Slow down and reconnect.', 4008)
    p.seen = now
    s.serializeAttachment(p)
    let m: Message
    try {
      m = JSON.parse(raw)
    } catch {
      return fail(s, 'Invalid JSON.', 4002)
    }
    if (!m || typeof m !== 'object' || Array.isArray(m)) return fail(s, 'Invalid message.', 4002)
    if (p.pending) {
      if (m.type === 'ping' && Number.isFinite(m.at)) return send(s, { type: 'pong', at: m.at, now })
      return fail(s, 'Waiting for approval.', 4003)
    }
    if (!p.id) return this.ctx.blockConcurrencyWhile(() => this.enter(s, m))
    const room = this.room
    const session = room?.sessions.find((item) => item.id === p.id)
    if (!room || !session) return fail(s, 'Room has ended.', 4004)
    if (m.type === 'ping' && exact(m, 'type at') && Number.isFinite(m.at))
      return send(s, { type: 'pong', at: m.at, now })
    if (m.type === 'resync' && exact(m, 'type'))
      return send(s, { type: 'position', packet: this.kv.get<Message>('play') ?? null })
    if (m.type === 'leave' && exact(m, 'type')) {
      this.depart(s, true)
      s.close(1000)
      return
    }
    const host = room.host === p.id
    if (m.type === 'data') {
      if (
        !exact(m, 'type sender kind seq iv cipher') ||
        m.sender !== p.id ||
        typeof m.kind !== 'string' ||
        !['media', 'queue', 'play', 'status', 'chat', 'reaction'].includes(m.kind) ||
        typeof m.iv !== 'string' ||
        !/^[\w-]{16}$/.test(m.iv) ||
        typeof m.cipher !== 'string' ||
        !/^[\w-]{22,16000}$/.test(m.cipher) ||
        typeof m.seq !== 'number' ||
        !Number.isSafeInteger(m.seq) ||
        m.seq <= session.seq
      )
        return fail(s, 'Invalid or repeated event.')
      if (!host && (m.kind === 'media' || m.kind === 'queue' || (room.hostOnly && m.kind === 'play')))
        return fail(s, 'Only the host can do that.')
      session.seq = m.seq
      this.kv.put('room', room)
      if (m.kind === 'media') this.kv.delete('play')
      if (['media', 'queue', 'play'].includes(m.kind)) this.kv.put(m.kind, m)
      if (m.kind === 'status') {
        if (raw.length > 4096) return fail(s, 'Status too long.')
        s.serializeAttachment({ ...p, status: m })
      }
      return this.broadcast(m, s)
    }
    if (!host) return fail(s, 'Only the host can do that.')
    if (
      m.type === 'decide' &&
      exact(m, 'type id accept') &&
      typeof m.accept === 'boolean' &&
      typeof m.id === 'string'
    ) {
      const guest = this.ctx.getWebSockets().find((sock) => peer(sock).pending?.id === m.id)
      if (!guest || guest.readyState !== WebSocket.OPEN) return this.requests()
      const pending = peer(guest).pending!
      guest.serializeAttachment({ ...peer(guest), pending: undefined })
      if (!m.accept || pending.until <= now) fail(guest, 'Join request declined.', 4003)
      else this.admit(guest, room, pending.tokenHash, pending.id, true)
      return this.requests()
    }
    if (m.type === 'revoke' && exact(m, 'type')) {
      room.revoked = true
      room.locked = true
      this.rejectWaiting()
      this.publish()
      return this.requests()
    }
    if (
      m.type === 'policy' &&
      exact(m, 'type approval handoff') &&
      typeof m.approval === 'boolean' &&
      typeof m.handoff === 'boolean'
    ) {
      room.approval = m.approval
      room.handoff = m.handoff
      if (!room.approval) this.rejectWaiting()
      this.publish()
      return this.requests()
    }
    if (m.type === 'end' && exact(m, 'type')) return this.end()
    if (
      m.type === 'transfer' &&
      exact(m, 'type id') &&
      typeof m.id === 'string' &&
      this.active().some((socket) => peer(socket).id === m.id)
    ) {
      room.host = m.id
    } else if (
      m.type === 'settings' &&
      exact(m, 'type locked hostOnly wait') &&
      typeof m.locked === 'boolean' &&
      typeof m.hostOnly === 'boolean' &&
      typeof m.wait === 'boolean'
    ) {
      room.locked = !!room.revoked || m.locked
      if (room.locked) this.rejectWaiting()
      room.hostOnly = m.hostOnly
      room.wait = m.wait
    } else return fail(s, 'Invalid command.')
    this.publish()
    if (room.approval) this.requests()
  }

  private depart(socket: WebSocket, explicit = false) {
    const room = this.room
    const p = peer(socket)
    if (p.pending) {
      socket.serializeAttachment({ ...p, pending: undefined })
      this.requests()
      return
    }
    if (!p.id || !room) return
    socket.serializeAttachment({ ...p, id: undefined })
    const session = room.sessions.find((item) => item.id === p.id)
    if (!session) return
    if (explicit) {
      room.sessions = room.sessions.filter((item) => item !== session)
      if (!room.sessions.length) return this.end()
      if (room.host === p.id) room.host = this.active().map((s) => peer(s).id)[0] ?? room.sessions[0].id
    } else session.until = Date.now() + grace
    if (!this.active().length) room.emptySince = Date.now()
    this.publish()
  }

  webSocketClose(s: WebSocket) {
    this.depart(s)
  }
  webSocketError(s: WebSocket) {
    this.depart(s)
  }

  private end() {
    this.rejectWaiting()
    this.room = undefined
    for (const key of ['room', 'media', 'play', 'queue']) this.kv.delete(key)
    for (const socket of this.active()) fail(socket, 'Room has ended.', 4004)
  }

  alarm() {
    const now = Date.now()
    let next = now + 60_000
    for (const s of this.ctx.getWebSockets()) {
      const p = peer(s)
      const deadline = p.pending?.until ?? p.seen + (p.id ? expiry : 15_000)
      if (deadline <= now) {
        this.depart(s)
        s.close(4008, 'Connection timed out.')
      } else next = Math.min(next, deadline)
    }
    const room = this.room
    if (room && (now >= room.expires || (room.emptySince && now >= room.emptySince + expiry))) this.end()
    else if (room && !room.emptySince) {
      if (
        room.handoff === false &&
        room.sessions.some((s) => s.id === room.host && s.until && s.until <= now)
      )
        return this.end()
      const previous = room.sessions.length
      room.sessions = room.sessions.filter((item) => !item.until || item.until > now)
      if (!room.sessions.some((item) => item.id === room.host))
        room.host = this.active().map((s) => peer(s).id)[0] ?? room.sessions[0]?.id
      if (previous !== room.sessions.length) {
        this.publish()
        if (room.approval) this.requests()
      }
    }
    if (this.room) {
      next = Math.min(next, this.room.expires)
      if (this.room.emptySince) next = Math.min(next, this.room.emptySince + expiry)
      else for (const session of this.room.sessions) next = Math.min(next, session.until ?? next)
    }
    if (this.room || this.ctx.getWebSockets().length) return this.ctx.storage.setAlarm(next)
  }
}
