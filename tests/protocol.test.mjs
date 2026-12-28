import test from 'node:test'
import assert from 'node:assert/strict'
import { random, derive, seal, open, media, parseInvite } from '../extension/lib/protocol.ts'

test('only matching room keys can read authenticated content', async () => {
  const room = random(16), secret = random()
  const a = await derive(room, secret, 'river')
  const b = await derive(room, secret, 'river')
  const c = await derive(room, secret, 'lake')
  assert.equal(a.auth, b.auth)
  assert.notEqual(a.auth, c.auth)
  assert.notEqual(a.auth, a.key)
  const packet = await seal(a.key, room, 'abc', 1, 'chat', 'hello')
  assert.equal(await open(b.key, room, packet), 'hello')
  await assert.rejects(open(c.key, room, packet))
  for (const change of [{seq:2},{sender:'def'},{kind:'reaction'},{cipher:'bad'}])
    await assert.rejects(open(b.key, room, {...packet,...change}))
})

test('rejects unsafe media and lookalike invitation origins', () => {
  for(const url of ['javascript:alert(1)','https://localhost','https://127.0.0.1','https://a@b.org','http://a.org','https://[::1]/','https://192.168.1.1'])
    assert.throws(()=>media(url, 'test'))
  const url = 'https://relay.example/j/'+random(16)+'#'+random()
  assert.ok(parseInvite(url,'https://relay.example'))
  assert.throws(()=>parseInvite(url,'https://relay.example.org'))
})
