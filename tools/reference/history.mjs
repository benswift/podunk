import { readFileSync } from 'node:fs'
import { MST, MemoryBlockstore } from '@atproto/repo'
import { parseCid } from '@atproto/lex-data'

const edits = JSON.parse(readFileSync(0, 'utf8'))
let tree = await MST.create(new MemoryBlockstore())
const roots = []
for (const [action, key, cid] of edits) {
  switch (action) {
    case 'add': tree = await tree.add(key, parseCid(cid)); break
    case 'update': tree = await tree.update(key, parseCid(cid)); break
    case 'delete': tree = await tree.delete(key); break
    default: throw new Error(action)
  }
  roots.push((await tree.getPointer()).toString())
}
console.log(JSON.stringify(roots))
