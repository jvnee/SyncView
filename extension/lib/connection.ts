import { open, seal, senderKeys, type Kind, type Packet } from './protocol'

export type Credentials = { room: string; auth: string; key: string; token: string }
export type Summary = {
  host: string
  cohosts?: string[]
  approval?: boolean
  handoff?: boolean
  revoked?: boolean
  offline?: string[]
  members: string[]
  locked: boolean
  hostOnly: boolean
  wait: boolean
}
type Welcome = Summary & {
  type: 'welcome'
  playAck?: boolean
  id: string
  snapshot: Packet[]
  lastSeq: number
  now: number
}
type Incoming =
  | { type: 'requests'; ids: string[] }
  | { type: 'waiting'; id: string }
  | { type: 'playAck'; seq: number }
  | Welcome
  | (Summary & { type: 'room' })
  | Packet
  | { type: 'pong'; at: number; now: number }
  | { type: 'error'; message: string }
  | { type: 'position'; packet: Packet | null }
export interface Events {
  requests: (ids: string[]) => void
  waiting: (code: string) => void
  summary: (room: Summary, id?: string) => void
  data: (sender: string, kind: Kind, value: unknown, snapshot: boolean) => void
  ready: (created: boolean) => void
  resync: () => void
  error: (message: string, fatal: boolean) => void
}

export function roomSocket(origin: string, room: string) {
  return new WebSocket(origin.replace(/^http/, 'ws') + '/ws/' + room)
}

export class Connection {
  private socket?: WebSocket
  private timer?: ReturnType<typeof setTimeout>
  private attempts = 0
  private seq = 0
  private supportsPlayAck = false
  private pendingPlay = 0
  private id = ''
  private history = new Map<string, number>()
  private pending = Promise.resolve()
  private rtt = Infinity
  get latency() {
    return Number.isFinite(this.rtt) ? this.rtt : undefined
  }
  offset = 0
  private readonly keys: ReturnType<typeof senderKeys>
  constructor(
    private origin: string,
    private credentials: Credentials,
    private events: Events,
  ) {
    this.keys = senderKeys(credentials.key)
  }

