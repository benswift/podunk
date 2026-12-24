// Recompute the expected results in fixtures/ with the pinned TypeScript and
// Go implementations. The inputs stay as they are. After an upstream update,
// the diff shows what changed.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createECDH, createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { BlockMap, blocksToCarFile, readCarWithRoot } from '@atproto/car'
import { bytesToMultibase, P256Keypair, Secp256k1Keypair, verifySignature } from '@atproto/crypto'
import { cidForLex, encode } from '@atproto/lex-cbor'
import { parseCid } from '@atproto/lex-data'
import { DataDiff, MemoryBlockstore, MST, Repo, verifyRepoCar } from '@atproto/repo'
import { isDatetimeString, isValidUri, parseLanguageString } from '@atproto/syntax'

const base64 = (bytes) => Buffer.from(bytes).toString('base64')
const load = (path) => JSON.parse(readFileSync(path, 'utf8'))
const interop = (name) => load('vendor/interop/' + name)

// One array element to a line keeps the diffs readable.
function render(value) {
  if (Array.isArray(value)) return '[\n' + value.map((item) => JSON.stringify(item)).join(',\n') + '\n]'
  const members = Object.entries(value).map(([key, item]) =>
    JSON.stringify(key) + ': ' + (Array.isArray(item) ? render(item) : JSON.stringify(item)))
  return '{\n' + members.join(',\n') + '\n}'
}
const save = (name, value) => writeFileSync('fixtures/' + name, render(value) + '\n')

async function treeOf(records) {
  let tree = await MST.create(new MemoryBlockstore())
  for (const [key, cid] of Object.entries(records)) tree = await tree.add(key, parseCid(cid))
  return tree
}
const rootOf = async (tree) => (await tree.getPointer()).toString()

async function syntax() {
  // Upstream TypeScript uses .js specifiers for sibling source modules.
  registerHooks({
    resolve(specifier, context, next) {
      const local = specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL?.includes('/.work/atproto/')
      return next(local ? specifier.slice(0, -3) + '.ts' : specifier, context)
    },
  })
  const upstream = (file) => import(`../../.work/atproto/packages/syntax/src/${file}.ts`)
  const valid = {
    datetime: isDatetimeString,
    language: (text) => parseLanguageString(text) !== null,
    uri: isValidUri,
  }
  for (const [file, name] of Object.entries({
    recordkey: 'RecordKey', tid: 'Tid', handle: 'Handle', did: 'Did', nsid: 'Nsid', 'at-identifier': 'AtIdentifier',
  })) valid[name.toLowerCase()] = (await upstream(file))['isValid' + name]
  const { isAtUriString } = await upstream('aturi_validation')
  valid.aturi = (text) => isAtUriString(text, { strict: true })
  valid.path = (text) => {
    const parts = text.split('/')
    return parts.length === 2 && valid.nsid(parts[0]) && valid.recordkey(parts[1])
  }
  save('syntax.json', load('fixtures/syntax.json').map(({ kind, text }) => ({ kind, text, valid: valid[kind](text) })))
}

async function blocks() {
  const { values, payloads } = load('fixtures/blocks.json')
  const address = (codec, payload) => {
    const bytes = Buffer.concat([Buffer.from([1, codec, 18, 32]), createHash('sha256').update(payload).digest()])
    return bytesToMultibase(bytes, 'base32')
  }
  save('blocks.json', {
    values: await Promise.all(values.map(async ({ value }) => ({
      value, cbor: base64(encode(value)), cid: (await cidForLex(value)).toString(),
    }))),
    payloads: payloads.map(({ payload }) => {
      const bytes = Buffer.from(payload, 'base64')
      return { payload, raw: address(0x55, bytes), dagCbor: address(0x71, bytes) }
    }),
  })
}

