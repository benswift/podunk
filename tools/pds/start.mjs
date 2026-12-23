import { Secp256k1Keypair, P256Keypair } from '@atproto/crypto'
import { writeFile } from 'node:fs/promises'
process.env.LOG_ENABLED = "false"
import { PDS } from '@atproto/pds'
import { randomBytes, createECDH } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'

const dataDirectory = process.argv[2]
const rotation = createECDH('secp256k1')
rotation.generateKeys()
const pds = await PDS.fromEnv({
  dataDirectory,
  devMode: true,
  hostname: 'localhost',
  didPlcUrl: 'http://127.0.0.1:1',
  crawlers: [],
  jwtSecret: randomBytes(32).toString('hex'),
  adminPassword: randomBytes(32).toString('hex'),
  // Node drops leading zero bytes, and the PDS wants all 32.
  plcRotationKeyK256PrivateKeyHex: rotation.getPrivateKey('hex').padStart(64, '0'),
  blobstoreDiskLocation: join(dataDirectory, 'blobs'),
})
// Provision the test actor directly. The public creation route registers
// a PLC operation and resolves a DID, neither of which belongs in this test.
const did = process.argv[3] === 'relay' ? 'did:web:repository.test' : 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
await pds.ctx.sequencer.start()
const { actorStore, accountManager } = pds.ctx
const signing = await Secp256k1Keypair.create({ exportable: true })
await actorStore.create(did, signing,
  await P256Keypair.create({ exportable: true }))
const commit = await actorStore.transact(did, tx => tx.repo.createRepo([]))
const session = await accountManager.createAccountAndSession({
  did, handle: 'actor.test', email: 'actor@example.test',
  password: randomBytes(32).toString('hex'), repoCid: commit.cid, repoRev: commit.rev,
  deactivated: false, kemPublished: false,
})
await writeFile(join(dataDirectory, 'session.json'),
  JSON.stringify({ did, token: session.accessJwt, signing: signing.did() }), { mode: 0o600, flag: 'wx' })
const listener = pds.app.listen(0, '127.0.0.1')
await once(listener, 'listening')
console.log('http://127.0.0.1:' + listener.address().port)
process.stdin.resume()
await once(process.stdin, 'end')
listener.close()
await pds.destroy()