  connect(create = false, opening?: WebSocket) {
    this.close()
    this.rtt = Infinity
    const { auth, room, token } = this.credentials
    const ws = (this.socket =
      opening && opening.readyState <= WebSocket.OPEN ? opening : roomSocket(this.origin, room))
    let inbox = Promise.resolve()
    let last = Date.now()
    this.timer = setInterval(() => {
      if (Date.now() - last > 55000) ws.close()
      else this.send({ type: 'ping', at: Date.now() })
    }, 20000)
    const admit = () => {
      if (ws !== this.socket || ws.readyState !== WebSocket.OPEN) return
      ws.send(
        JSON.stringify({
          type: create ? 'start' : 'join',
          auth,
          token,
        }),
      )
    }
    if (ws.readyState === WebSocket.OPEN) admit()
    else ws.onopen = admit
    ws.onmessage = (event) => {
      last = Date.now()
      inbox = inbox
        .then(async () => {
          if (ws !== this.socket || typeof event.data !== 'string' || event.data.length > 150000) return
          const m: Incoming = JSON.parse(event.data)
          if (m.type === 'requests' && Array.isArray(m.ids)) return this.events.requests(m.ids)
          if (m.type === 'waiting' && typeof m.id === 'string')
            return this.events.waiting(m.id.slice(0, 8))
          if (m.type === 'playAck') {
            if (m.seq === this.pendingPlay) this.pendingPlay = 0
            return
          }
          if (m.type === 'error') {
            if (this.pendingPlay) {
              this.pendingPlay = 0
              this.send({ type: 'resync' })
            }
            return this.events.error(m.message, false)
          }
          if (m.type === 'pong') {
            const delay = Date.now() - m.at
            if (delay >= 0 && delay <= this.rtt + 100 && Number.isFinite(m.now)) {
              this.rtt = delay
              this.offset = m.now - m.at - delay / 2
            }
            return
          }
          if (m.type === 'position') {
            if (this.pendingPlay) return
            if (m.packet?.kind === 'play') await this.receive(ws, m.packet, true)
            if (ws === this.socket) this.events.resync()
            return
          }
          if (m.type === 'data') return this.receive(ws, m, false)
          if (m.type !== 'welcome' && m.type !== 'room') return
          if (
            !Array.isArray(m.members) ||
            m.members.length > 12 ||
            !m.members.every((id) => typeof id === 'string') ||
            typeof m.host !== 'string' ||
            ![m.wait, m.locked, m.hostOnly].every((x) => typeof x === 'boolean')
          )
            return
          if (m.type === 'room') return this.events.summary(m)
          if (!Number.isFinite(m.now) || !m.members.includes(m.id) || !Array.isArray(m.snapshot)) return
          this.offset = m.now - Date.now()
          this.supportsPlayAck = m.playAck === true
          this.id = m.id
          this.seq = Math.max(this.seq, m.lastSeq || 0)
          this.attempts = 0
          this.history.clear()
          // Decrypt independently but commit in relay order, including media before playback.
          const decoded = await Promise.allSettled(
            m.snapshot.slice(0, 15).map((p) => open(this.keys, room, p)),
          )
          if (ws !== this.socket) return
          this.events.summary(m, m.id)
          this.send({ type: 'ping', at: Date.now() })
          for (const [index, result] of decoded.entries()) {
            if (result.status !== 'fulfilled') continue
            const packet = m.snapshot[index]!
            try {
              this.history.set(packet.sender, Math.max(packet.seq, this.history.get(packet.sender) ?? 0))
              this.events.data(packet.sender, packet.kind, result.value, true)
            } catch {
              /* A bad snapshot must not block admission. */
            }
          }
          if (ws === this.socket) this.events.ready(!!create && m.host === m.id)
        })
        .catch(() => this.events.error('Ignored an invalid room message.', false))
    }
    ws.onclose = (event) => {
      if (this.socket !== ws) return
      this.close()
      if ([4002, 4003, 4004].includes(event.code)) {
        this.events.error(event.reason || 'Room closed.', true)
        return
      }
      this.events.error(
        this.attempts > 2 ? 'Relay unavailable or at capacity. Retrying…' : 'Reconnecting…',
        false,
      )
      // Spread retries across the backoff window after a widespread outage.
      const limit = Math.min(30000, 2000 * 2 ** Math.min(this.attempts++, 4))
      const delay = limit * (0.5 + Math.random() * 0.5)
      this.timer = setTimeout(() => this.connect(this.id ? false : create), delay)
    }
  }

  private async receive(ws: WebSocket, p: Packet, snapshot: boolean) {
    const { room } = this.credentials
    const last = this.history.get(p.sender) ?? 0
    if (!snapshot && p.seq <= last) return
    // The relay orders commands and acknowledgments on the same socket.
    // Earlier playback cannot supersede our latest optimistic local action.
    if (p.kind === 'play' && this.pendingPlay) return
    const value = await open(this.keys, room, p)
    if (ws !== this.socket) return
    if (p.kind === 'play' && this.pendingPlay) return
    this.history.set(p.sender, Math.max(last, p.seq))
    this.events.data(p.sender, p.kind, value, snapshot)
  }

  publish(kind: Kind, value: unknown) {
    const ws = this.socket
    if (ws?.readyState !== WebSocket.OPEN || !this.id) return
    const { room } = this.credentials
    const seq = ++this.seq
    if (kind === 'play' && this.supportsPlayAck) this.pendingPlay = seq
    this.pending = this.pending
      .then(async () => {
        if (ws !== this.socket) return
        const packet = await seal(this.keys, room, this.id, seq, kind, value)
        if (ws === this.socket) this.send(packet)
      })
      .catch(() => {
        if (ws !== this.socket) return
        if (this.pendingPlay === seq) {
          this.pendingPlay = 0
          this.send({ type: 'resync' })
        }
        this.events.error('Could not send that update. Try a shorter message.', false)
      })
  }

  send(message: object) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message))
  }

  close() {
    this.pendingPlay = 0
    this.supportsPlayAck = false
    clearTimeout(this.timer)
    this.socket?.close()
    this.socket = undefined
  }
}
