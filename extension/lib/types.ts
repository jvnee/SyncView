export type Media = { url: string; title: string }
export type Play = { time: number; paused: boolean; rate: number; at: number }
export type Member = { id: string; name: string; status: string; ready?: boolean; suggestion?: Media }
export interface State {
  recent?: { site: string; until: number }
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
  members: Member[]
  locked: boolean
  hostOnly: boolean
  wait: boolean
  overlay: boolean
  auto: boolean
  chat: { name: string; text: string; at: number; own: boolean }[]
  queue: Media[]
  videos: string[]
  index: number
  following: boolean
  passwordSet: boolean
}
