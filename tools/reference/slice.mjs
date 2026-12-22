import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { blocksToCarFile } from '@atproto/car'
import { P256Keypair } from '@atproto/crypto'
import { MemoryBlockstore, Repo, verifyRepoCar } from '@atproto/repo'

const did = 'did:web:repository.test'
const key = await P256Keypair.create()
const dir = mkdtempSync(join(tmpdir(), 'pds-slice-'))
const old = join(dir, 'old.car')
const next = join(dir, 'next.car')

async function archive(writes, revision) {
  const commit = await Repo.formatInitCommit(
    new MemoryBlockstore(),
    did,
    key,
    writes,
    revision,
  )
  return blocksToCarFile(commit.cid, commit.newBlocks)
}

// Starting with an empty tree, the diff covers the entire new archive.
// Vary only the last record's text length to hit the exact byte boundary.
async function size(target) {
  const collection = 'app.example.record'
  const writes = Array.from({ length: 4 }, (_, i) => ({
    action: 'create',
    collection,
    rkey: String(i),
    record: { $type: collection, i, text: 'x'.repeat(500000) },
  }))
  const initial = await archive(writes, '3jzfcijpj2z2b')
  writes[3].record.text = 'x'.repeat(500000 + target - initial.length)
  const car = await archive(writes, '3jzfcijpj2z2b')
  assert.equal(car.length, target)
  await verifyRepoCar(car, did, key.did())
  writeFileSync(next, car)
  const result = spawnSync(
    '.work/verify',
    ['slice', did, key.did(), old, next],
    {
      encoding: 'utf8',
      timeout: 30000,
    },
  )
  if (result.error) throw result.error
  assert.equal(result.signal, null)
  assert.equal(result.stderr, '')
  assert.equal(result.status, target === 2000000 ? 0 : 1)
  assert.equal(result.stdout, target === 2000000 ? String(target) : '')
}

try {
  writeFileSync(old, await archive([], '3jzfcijpj2z2a'))
  await size(2000000)
  await size(2000001)
  console.log('Verified the exact two-million-byte commit slice limit')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
