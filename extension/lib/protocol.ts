const utf8 = new TextEncoder()
const { subtle } = crypto
const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
const decode = (s: string) =>
  Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
export const random = (size = 32) => encode(crypto.getRandomValues(new Uint8Array(size)))

export async function namedInvite(origin: string, input: string, password: string) {
  const name = input.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')
  if (!/^[\p{L}\p{N} _-]{1,48}$/u.test(name))
    throw Error('Use a room name up to 48 characters or paste the full invite link.')
  if (!password.trim()) throw Error('Enter the room password.')
  if (password.trim().length < 8) throw Error('Named rooms need a password of at least 8 characters.')
  const hash = async (label: string) =>
    new Uint8Array(await subtle.digest('SHA-256', utf8.encode('syncview/named/' + label + '/' + name)))
  const [id, seed] = await Promise.all([hash('room'), hash('seed')])
  return origin + '/j/' + encode(id.slice(0, 16)) + '#' + encode(seed)
}

export function parseInvite(input: string, origin: string) {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw Error('Check the full invite link.')
  }
  if (
    !url ||
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.search ||
    !/^\/j\/[\w-]{22}$/.test(url.pathname) ||
    !/^#[\w-]{43}$/.test(url.hash)
  )
    throw Error('Check the full invite link.')
  return { room: url.pathname.slice(3), secret: url.hash.slice(1) }
}

export async function derive(room: string, secret: string, password: string) {
  const salt = password
    ? await subtle.deriveBits(
        {
          name: 'PBKDF2',
          hash: 'SHA-256',
          salt: decode(room),
          iterations: 600000,
        },
        await subtle.importKey('raw', utf8.encode(password.normalize('NFC')), 'PBKDF2', false, [
          'deriveBits',
        ]),
        256,
      )
    : new ArrayBuffer(32)
  const root = await subtle.importKey('raw', decode(secret), 'HKDF', false, ['deriveBits'])
  async function expand(label: string) {
    const info = utf8.encode('syncview/v1/' + label + '/' + room)
    return encode(
      new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, root, 256)),
    )
  }
  return { auth: await expand('auth'), key: await expand('content') }
}

export const kinds = ['media', 'play', 'queue', 'chat', 'reaction', 'status'] as const
export type Kind = (typeof kinds)[number]
export type Packet = {
  type: 'data'
  sender: string
  seq: number
  kind: Kind
  iv: string
  cipher: string
}

type Keys = (sender: string) => Promise<CryptoKey>

// Each connection owns its keys. Bound memory even as members come and go.
export function senderKeys(secret: string): Keys {
  const keys = new Map<string, CryptoKey>()
  return async (sender) => {
    const hit = keys.get(sender)
    if (hit) return hit
    const key = await senderKey(secret, sender)
    if (keys.size >= 12) keys.delete(keys.keys().next().value!)
    keys.set(sender, key)
    return key
  }
}

async function senderKey(key: string | Keys, sender: string) {
  if (typeof key === 'function') return key(sender)
  const root = await subtle.importKey('raw', decode(key), 'HKDF', false, ['deriveKey'])
  return subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: utf8.encode(sender),
      info: utf8.encode('syncview/v1/sender'),
    },
    root,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

function params(room: string, { sender, seq, kind, iv }: Omit<Packet, 'cipher' | 'type'>) {
  return {
    name: 'AES-GCM',
    iv: decode(iv),
    additionalData: utf8.encode(JSON.stringify([1, room, sender, kind, seq])),
  }
}

export async function seal(
  key: string | Keys,
  room: string,
  sender: string,
  seq: number,
  kind: Kind,
  value: unknown,
): Promise<Packet> {
  const header = { sender, seq, kind, iv: random(12) }
  const payload = utf8.encode(JSON.stringify(value))
  if (payload.length > 11500) throw Error('This message is too large.')
  const cipher = await subtle.encrypt(params(room, header), await senderKey(key, sender), payload)
  return { type: 'data', ...header, cipher: encode(new Uint8Array(cipher)) }
}

export async function open(key: string | Keys, room: string, p: Packet) {
  if (
    !kinds.includes(p.kind) ||
    p.type !== 'data' ||
    !Number.isSafeInteger(p.seq) ||
    p.seq < 1 ||
    !/^[\w-]{1,64}$/.test(p.sender) ||
    !/^[\w-]{16}$/.test(p.iv) ||
    typeof p.cipher !== 'string' ||
    p.cipher.length > 16000
  )
    throw Error('Invalid message')
  const bytes = await subtle.decrypt(params(room, p), await senderKey(key, p.sender), decode(p.cipher))
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}

export function media(input: string, title: string) {
  const url = new URL(input)
  const host = url.hostname.replace(/\.$/, '')
  if (
    typeof input !== 'string' ||
    input.length > 2048 ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !host.includes('.') ||
    /(^|\.)localhost$|\.local$|\.internal$|^\d+\.\d+\.\d+\.\d+$|:/.test(host)
  )
    throw Error('Choose a public HTTPS video page.')
  url.hash = ''
  if (/(^|\.)youtube\.com$|^youtu\.be$/.test(host)) {
    for (const k of [...url.searchParams.keys()])
      if (!['v', 'list', 'index'].includes(k)) url.searchParams.delete(k)
  }
  return { url: url.href, title: typeof title === 'string' ? title.slice(0, 150) : host }
}
