export type Media = { url: string; title: string }
export type Play = { time: number; paused: boolean; rate: number; at: number }
export type Member = { id: string; name: string; status: string; ready?: boolean; suggestion?: Media }
export interface State {
  approval?: boolean
  handoff?: boolean
  revoked?: boolean
  away?: boolean
  requests?: string[]
  waitingCode?: string
  recent?: { site: string; until: number }
  fullscreenChat: boolean
  subtitles: string
  locale: string
  episode?: boolean
  candidate?: Media
  unread: number
  diagnostics?: { latency?: number; drift?: number; buffered?: number }
  ready: boolean
  suggestion?: Media
  adjustment: number
  muted: boolean
  marks: number[]
  connected: boolean
  connecting: boolean
  error: string
  invite: string
  name: string
  media: Media | null
  id: string
  host: string
  cohosts?: string[]
  members: Member[]
  locked: boolean
  hostOnly: boolean
  wait: boolean
  overlay: boolean
  auto: boolean
  autoShare: boolean
  roomName?: string
  chat: { id: number; name: string; text: string; at: number; own: boolean }[]
  queue: Media[]
  videos: string[]
  index: number
  following: boolean
  passwordSet: boolean
}
export type RoomUpdate = State | { memberId: string; unread: number; message?: State['chat'][number] }
