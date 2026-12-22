import assert from 'node:assert/strict'
import { once, on } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { decodeAll } from '@atproto/lex-cbor'
import { readCarWithRoot } from '@atproto/car'
import { getSigningDidKey } from '@atproto/common-web'
import { MemoryBlockstore, Repo, verifyDiffCar, verifyRepoCar } from '@atproto/repo'

const [base, dir, phase] = process.argv.slice(2)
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
      const done = once(socket, 'close')
      socket.close()
      assert.equal((await done)[0], 1000)
      await queue.return()
    },
  }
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

if (phase === 'expired') {
  const first = Number(process.argv[5])
  const replay = await connect(0)
  const info = await replay.read()
  assert.deepEqual(info.header, { op: 1, t: '#info' })
  assert.equal(info.body.name, 'OutdatedCursor')
  for (let offset = 0; offset < 64; offset++) {
    const { header, body } = await replay.read()
    assert.equal(header.t, offset === 0 ? '#sync' : '#commit')
    assert.equal(body.seq, first + offset)
  }
  await replay.close()
  clearTimeout(timeout)
  process.exit(0)
}

const key = getSigningDidKey(await (await fetch(base + '/.well-known/did.json')).json())
const bytes = new Uint8Array(await (await fetch(base + '/xrpc/com.atproto.sync.getRepo?did=' + did)).arrayBuffer())
await verifyRepoCar(bytes, did, key)
const { root, blocks } = await readCarWithRoot(bytes)
const repo = await Repo.load(new MemoryBlockstore(blocks), root)
for (const query of ['cursor=-1', 'cursor=1&cursor=2', 'cursor=bad', 'cursor=9007199254740992']) {
  await rejectUpgrade(endpoint + '?' + query, 400)
}
const live = await connect(phase === 'first' ? undefined : 1)
if (phase === 'resume') {
  const replay = await live.read()
  assert.deepEqual(replay.raw, readFileSync(checkpoint))
  assert.equal(replay.body.commit.toString(), root.toString())
}
await rejectUpgrade(endpoint, 503)
const pong = once(live.socket, 'pong')
live.socket.ping('check')
assert.equal((await pong)[0].toString(), 'check')
const made = await write(phase)
const { raw, header, body } = await live.read()
assert.deepEqual(header, { op: 1, t: '#commit' })
assert.equal(body.seq, phase === 'first' ? 2 : 3)
assert.equal(body.repo, did)
assert.equal(body.commit.toString(), made.commit.cid)
assert.equal(body.prevData.toString(), repo.commit.data.toString())
assert.equal(body.ops[0].action, phase === 'first' ? 'create' : 'update')
assert.equal(body.ops[0].cid.toString(), made.cid)
assert.equal((await verifyDiffCar(repo, body.blocks, did, key)).commit.cid.toString(), made.commit.cid)
if (phase === 'first') writeFileSync(checkpoint, raw)
await live.close()
if (phase === 'resume') {
  const genesis = await connect(0)
  const sync = await genesis.read()
  assert.deepEqual(sync.header, { op: 1, t: '#sync' })
  assert.equal(sync.body.seq, 1)
  assert.equal((await readCarWithRoot(sync.body.blocks)).blocks.size, 1)
  assert.equal((await genesis.read()).body.seq, 2)
  assert.equal((await genesis.read()).body.seq, 3)
  await genesis.close()
  const future = await connect(999)
  const error = await future.read()
  assert.deepEqual(error.header, { op: -1 })
  assert.equal(error.body.error, 'FutureCursor')
}
clearTimeout(timeout)
