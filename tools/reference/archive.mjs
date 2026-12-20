import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { blocksToCarFile, readCarWithRoot } from '@atproto/car'
import { parseCid } from '@atproto/lex-data'
import { MemoryBlockstore, MST } from '@atproto/repo'

const fixtures = JSON.parse(readFileSync(0, 'utf8'))
const archives = []
for (const [records, archive] of fixtures) {
  const { root, blocks } = await readCarWithRoot(Buffer.from(archive, 'base64'))
  const restored = MST.load(new MemoryBlockstore(blocks), root)
  const leaves = await restored.list()
  assert.deepEqual(Object.fromEntries(leaves.map(l => [l.key, l.value.toString()])), records)
  let tree = await MST.create(new MemoryBlockstore())
  for (const [key, cid] of Object.entries(records).reverse()) {
    tree = await tree.add(key, parseCid(cid))
  }
  const expected = await tree.getUnstoredBlocks()
  assert.equal(root.toString(), expected.root.toString())
  assert.equal(blocks.size, expected.blocks.size)
  for (const { cid, bytes } of expected.blocks) {
    assert.deepEqual(Buffer.from(blocks.get(cid)), Buffer.from(bytes))
  }
  const result = await blocksToCarFile(expected.root, expected.blocks)
  archives.push(Buffer.from(result).toString('base64'))
}
console.log(JSON.stringify(archives))