async function trees() {
  const results = []
  for (const { records } of load('fixtures/trees.json')) {
    const tree = await treeOf(records)
    const { root, blocks } = await tree.getUnstoredBlocks()
    const archive = await blocksToCarFile(root, blocks)
    // Insertion order must not matter to the reference either.
    assert.equal(await rootOf(await treeOf(Object.fromEntries(Object.entries(records).reverse()))), root.toString())
    results.push({ records, root: root.toString(), archive: base64(archive) })
  }
  save('trees.json', results)
}

// The same edits applied to one TypeScript tree, to one Indigo tree and to a
// fresh TypeScript tree after each edit.
async function history() {
  const { edits } = load('fixtures/history.json')
  let tree = await MST.create(new MemoryBlockstore())
  const state = {}
  const incremental = []
  const fresh = []
  for (const [action, key, cid] of edits) {
    if (action === 'add') tree = await tree.add(key, parseCid(cid))
    else if (action === 'update') tree = await tree.update(key, parseCid(cid))
    else if (action === 'delete') tree = await tree.delete(key)
    else throw new Error(action)
    if (action === 'delete') delete state[key]
    else state[key] = cid
    incremental.push(await rootOf(tree))
    fresh.push(await rootOf(await treeOf(state)))
  }
  const indigo = JSON.parse(execFileSync('.work/indigo-history', { input: JSON.stringify(edits), encoding: 'utf8' }))
  save('history.json', { edits, indigo, fresh, incremental })
}

function* permutations(remaining) {
  if (!remaining.length) yield []
  for (const key of remaining) {
    for (const rest of permutations(remaining.filter((k) => k !== key))) yield [key, ...rest]
  }
}

// The blocks of the covering proof of a commit. Undoing the edits in every
// order with only those blocks must give the root from before the commit.
async function proof({ keys, adds, dels, leafValue }) {
  const leaf = parseCid(leafValue)
  const edited = [...adds, ...dels]
  const before = await treeOf(Object.fromEntries(keys.map((key) => [key, leafValue])))
  let after = before
  for (const key of adds) after = await after.add(key, leaf)
  for (const key of dels) after = await after.delete(key)
  const covering = new BlockMap()
  for (const key of edited) covering.addBlocks(await after.getCoveringProof(key))
  const root = await after.getPointer()
  for (const order of permutations(edited)) {
    let tree = MST.load(new MemoryBlockstore(covering), root)
    for (const key of order) tree = adds.includes(key) ? await tree.delete(key) : await tree.add(key, leaf)
    assert.equal(await rootOf(tree), await rootOf(before))
  }
  return {
    rootBeforeCommit: await rootOf(before),
    rootAfterCommit: root.toString(),
    blocks: [...covering].map(({ cid }) => cid.toString()).sort(),
  }
}

async function proofs() {
  const known = []
  for (const fixture of interop('firehose/commit-proof-fixtures.json')) {
    const found = await proof(fixture)
    assert.equal(found.rootBeforeCommit, fixture.rootBeforeCommit)
    assert.equal(found.rootAfterCommit, fixture.rootAfterCommit)
    for (const cid of fixture.blocksInProof) assert.ok(found.blocks.includes(cid))
    known.push({ blocks: found.blocks })
  }
  const sparse = []
  for (const { keys, adds, dels, leafValue } of load('fixtures/proofs.json').sparse) {
    sparse.push({ keys, adds, dels, leafValue, ...(await proof({ keys, adds, dels, leafValue })) })
  }
  save('proofs.json', { interop: known, sparse })
}

async function diffs() {
  const link = (cid) => ({ $link: cid.toString() })
  const results = []
  for (const { before, after } of load('fixtures/diffs.json')) {
    const diff = await DataDiff.of(await treeOf(after), await treeOf(before))
    const operations = [
      ...diff.addList().map(({ key, cid }) => ({ action: 'create', path: key, cid: link(cid) })),
      ...diff.updateList().map(({ key, cid, prev }) => ({ action: 'update', path: key, cid: link(cid), prev: link(prev) })),
      ...diff.deleteList().map(({ key, cid }) => ({ action: 'delete', path: key, cid: null, prev: link(cid) })),
    ]
    results.push({ before, after, operations: operations.sort((a, b) => (a.path < b.path ? -1 : 1)) })
  }
  save('diffs.json', results)
}

