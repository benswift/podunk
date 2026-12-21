import { readFileSync } from 'node:fs'
import { readCarWithRoot, BlockMap } from '@atproto/car'
import { parseCid } from '@atproto/lex-data'
import { MemoryBlockstore, MST } from '@atproto/repo'

const { fixture, archive } = JSON.parse(readFileSync(0, 'utf8'))
const { keys, adds, dels, leafValue, rootBeforeCommit, rootAfterCommit, blocksInProof } = fixture
const leaf = parseCid(leafValue)
let full = await MST.create(new MemoryBlockstore())
for (const key of keys) full = await full.add(key, leaf)
for (const key of adds) full = await full.add(key, leaf)
for (const key of dels) full = await full.delete(key)
const expected = new BlockMap()
for (const key of [...adds, ...dels]) expected.addBlocks(await full.getCoveringProof(key))

function* permutations(remaining) {
  if (!remaining.length) yield []
  for (const key of remaining) {
    for (const rest of permutations(remaining.filter(k => k !== key))) yield [key, ...rest]
  }
}

async function verify() {
  const { root, blocks } = await readCarWithRoot(Buffer.from(archive, 'base64'))
  if (root.toString() !== rootAfterCommit || blocks.size !== expected.size) return false
  for (const cid of blocksInProof) if (!blocks.has(parseCid(cid))) return false
  for (const { cid, bytes } of expected) {
    if (!blocks.has(cid) || !Buffer.from(bytes).equals(blocks.get(cid))) return false
  }
  for (const order of permutations([...adds, ...dels])) {
    let tree = MST.load(new MemoryBlockstore(blocks), root)
    for (const key of order) tree = adds.includes(key) ? await tree.delete(key) : await tree.add(key, leaf)
    if ((await tree.getPointer()).toString() !== rootBeforeCommit) return false
  }
  return true
}

try {
  process.stdout.write(await verify() ? 'PASS' : 'FAIL')
} catch (error) {
  console.error(error)
  process.stdout.write('FAIL')
}
