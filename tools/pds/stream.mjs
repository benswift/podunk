import assert from 'node:assert/strict'
import { once, on } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { decodeAll } from '@atproto/lex-cbor'
import { readCarWithRoot } from '@atproto/car'
import { getSigningDidKey } from '@atproto/common-web'
import { MemoryBlockstore, Repo, verifyDiffCar, verifyRepoCar } from '@atproto/repo'

// The first number is that of the earliest event the server still holds.
const [base, dir, phase, earliest, seen] = process.argv.slice(2)
const first = Number(earliest)
assert.ok(Number.isSafeInteger(first))
const service = new URL(base)
assert.equal(service.hostname, '127.0.0.1')
const did = 'did:web:repository.test'
const collection = 'app.example.record'
const endpoint = 'ws://' + service.host + '/xrpc/com.atproto.sync.subscribeRepos'
const checkpoint = join(dir, 'frame.bin')
const token = readFileSync(join(dir, 'access.token'), 'utf8').trim()
const controller = new AbortController()
const timeout = setTimeout(() => controller.abort(), 10000)

async function rejectUpgrade(url, status) {
  const socket = new WebSocket(url)
  const [, response] = await once(socket, 'unexpected-response', { signal: controller.signal })
  assert.equal(response.statusCode, status)
  response.resume()
  socket.on('error', () => {})
  socket.terminate()
}

async function connect(cursor) {
  const url = endpoint + (cursor === undefined ? '' : '?cursor=' + cursor)
  const socket = new WebSocket(url)
  const queue = on(socket, 'message', { signal: controller.signal })
  await once(socket, 'open')
  return {
    socket,
    async read() {
      const { value: [raw, binary] } = await queue.next()
      assert.ok(binary)
      const [header, body, ...extra] = decodeAll(raw)
      assert.deepEqual(extra, [])
      return { raw, header, body }
    },
    async close() {
      const done = once(socket, 'close', { signal: controller.signal })
      socket.close()
      assert.equal((await done)[0], 1000)
      await queue.return()
    },
  }
}

async function outdated(live) {
  const { header, body } = await live.read()
  assert.deepEqual(header, { op: 1, t: '#info' })
  assert.equal(body.name, 'OutdatedCursor')
}

// An account that is new to this server announces itself with three events.
async function opening(live) {
  const identity = await live.read()
  assert.deepEqual(identity.header, { op: 1, t: '#identity' })
  assert.deepEqual(identity.body, { did, seq: first, time: identity.body.time })
  assert.ok(Number.isFinite(Date.parse(identity.body.time)))
  const account = await live.read()
  assert.deepEqual(account.header, { op: 1, t: '#account' })
  assert.deepEqual(account.body, { did, active: true, seq: first + 1, time: account.body.time })
  const sync = await live.read()
  assert.deepEqual(sync.header, { op: 1, t: '#sync' })
  assert.equal(sync.body.seq, first + 2)
  assert.equal((await readCarWithRoot(sync.body.blocks)).blocks.size, 1)
  return sync.body
}

async function write(text) {
  const response = await fetch(base + '/xrpc/com.atproto.repo.putRecord', {
    method: 'POST', signal: controller.signal,
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ repo: did, collection, rkey: 'one', record: { $type: collection, text } }),
  })
  assert.equal(response.status, 200)
  return response.json()
}

