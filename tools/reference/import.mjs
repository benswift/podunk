// Read repositories that Cinch signed. Standard input holds a list of them.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readCarWithRoot } from '@atproto/car'
import { formatDidKey } from '@atproto/crypto'
import { MemoryBlockstore, Repo, verifyRepoCar } from '@atproto/repo'

const samples = JSON.parse(readFileSync(0, 'utf8'))
assert.equal(samples.length, 6)
for (const { algorithm, did, rev, publicKey, car, records } of samples) {
  const key = formatDidKey(algorithm, Buffer.from(publicKey, 'base64'))
  const bytes = Buffer.from(car, 'base64')
  await verifyRepoCar(bytes, did, key)
  const { blocks, root } = await readCarWithRoot(bytes)
  const repo = await Repo.load(new MemoryBlockstore(blocks), root)
  assert.equal(repo.did, did)
  assert.equal(repo.commit.rev, rev)
  const loaded = {}
  for await (const { collection, rkey, record } of repo.walkRecords()) {
    loaded[collection + '/' + rkey] = record
  }
  assert.deepEqual(loaded, records)
}
