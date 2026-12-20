import assert from 'node:assert/strict'
import { createPublicKey, ECDH } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readCarWithRoot } from '@atproto/car'
import { formatDidKey } from '@atproto/crypto'
import { MemoryBlockstore, Repo, verifyRepoCar } from '@atproto/repo'

const [pem, did] = process.argv.slice(2)
const { x, y } = createPublicKey(readFileSync(pem)).export({ format: 'jwk' })
const point = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')])
const key = formatDidKey('ES256', ECDH.convertKey(point, 'prime256v1', undefined, undefined, 'compressed'))
for (const { archive, head, records } of JSON.parse(readFileSync(0, 'utf8'))) {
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
}