if (phase === 'deactivate' || phase === 'activate') {
  const endpoint = base + '/xrpc/com.atproto.'
  async function transition(active, status = 200, bearer = token, body = '{}') {
    const res = await fetch(endpoint + 'server.' + (active ? 'activateAccount' : 'deactivateAccount'), {
      method: 'POST', headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
      body: active ? undefined : body,
    })
    assert.equal(res.status, status)
    if (status === 200) assert.equal((await res.arrayBuffer()).byteLength, 0)
    else assert.ok((await res.json()).error)
  }
  const status = async () => (await fetch(endpoint + 'sync.getRepoStatus?did=' + did)).json()
  const inactive = { did, active: false, status: 'deactivated' }
  const live = await connect(phase === 'activate' ? 0 : undefined)
  async function account(seq, active) {
    const { header, body } = await live.read()
    assert.deepEqual(header, { op: 1, t: '#account' })
    assert.ok(Number.isFinite(Date.parse(body.time)))
    assert.deepEqual(body, { ...(active ? {did, active} : inactive), seq, time:body.time })
  }
  if (phase === 'deactivate') {
    await transition(false, 401, 'invalid')
    await transition(false, 400, token, '{"deleteAfter":"bad"}')
    await transition(false, 200, token, '{"deleteAfter":"2030-01-01T00:00:00Z"}')
    // The opening events and one write come before the change.
    await account(first + 4, false)
    await transition(false)
    assert.deepEqual(await status(), inactive)
  } else {
    assert.deepEqual(await status(), inactive)
    await account(first, false)
    await transition(true, 401, 'invalid')
    await transition(true)
    await account(first + 1, true)
    const sync = await live.read()
    assert.equal(sync.header.t, '#sync')
    assert.equal(sync.body.seq, first + 2)
    await transition(true)
    assert.equal((await status()).active, true)
    await write('after activation')
    const next = await live.read()
    assert.equal(next.header.t, '#commit')
    assert.equal(next.body.seq, first + 3)
  }
  await live.close()
  clearTimeout(timeout)
  process.exit(0)
}

if (phase === 'expired') {
  // A cursor of 0 asks for the oldest event. Any other cursor from before
  // the window has missed something.
  for (const cursor of [0, first - 1, first - 2]) {
    const replay = await connect(cursor)
    if (cursor === first - 2) await outdated(replay)
    for (let offset = 0; offset < 64; offset++) {
      const { header, body } = await replay.read()
      assert.equal(header.t, offset === 0 ? '#sync' : '#commit')
      assert.equal(body.seq, first + offset)
    }
    await replay.close()
  }
  clearTimeout(timeout)
  process.exit(0)
}

// A subscriber that followed the account elsewhere comes back with its cursor.
if (phase === 'imported') {
  const cursor = Number(seen)
  assert.ok(cursor < first)
  const live = await connect(cursor)
  await outdated(live)
  const latest = await fetch(base + '/xrpc/com.atproto.sync.getLatestCommit?did=' + did)
  assert.equal((await opening(live)).rev, (await latest.json()).rev)
  await write('after the import')
  const { header, body } = await live.read()
  assert.equal(header.t, '#commit')
  assert.equal(body.seq, first + 3)
  await live.close()
  clearTimeout(timeout)
  process.exit(0)
}

// Podunk 0.2.0 numbered events from 1. This version drops them and goes on from
// the last number with the head. 0.2.0 never announced the identity, so this
// version does.
if (phase === 'older') {
  assert.equal(first, 4)
  const live = await connect(first - 1)
  const sync = await live.read()
  assert.deepEqual(sync.header, { op: 1, t: '#sync' })
  assert.equal(sync.body.seq, first)
  const { root, blocks } = await readCarWithRoot(sync.body.blocks)
  assert.equal(blocks.size, 1)
  const latest = await fetch(base + '/xrpc/com.atproto.sync.getLatestCommit?did=' + did)
  assert.deepEqual(await latest.json(), { cid: root.toString(), rev: sync.body.rev })
  const identity = await live.read()
  assert.deepEqual(identity.header, { op: 1, t: '#identity' })
  assert.equal(identity.body.seq, first + 1)
  await write('after the upgrade')
  const { header, body } = await live.read()
  assert.equal(header.t, '#commit')
  assert.equal(body.seq, first + 2)
  await live.close()
  clearTimeout(timeout)
  process.exit(0)
}

