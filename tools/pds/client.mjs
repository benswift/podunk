import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import { join } from 'node:path'
import { AtpAgent } from '@atproto/api'

const [service, dir, phase] = process.argv.slice(2)
assert.equal(new URL(service).hostname, '127.0.0.1')
const agent = new AtpAgent({ service })
const did = 'did:web:repository.test'
const collection = 'app.bsky.feed.post'
const target = { repo: did, collection, rkey: '3jzfcijpj2z2a' }
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const file = join(dir, 'client.json')
const read = name => readFileSync(join(dir, name))
const check = (token, scope) => {
  const [head, payload, signature] = token.split('.')
  assert.equal(createHmac('sha256', read('session.key')).update(head + '.' + payload).digest('base64url') === signature, true)
  const claims = JSON.parse(Buffer.from(payload, 'base64url'))
  assert.equal(claims.sub, did)
  assert.equal(claims.scope, scope)
  assert.ok(claims.exp > Date.now() / 1000)
}
const rejected = async (name, token, method) => {
  const res = await fetch(service + '/xrpc/com.atproto.server.' + name,
    { method, headers: { authorization: 'Bearer ' + token } })
  assert.equal(res.status, 401)
}

if (phase === 'create') {
  const identifier = read('account.handle').toString()
  await assert.rejects(agent.login({ identifier, password: 'incorrect' }), e => e.status === 401)
  await agent.login({ identifier, password: read('app-password').toString().trim() })
  assert.equal(agent.session.did, did)
  check(agent.session.accessJwt, 'com.atproto.access')
  check(agent.session.refreshJwt, 'com.atproto.refresh')
  assert.equal((await agent.com.atproto.server.getSession()).data.handle, identifier)
  await rejected('refreshSession', agent.session.accessJwt, 'POST')
  await rejected('getSession', agent.session.refreshJwt, 'GET')
  const { data: { blob } } = await agent.uploadBlob(image, { encoding: 'image/png' })
  assert.equal(blob.size, image.length)
  const cid = blob.ref.toString()
  await assert.rejects(agent.com.atproto.sync.getBlob({ did, cid }), e => e.error === 'BlobNotFound')
  const record = { $type: collection, text: 'local test', createdAt: new Date().toISOString(),
    embed: { $type: 'app.bsky.embed.images', images: [{ image: blob, alt: 'pixel' }] } }
  const api = agent.com.atproto.repo
  const invalid = e => e.status === 400
  await assert.rejects(api.createRecord({ ...target, rkey: 'picture', record }), invalid)
  for (const patch of [{ createdAt: undefined }, { createdAt: 'bad' }, { text: 'a'.repeat(301) }]) {
    await assert.rejects(api.createRecord({ ...target, record: { ...record, ...patch } }), invalid)
  }
  const made = await api.createRecord({ ...target, record, validate: true })
  const value = { ...record, text: 'a'.repeat(301) }
  await assert.rejects(api.putRecord({ ...target, record: value }), invalid)
  await assert.rejects(api.applyWrites({ repo: did, writes: [
    { $type: 'com.atproto.repo.applyWrites#update', collection, rkey: target.rkey, value },
  ] }), invalid)
  assert.equal((await api.getRecord(target)).data.cid, made.data.cid)
  assert.equal(made.data.uri, 'at://' + did + '/' + collection + '/' + target.rkey)
  const createdAt = record.createdAt
  const examples = [
    ['app.bsky.actor.profile', 'self', { displayName: 'e\u0301'.repeat(64) }, { displayName: 'x'.repeat(65) }],
    ['app.bsky.graph.follow', target.rkey, { subject: 'did:web:peer.test', createdAt }, { subject: 'peer.test', createdAt }],
    ['app.bsky.feed.like', target.rkey, { subject: { uri: made.data.uri, cid: made.data.cid }, createdAt }, { subject: { uri: made.data.uri }, createdAt }],
  ]
  for (const [type, rkey, good, bad] of examples) {
    const params = { repo: did, collection: type, rkey }
    await assert.rejects(api.createRecord({ ...params, record: { $type: type, ...bad } }), invalid)
    const saved = await api.createRecord({ ...params, record: { $type: type, ...good }, validate: true })
    await api.deleteRecord({ ...params, swapRecord: saved.data.cid })
  }
  writeFileSync(file, JSON.stringify({ session: agent.session, cid, root: made.data.cid }), { mode: 0o600, flag: 'wx' })
} else {
  const { session, cid, root } = JSON.parse(readFileSync(file))
  await agent.resumeSession(session)
  await rejected('refreshSession', session.refreshJwt, 'POST')
  await rejected('getSession', session.accessJwt, 'GET')
  const { data } = await agent.com.atproto.repo.getRecord(target)
  assert.equal(data.cid, root)
  assert.equal(data.value.embed.images[0].image.ref.toString(), cid)
  const fetched = await agent.com.atproto.sync.getBlob({ did, cid })
  assert.deepEqual(Buffer.from(fetched.data), image)
  await agent.com.atproto.repo.deleteRecord({ ...target, swapRecord: root })
  await assert.rejects(agent.com.atproto.sync.getBlob({ did, cid }), e => e.error === 'BlobNotFound')
  // Exercise the same authenticated client after a process restart.
  const api = agent.com.atproto.repo
  const batchCollection = 'app.example.record'
  const params = { repo: did, collection: batchCollection }
  const change = (action, rkey, text) => ({
    $type: 'com.atproto.repo.applyWrites#' + action,
    collection: batchCollection, rkey,
    ...(text ? { value: { $type: batchCollection, text } } : {}),
  })
  const writes = ['b', 'a', 'c'].map(k => change('create', k, k))
  const batch = await api.applyWrites({ repo: did, writes })
  const before = batch.data.commit.cid
  const { data: page } = await api.listRecords({ ...params, limit: 2 })
  assert.deepEqual(page.records.map(r => r.value.text), ['c', 'b'])
  const more = await api.listRecords({ ...params, cursor: page.cursor })
  assert.deepEqual(more.data.records.map(r => r.value.text), ['a'])
  const invalid = [change('delete', 'a'), change('create', 'c', 'duplicate')]
  await assert.rejects(api.applyWrites({ repo: did, writes: invalid }), e => e.status === 400)
  const after = await agent.com.atproto.sync.getLatestCommit({ did })
  assert.equal(after.data.cid, before)
  const edits = [change('delete', 'b'), change('update', 'c', 'modified')]
  await api.applyWrites({ repo: did, writes: edits, swapCommit: before })
  await assert.rejects(api.applyWrites({ repo: did, writes: edits, swapCommit: before }), e => e.error === 'InvalidSwap')
  const ascending = await api.listRecords({ ...params, reverse: true })
  assert.deepEqual(ascending.data.records.map(r => r.value.text), ['a', 'modified'])
  const last = agent.session
  await agent.logout()
  await rejected('refreshSession', last.refreshJwt, 'POST')
  await rejected('getSession', last.accessJwt, 'GET')
}
