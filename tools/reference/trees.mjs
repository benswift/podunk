import { readFileSync } from 'node:fs'
import { MST, MemoryBlockstore } from '@atproto/repo'
import { parseCid } from '@atproto/lex-data'

const maps = JSON.parse(readFileSync(0, 'utf8'))
const roots = []
for (const records of maps) {
  let tree = await MST.create(new MemoryBlockstore())
  for (const [key, cid] of Object.entries(records)) {
    tree = await tree.add(key, parseCid(cid))
  }
  roots.push((await tree.getPointer()).toString())
}
console.log(JSON.stringify(roots))
