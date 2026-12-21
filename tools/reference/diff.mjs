import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { DataDiff, MemoryBlockstore, MST } from '@atproto/repo'
import { parseCid } from '@atproto/lex-data'

const fixtures = JSON.parse(readFileSync('vendor/interop/firehose/commit-proof-fixtures.json'))
const cids = fixtures.map(f => f.rootAfterCommit)
const link = cid => ({ $link: cid.toString() })
const sorted = ops => ops.sort((a, b) => a.path.localeCompare(b.path))
const run = (a, b) => execFileSync('.work/syntax', ['diff', JSON.stringify({ before: a, after: b })], { encoding: 'utf8', timeout: 5000 })
async function tree(index) {
  let mst = await MST.create(new MemoryBlockstore())
  for (const [key, value] of Object.entries(index)) mst = await mst.add(key, parseCid(value))
  return mst
}

const original = Object.fromEntries(Array.from({ length: 80 }, (_, i) =>
  ['app.example.record/' + i, cids[i % cids.length]]))
const changed = { ...original }
for (let i = 0; i < 100; i += 2) {
  const path = 'app.example.record/' + i
  if (i % 4 === 0) delete changed[path]
  else changed[path] = cids[(i + 1) % cids.length]
}
for (const [a, b] of [[{}, original], [original, changed], [changed, original], [original, {}], [changed, changed]]) {
  const diff = await DataDiff.of(await tree(b), await tree(a))
  const expected = [
    ...diff.addList().map(({ key, cid }) => ({ action: 'create', path: key, cid: link(cid) })),
    ...diff.updateList().map(({ key, cid, prev }) => ({ action: 'update', path: key, cid: link(cid), prev: link(prev) })),
    ...diff.deleteList().map(({ key, cid }) => ({ action: 'delete', path: key, cid: null, prev: link(cid) })),
  ]
  assert.deepEqual(sorted(JSON.parse(run(a, b))), sorted(expected))
}
for (const invalid of [{ bad: cids[0] }, { 'app.example.record/key': 'bad' }, []]) {
  assert.equal(run(invalid, {}), 'invalid')
  assert.equal(run({}, invalid), 'invalid')
}
console.log('Five repository diffs matched DataDiff including previous CIDs')
