import assert from 'node:assert/strict'
import { AtpAgent } from '@atproto/api'

const [service, did] = process.argv.slice(2)
assert.equal(new URL(service).hostname, '127.0.0.1')
const headers = { authorization: 'Bearer ' + process.env.TEST_ACCESS }
const sync = new AtpAgent({ service }).com.atproto.sync
const list = async (params = {}) =>
  (await sync.listBlobs({ did, ...params })).data
const send = async (op, body, type = 'application/json') => {
  const result = await fetch(service + '/xrpc/com.atproto.repo.' + op, {
    method: 'POST',
    headers: { ...headers, 'content-type': type },
    body,
  })
  assert.equal(result.status, 200)
  return result.json()
}
const blobs = []
for (const data of [
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDvGAAAAAElFTkSuQmCC',
]) {
  const { blob } = await send(
    'uploadBlob',
    Buffer.from(data, 'base64'),
    'image/png',
  )
  blobs.push(blob)
}
assert.deepEqual(await list(), { cids: [] })
const collection = 'example.test.photo'
const target = (rkey) => ({ repo: did, collection, rkey })
for (const [rkey, image] of [
  ['one', blobs[0]],
  ['two', blobs[1]],
  ['three', blobs[0]],
  ['four', blobs[1]],
]) {
  await send(
    'createRecord',
    JSON.stringify({ ...target(rkey), record: { $type: collection, image } }),
  )
}
const [a, b] = blobs.map((x) => x.ref.$link).sort()
assert.deepEqual(await list(), { cids: [a, b], cursor: b })
assert.deepEqual(await list({ limit: 1 }), { cids: [a], cursor: a })
assert.deepEqual(await list({ limit: 1, cursor: a }), { cids: [b], cursor: b })
assert.deepEqual(await list({ cursor: b }), { cids: [] })
assert.deepEqual(await list({ limit: 2 }), { cids: [a, b], cursor: b })
assert.deepEqual(await list({ limit: 1000 }), { cids: [a, b], cursor: b })
for (const limit of [0, 1001])
  await assert.rejects(list({ limit }), (e) => e.status === 400)
await send('deleteRecord', JSON.stringify(target('one')))
assert.deepEqual(await list(), { cids: [a, b], cursor: b })
await send('deleteRecord', JSON.stringify(target('three')))
assert.deepEqual((await list()).cids, [blobs[1].ref.$link])
await send('deleteRecord', JSON.stringify(target('two')))
assert.deepEqual((await list()).cids, [blobs[1].ref.$link])
await send('deleteRecord', JSON.stringify(target('four')))
assert.deepEqual(await list(), { cids: [] })
console.log('Verified blob reference counts, pagination, limits and deletion')