function decode58(text) {
  const digits = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  let n = 0n
  for (const ch of text) {
    const i = digits.indexOf(ch)
    assert.ok(i >= 0)
    n = n * 58n + BigInt(i)
  }
  const hex = n.toString(16)
  return Buffer.from(hex.padStart(64, '0'), 'hex')
}

// The compressed point of each private key in the interop vectors, computed
// by OpenSSL.
function points() {
  const point = (curve, raw) => {
    assert.equal(raw.length, 32)
    const key = createECDH(curve)
    key.setPrivateKey(raw)
    return key.getPublicKey('base64', 'compressed')
  }
  save('points.json', {
    P256: interop('crypto/w3c_didkey_P256.json').map((item) => point('prime256v1', decode58(item.privateKeyBytesBase58))),
    K256: interop('crypto/w3c_didkey_K256.json').map((item) => point('secp256k1', Buffer.from(item.privateKeyBytesHex, 'hex'))),
  })
}

// Fixed keys that protect nothing. The signatures are deterministic, so a
// change here is a change in the reference.
async function testKeys() {
  const keys = []
  for (const Scheme of [P256Keypair, Secp256k1Keypair]) {
    const secret = createHash('sha256').update('podunk test key ' + Scheme.name).digest('hex')
    const key = await Scheme.import(secret)
    keys.push({ key, algorithm: key.jwtAlg, did: key.did(), multibase: bytesToMultibase(key.publicKeyBytes(), 'base58btc') })
  }
  return keys
}

async function signatures() {
  const results = []
  for (const { key, algorithm, did, multibase } of await testKeys()) {
    for (const length of [0, 1, 32, 55, 56, 64, 1024]) {
      const message = Buffer.alloc(length, 0xa5)
      const signature = await key.sign(message)
      for (const [input, valid] of [[message, true], [Buffer.concat([message, Buffer.of(0)]), false]]) {
        assert.equal(await verifySignature(did, input, signature), valid)
        results.push({ algorithm, key: did, multibase, message: base64(input), signature: base64(signature), valid })
      }
    }
  }
  save('signatures.json', results)
}

async function repositories() {
  const owner = 'did:web:repository.test'
  const rev = '3jzfcijpj2z2a'
  const results = []
  for (const { key, algorithm, did, multibase } of await testKeys()) {
    for (const count of [0, 1, 12]) {
      const writes = Array.from({ length: count }, (_, i) => ({
        action: 'create', collection: 'app.example.record', rkey: String(i),
        record: { $type: 'app.example.record', number: i, text: 'demo 🐦' },
      }))
      const init = await Repo.formatInitCommit(new MemoryBlockstore(), owner, key, writes, rev)
      const car = await blocksToCarFile(init.cid, init.newBlocks)
      await verifyRepoCar(car, owner, did)
      const { blocks, root } = await readCarWithRoot(car)
      const repo = await Repo.load(new MemoryBlockstore(blocks), root)
      results.push({
        did: owner, rev, root: root.toString(), data: repo.commit.data.toString(), algorithm, key: did, multibase,
        records: Object.fromEntries(writes.map((w) => [w.collection + '/' + w.rkey, w.record])),
        cids: Object.fromEntries(await Promise.all(
          writes.map(async (w) => [w.collection + '/' + w.rkey, (await cidForLex(w.record)).toString()]))),
        car: base64(car),
      })
    }
  }
  save('repositories.json', results)
}

await syntax()
await blocks()
await trees()
await history()
await proofs()
await diffs()
points()
await signatures()
await repositories()
