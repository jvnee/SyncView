import test from 'node:test'
import assert from 'node:assert/strict'
import {
  namedInvite,
  senderKeys,
  random,
  derive,
  seal,
  open,
  media,
  parseInvite,
} from '../extension/lib/protocol.ts'

test('only matching room keys can read authenticated content', async () => {
  const room = random(16),
    secret = random()
  const a = await derive(room, secret, 'river')
  const b = await derive(room, secret, 'river')
  const c = await derive(room, secret, 'lake')
  assert.equal(a.auth, b.auth)
  assert.notEqual(a.auth, c.auth)
  assert.notEqual(a.auth, a.key)
  const packet = await seal(a.key, room, 'abc', 1, 'chat', 'hello')
  assert.equal(await open(b.key, room, packet), 'hello')
  await assert.rejects(open(c.key, room, packet))
  for (const change of [{ seq: 2 }, { sender: 'def' }, { kind: 'reaction' }, { cipher: 'bad' }])
    await assert.rejects(open(b.key, room, { ...packet, ...change }))
})

test('rejects unsafe media and lookalike invitation origins', () => {
  for (const url of [
    'javascript:alert(1)',
    'https://localhost',
    'https://127.0.0.1',
    'https://a@b.org',
    'http://a.org',
    'https://[::1]/',
    'https://192.168.1.1',
  ])
    assert.throws(() => media(url, 'test'))
  const url = 'https://relay.example/j/' + random(16) + '#' + random()
  assert.ok(parseInvite(url, 'https://relay.example'))
  assert.throws(() => parseInvite(url, 'https://relay.example.org'))
})

test('connection keys stay private and work with existing rooms', async () => {
  const secret = random(),
    room = random(16),
    keys = senderKeys(secret)
  const key = await keys('host')
  assert.equal(key.extractable, false)
  assert.equal(await keys('host'), key)
  assert.notEqual(await keys('guest'), key)
  const first = await seal(keys, room, 'host', 1, 'chat', 'hello')
  assert.equal(await open(secret, room, first), 'hello')
  const second = await seal(secret, room, 'host', 2, 'chat', 'again')
  assert.equal(await open(keys, room, second), 'again')
  assert.notEqual(first.iv, second.iv)
  await assert.rejects(open(senderKeys(random()), room, first))
  for (let i = 0; i < 15; i++) await keys('guest' + i)
  assert.notEqual(await keys('host'), key)
  assert.equal(await open(keys, room, first), 'hello')
})

test('room names ignore casing and extra spaces and work without a password', async () => {
  const origin = 'https://example.com'
  const invite = await namedInvite(origin, '  Friday  Night ')
  assert.equal(invite, await namedInvite(origin, 'friday night'))
  assert.notEqual(invite, await namedInvite(origin, 'saturday'))
  assert.equal(parseInvite(invite, origin).room.length, 22)
  const { room, secret } = parseInvite(invite, origin)
  const open = await derive(room, secret, '')
  const locked = await derive(room, secret, 'x')
  assert.notEqual(open.auth, locked.auth)
  await assert.rejects(namedInvite(origin, 'https://bad.example'), /room name/)
})