const key = getSigningDidKey(await (await fetch(base + '/.well-known/did.json')).json())
const bytes = new Uint8Array(await (await fetch(base + '/xrpc/com.atproto.sync.getRepo?did=' + did)).arrayBuffer())
await verifyRepoCar(bytes, did, key)
const { root, blocks } = await readCarWithRoot(bytes)
const repo = await Repo.load(new MemoryBlockstore(blocks), root)
if (phase === 'limits') {
  const live = await connect()
  const writes = Array.from({ length: 201 }, (_, i) => ({
    $type: 'com.atproto.repo.applyWrites#create',
    collection, rkey: String(i), value: { $type: collection, text: String(i) },
  }))
  async function batch(items, expected) {
    const res = await fetch(base + '/xrpc/com.atproto.repo.applyWrites', {
      method: 'POST', signal: controller.signal,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ repo: did, writes: items }),
    })
    assert.equal(res.status, expected)
    return res.json()
  }
  assert.equal((await batch(writes, 400)).error, 'InvalidRequest')
  const oversized = { ...writes[0], value: { $type: collection, text: 'a'.repeat(1000000) } }
  assert.equal((await batch([oversized], 400)).error, 'InvalidRequest')
  // Records are capped at 1024 entries per list or map and 65 levels.
  const members = n => Object.fromEntries(Array.from({ length: n }, (_, i) => ['k' + i, i]))
  const nested = n => Array.from({ length: n }).reduce(inner => [inner], 0)
  const shaped = (fields, i) => ({ ...writes[i], value: { $type: collection, ...fields } })
  const beyond = [{ v: Array(1025).fill(0) }, members(1024), { v: nested(64) }].map(shaped)
  for (const item of beyond) assert.equal((await batch([item], 400)).error, 'InvalidRequest')
  const unchanged = await fetch(base + '/xrpc/com.atproto.sync.getRepo?did=' + did)
  assert.deepEqual(new Uint8Array(await unchanged.arrayBuffer()), bytes)
  const largest = [{ v: Array(1024).fill(0) }, members(1023), { v: nested(63) }].map(shaped)
  const made = await batch([...largest, ...writes.slice(largest.length, 200)], 200)
  const { header, body } = await live.read()
  assert.equal(header.t, '#commit')
  assert.equal(body.seq, first + 3)
  assert.equal(body.tooBig, false)
  assert.equal(body.ops.length, 200)
  assert.ok(body.blocks.length <= 2000000)
  assert.equal((await verifyDiffCar(repo, body.blocks, did, key)).commit.cid.toString(), made.commit.cid)
  await live.close()
  clearTimeout(timeout)
  console.log('Verified 200-operation commit after rejecting oversized writes without advancing the stream')
  process.exit(0)
}

for (const query of ['cursor=-1', 'cursor=1&cursor=2', 'cursor=bad', 'cursor=9007199254740992']) {
  await rejectUpgrade(endpoint + '?' + query, 400)
}
// Numbers start at the present time in microseconds.
assert.ok(Math.abs(Date.now() * 1000 - first) < 60e6)
const live = await connect(phase === 'first' ? undefined : first + 2)
if (phase === 'resume') {
  const replay = await live.read()
  assert.deepEqual(replay.raw, readFileSync(checkpoint))
  assert.equal(replay.body.commit.toString(), root.toString())
}
const second = await connect()
const pong = once(live.socket, 'pong', { signal: controller.signal })
live.socket.ping('check')
assert.equal((await pong)[0].toString(), 'check')
const made = await write(phase)
const { raw, header, body } = await live.read()
assert.deepEqual(header, { op: 1, t: '#commit' })
assert.equal(body.seq, first + (phase === 'first' ? 3 : 4))
assert.equal(body.repo, did)
assert.equal(body.commit.toString(), made.commit.cid)
assert.equal(body.prevData.toString(), repo.commit.data.toString())
assert.equal(body.ops[0].action, phase === 'first' ? 'create' : 'update')
assert.equal(body.ops[0].cid.toString(), made.cid)
assert.equal((await verifyDiffCar(repo, body.blocks, did, key)).commit.cid.toString(), made.commit.cid)
assert.deepEqual((await second.read()).raw, raw)
if (phase === 'first') writeFileSync(checkpoint, raw)
await second.close()
await live.close()
if (phase === 'resume') {
  const genesis = await connect(0)
  await opening(genesis)
  assert.equal((await genesis.read()).body.seq, first + 3)
  assert.equal((await genesis.read()).body.seq, first + 4)
  await genesis.close()
  const future = await connect(first + 5)
  const error = await future.read()
  assert.deepEqual(error.header, { op: -1 })
  assert.equal(error.body.error, 'FutureCursor')
}
clearTimeout(timeout)
