import { DurableObject } from 'cloudflare:workers'

interface Env {
  ROOMS: DurableObjectNamespace<Room>
  CONNECT: RateLimit
  ADMISSION: RateLimit
}

function page(privacy: boolean) {
  const title = privacy ? 'Your privacy' : 'Join a watch party'
  const body = privacy
    ? `
    <p>SyncView sends encrypted video links, titles, playback events, names, chat, reactions, status and queue entries to your room. Everyone with a valid invite and any required password can read shared content. Keep your invite private.</p>
    <p>The relay sees room and member IDs, connection times, event categories, message sizes and room settings. Cloudflare processes your IP address for networking and rate limits. The relay stores hashed access credentials and the latest encrypted playback, video and queue state. It keeps no chat history.</p>
    <p>Rooms expire after 24 hours or ten minutes with nobody connected. Hosts can end a room sooner. No ads or analytics. Each viewer connects to their video provider directly.</p>`
    : `
    <p>Open SyncView in your browser toolbar. If the invite doesn't appear, copy the full address above and paste it into SyncView.</p>
    <p>You'll need the extension installed in this browser. Ask your host for the current build if you don't have it yet.</p>
    <a href="/privacy">Privacy</a>`
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title} | SyncView</title>
    <style>body{margin:12vh auto;padding:24px;max-width:32rem;font:17px/1.6 system-ui;color:#121212;background:#fafafa}a,b{color:#191919}h1{letter-spacing:-.04em;line-height:1.15}@media(prefers-color-scheme:dark){body{color:#eeeeee;background:#151515}a,b{color:#ffffff}}</style>
    <main><b>SyncView</b><h1>${title}</h1>${body}</main></html>`,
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
type Peer = { id?: string; seen: number; count: number; since: number; status?: Message }
type Session = { id: string; tokenHash: string; seq: number; until?: number }
type State = {
  expires: number
  verifier: ArrayBuffer
  host: string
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
    const summary = { host, locked, hostOnly, wait, members }
    this.broadcast({ type: 'room', ...summary }, except)
    return summary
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
    let session = room.sessions.find((item) => item.tokenHash === tokenHash)
    if (!session) {
      if (room.locked) return fail(s, 'Room is locked.', 4003)
      if (room.sessions.length >= maxMembers) return fail(s, 'Room is full.', 4003)
      session = { id, tokenHash, seq: 0 }
      room.sessions.push(session)
    }
    for (const old of this.active()) {
      if (peer(old).id === session.id) {
        old.serializeAttachment({ ...peer(old), id: undefined })
        old.close(4003, 'Reconnected elsewhere.')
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
      room.locked = m.locked
      room.hostOnly = m.hostOnly
      room.wait = m.wait
    } else return fail(s, 'Invalid command.')
    this.publish()
  }

  private depart(socket: WebSocket, explicit = false) {
    const room = this.room
    const p = peer(socket)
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
    this.room = undefined
    for (const key of ['room', 'media', 'play', 'queue']) this.kv.delete(key)
    for (const socket of this.active()) fail(socket, 'Room has ended.', 4004)
  }

  alarm() {
    const now = Date.now()
    let next = now + 60_000
    for (const s of this.ctx.getWebSockets()) {
      const p = peer(s)
      const deadline = p.seen + (p.id ? expiry : 15_000)
      if (deadline <= now) {
        this.depart(s)
        s.close(4008, 'Connection timed out.')
      } else next = Math.min(next, deadline)
    }
    const room = this.room
    if (room && (now >= room.expires || (room.emptySince && now >= room.emptySince + expiry))) this.end()
    else if (room && !room.emptySince) {
      const previous = room.sessions.length
      room.sessions = room.sessions.filter((item) => !item.until || item.until > now)
      if (!room.sessions.some((item) => item.id === room.host)) room.host = room.sessions[0]?.id
      if (previous !== room.sessions.length) this.publish()
    }
    if (this.room) {
      next = Math.min(next, this.room.expires)
      if (this.room.emptySince) next = Math.min(next, this.room.emptySince + expiry)
      else for (const session of this.room.sessions) next = Math.min(next, session.until ?? next)
    }
    if (this.room || this.ctx.getWebSockets().length) return this.ctx.storage.setAlarm(next)
  }
}
