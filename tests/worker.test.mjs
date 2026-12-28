import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

const origin = process.env.TEST_WORKER || 'http://127.0.0.1:8787'
const key = (bytes = 32) => randomBytes(bytes).toString('base64url')

async function connect(t, room, auth, type = 'join', token = key()) {
  const socket = new WebSocket(origin.replace(/^http/, 'ws') + '/ws/' + room)
  t.after(() => socket.close())
  const inbox = []
  let receive
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (receive) {
      const resolve = receive
      receive = undefined
      resolve(message)
    } else inbox.push(message)
  }
  await new Promise((resolve, reject) => {
    socket.onerror = () => reject(new Error('Start the local Worker before running integration tests'))
    socket.onopen = resolve
  })
  const send = (message) => socket.send(JSON.stringify(message))
  send({ type, auth, token })
  return {
    send,
    close: () => socket.close(),
    async next(expected) {
      const message =
        inbox.shift() ??
        (await new Promise((resolve) => {
          receive = resolve
        }))
      assert.equal(message.type, expected, JSON.stringify(message))
      return message
    },
  }
}

test('invite is script-free and private', async () => {
  const response = await fetch(origin + '/j/' + key(16))
  assert.equal(response.status, 200)
  assert.match(response.headers.get('Content-Security-Policy'), /default-src 'none'/)
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer')
  assert.doesNotMatch(await response.text(), /<script/i)
  assert.equal((await fetch(origin + '/privacy')).status, 200)
})

test('room admission, permissions, snapshot, reconnect and closure', { timeout: 12000 }, async (t) => {
  const room = key(16),
    auth = key(),
    token = key()
  const host = await connect(t, room, auth, 'create')
  const { id } = await host.next('welcome')
  await (await connect(t, room, key())).next('error')
  const guest = await connect(t, room, auth, 'join', token)
  const member = await guest.next('welcome')
  assert.equal(member.host, id)
  assert.equal((await host.next('room')).members.length, 2)
  const settings = { type: 'settings', locked: true, hostOnly: true, wait: true }
  guest.send(settings)
  await guest.next('error')
  host.send(settings)
  await host.next('room')
  assert.equal((await guest.next('room')).locked, true)
  await (await connect(t, room, auth)).next('error')
  const frame = { type: 'data', sender: id, kind: 'play', seq: 1, iv: key(12), cipher: key() }
  guest.send(frame)
  await guest.next('error')
  guest.send({ ...frame, sender: member.id })
  await guest.next('error')
  host.send(frame)
  assert.deepEqual(await guest.next('data'), frame)
  guest.send({ type: 'resync' })
  assert.deepEqual((await guest.next('position')).packet, frame)
  host.send(frame)
  await host.next('error')
  guest.close()
  assert.deepEqual((await host.next('room')).offline, [member.id])
  const back = await connect(t, room, auth, 'join', token)
  const welcome = await back.next('welcome')
  assert.equal(welcome.id, member.id)
  assert.deepEqual(welcome.snapshot, [frame])
  await host.next('room')
  host.send({ type: 'transfer', id: member.id })
  assert.equal((await back.next('room')).host, member.id)
  await host.next('room')
  host.send({ type: 'end' })
  await host.next('error')
  back.send({ type: 'end' })
  await host.next('error')
  await (await connect(t, room, auth)).next('error')
})

test('episode changes clear playback while chat stays ephemeral', { timeout: 12000 }, async (t) => {
  const room = key(16),
    auth = key(),
    token = key()
  const host = await connect(t, room, auth, 'create', token)
  const { id } = await host.next('welcome')
  const packet = (kind, seq) => ({ type: 'data', sender: id, kind, seq, iv: key(12), cipher: key() })
  const media = packet('media', 3),
    queue = packet('queue', 4)
  host.send(packet('chat', 1))
  host.send(packet('play', 2))
  host.send(media)
  host.send(queue)
  host.send({ ...packet('status', 5), extra: true })
  await host.next('error')
  host.send({ type: 'ping', at: 42 })
  assert.equal((await host.next('pong')).at, 42)
  const guest = await connect(t, room, auth)
  const welcome = await guest.next('welcome')
  assert.deepEqual(welcome.snapshot, [media, queue])
  const back = await connect(t, room, auth, 'join', token)
  assert.equal((await back.next('welcome')).lastSeq, 4)
  back.send(queue)
  await back.next('error')
  await guest.next('room')
  back.send({ type: 'leave' })
  assert.equal((await guest.next('room')).host, welcome.id)
  guest.send({ type: 'end' })
})

test('indicator guide shows a unique symbol for every state without scripts', async () => {
  const res = await fetch(origin + '/indicators')
  assert.equal(res.status, 200)
  const html = await res.text()
  assert.doesNotMatch(html, /<script/i)
  const paths = [...html.matchAll(/<li[^>]*><svg.*?<path transform="[^"]+" d="([^"]+)"/g)]
  assert.equal(paths.length, 12)
  assert.equal(new Set(paths.map((match) => match[1])).size, 12)
})

test('only the host can admit waiting guests and revoke new access', { timeout: 15000 }, async (t) => {
  const room = key(16),
    auth = key(),
    token = key()
  const host = await connect(t, room, auth, 'create')
  await host.next('welcome')
  host.send({ type: 'policy', approval: true, handoff: false })
  assert.equal((await host.next('room')).handoff, false)
  await host.next('requests')
  const guest = await connect(t, room, auth, 'join', token)
  const { id } = await guest.next('waiting')
  assert.deepEqual((await host.next('requests')).ids, [id])
  host.send({ type: 'decide', id, accept: true })
  assert.equal((await guest.next('welcome')).id, id)
  await host.next('room')
  await host.next('requests')
  const stranger = await connect(t, room, auth)
  const pending = await stranger.next('waiting')
  await host.next('requests')
  guest.send({ type: 'decide', id: pending.id, accept: true })
  await guest.next('error')
  host.send({ type: 'decide', id: pending.id, accept: false })
  await stranger.next('error')
  await host.next('requests')
  host.send({ type: 'revoke' })
  assert.equal((await guest.next('room')).revoked, true)
  await (await connect(t, room, auth)).next('error')
  assert.equal((await (await connect(t, room, auth, 'join', token)).next('welcome')).id, id)
})
