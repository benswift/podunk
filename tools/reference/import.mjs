import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readCarWithRoot } from '@atproto/car'
import { formatDidKey } from '@atproto/crypto'
import { MemoryBlockstore, Repo, verifyRepoCar } from '@atproto/repo'

const did = 'did:web:repository.test'
const rev = '3jzfcijpj2z2a'
let passed = 0
for (const alg of ['ES256', 'ES256K']) {
  for (const count of [0, 1, 12]) {
    const records = Object.fromEntries(Array.from({ length: count }, (_, i) =>
      ['app.example.record/' + i, { $type: 'app.example.record', message: 'hello 🐦', i }]))
    const output = execFileSync('.work/verify', ['init', alg, did, rev, JSON.stringify(records)], { timeout: 5000 })
    const { publicKey, car } = JSON.parse(output)
    const key = formatDidKey(alg, Buffer.from(publicKey, 'base64'))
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
    passed++
  }
}
console.log(passed, 'Cinch repositories verified and read by TypeScript')
