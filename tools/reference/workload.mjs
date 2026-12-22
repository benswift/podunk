import { writeFileSync } from 'node:fs'
import { blocksToCarFile } from '@atproto/car'
import { P256Keypair } from '@atproto/crypto'
import { MemoryBlockstore, Repo } from '@atproto/repo'

const [did, file, count, size] = process.argv.slice(2)
const key = await P256Keypair.create()
const collection = 'app.example.record'
const writes = Array.from({ length: Number(count) }, (_, index) => ({
  action: 'create',
  collection,
  rkey: String(index),
  record: { $type: collection, index, text: 'x'.repeat(Number(size)) },
}))
const commit = await Repo.formatInitCommit(
  new MemoryBlockstore(), did, key, writes, '3jzfcijpj2z2a',
)
writeFileSync(file, await blocksToCarFile(commit.cid, commit.newBlocks))
console.log(JSON.stringify({ key: key.did(), cid: commit.cid.toString() }))
