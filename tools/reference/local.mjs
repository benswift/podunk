import assert from 'node:assert/strict'
import { createPublicKey, ECDH } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readCarWithRoot } from '@atproto/car'
import { formatDidKey } from '@atproto/crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { decodeAll, encode } from '@atproto/lex-cbor'
import { MemoryBlockstore, Repo, verifyRepoCar, verifyDiffCar, DataDiff } from '@atproto/repo'

const [pem, did] = process.argv.slice(2)
const { x, y } = createPublicKey(readFileSync(pem)).export({ format: 'jwk' })
const point = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')])
const key = formatDidKey('ES256', ECDH.convertKey(point, 'prime256v1', undefined, undefined, 'compressed'))
let previous
for (const { archive, head, records, seq, time } of JSON.parse(readFileSync(0, 'utf8'))) {
  const bytes = Buffer.from(archive, 'base64')
  await verifyRepoCar(bytes, did, key)
  const { blocks, root } = await readCarWithRoot(bytes)
  const repo = await Repo.load(new MemoryBlockstore(blocks), root)
  assert.equal(root.toString(), head.cid)
  assert.equal(repo.commit.rev, head.rev)
  const actual = {}
  for await (const { collection, rkey, record } of repo.walkRecords()) {
    actual[collection + '/' + rkey] = record
  }
  assert.deepEqual(actual, records)
  if (previous) {
    assert.equal(seq, previous.seq + 1)
    assert.equal(new Date(time).toISOString(), time)
    const args = ['event', did, key, String(seq), time]
    const frame = execFileSync('.work/verify', [...args, previous.archive, archive], { timeout: 5000 })
    const repeat = execFileSync('.work/verify', [...args, previous.archive, archive], { timeout: 5000 })
    assert.deepEqual(repeat, frame)
    const messages = [...decodeAll(frame)]
    assert.equal(messages.length, 2)
    const [header, body] = messages
    assert.deepEqual(header, { op: 1, t: '#commit' })
    assert.deepEqual(Buffer.concat([encode(header), encode(body)]), frame)
    const diff = await DataDiff.of(repo.data, previous.repo.data)
    const ops = [
      ...diff.addList().map(({ key, cid }) => ({ action: 'create', path: key, cid })),
      ...diff.updateList().map(({ key, cid, prev }) => ({ action: 'update', path: key, cid, prev })),
      ...diff.deleteList().map(({ key, cid }) => ({ action: 'delete', path: key, cid: null, prev: cid })),
    ]
    const expected = { seq, time, repo: did, commit: root, rev: head.rev, since: previous.repo.commit.rev,
      prevData: previous.repo.commit.data, ops, blobs: [], blocks: body.blocks, tooBig: false, rebase: false }
    const byPath = (a, b) => a.path.localeCompare(b.path)
    ops.sort(byPath)
    body.ops.sort(byPath)
    assert.deepEqual(Buffer.from(encode(expected)), Buffer.from(encode(body)))
    const verified = await verifyDiffCar(previous.repo, body.blocks, did, key)
    assert.equal(verified.commit.cid.toString(), head.cid)
    assert.equal(verified.writes.length, ops.length)
    const corrupted = Buffer.from(archive, 'base64')
    corrupted[corrupted.length - 1] ^= 1
    for (const [params, expected] of [
      [[...args, archive, previous.archive], 1],
      [[...args, archive, archive], 1],
      [[...args, previous.archive, corrupted.toString('base64')], 1],
      [['event', did, key, '0', time, previous.archive, archive], 1],
      [['event', did, key, String(seq), 'bad-time', previous.archive, archive], 2],
    ]) {
      const result = spawnSync('.work/verify', params, { timeout: 5000 })
      assert.equal(result.status, expected)
      assert.equal(result.stdout.length, 0)
    }
  }
  previous = { archive, repo, seq }
}
