import { cidForLex } from '@atproto/lex-cbor'
import { blocksToCarFile } from '@atproto/car'
import { P256Keypair, Secp256k1Keypair, bytesToMultibase } from '@atproto/crypto'
import { MemoryBlockstore, Repo } from '@atproto/repo'

const examples = []
const did = 'did:web:repository.test'
const rev = '3jzfcijpj2z2a'
for (const Scheme of [P256Keypair, Secp256k1Keypair]) {
  const key = await Scheme.create()
  for (const count of [0, 1, 12]) {
    const repo = new MemoryBlockstore()
    const writes = Array.from({ length: count }, (_, i) => ({
      action: 'create', collection: 'app.example.record', rkey: String(i),
      record: { $type: 'app.example.record', number: i, text: 'demo' },
    }))
    const init = await Repo.formatInitCommit(repo, did, key, writes, rev)
    const car = await blocksToCarFile(init.cid, init.newBlocks)
    examples.push({ did, rev, root: init.cid.toString(), car: Buffer.from(car).toString('base64'),
      algorithm: key.jwtAlg, key: key.did(), multibase: bytesToMultibase(key.publicKeyBytes(), 'base58btc'),
      cids: Object.fromEntries(await Promise.all(writes.map(async w =>
        [w.collection + "/" + w.rkey, (await cidForLex(w.record)).toString()]))),
      records: Object.fromEntries(writes.map(w => [w.collection + '/' + w.rkey, w.record])) })
  }
}
console.log(JSON.stringify(examples))
