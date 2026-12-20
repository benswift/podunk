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
  plcRotationKeyK256PrivateKeyHex: rotation.getPrivateKey('hex'),
  blobstoreDiskLocation: join(dataDirectory, 'blobs'),
})
const listener = pds.app.listen(0, '127.0.0.1')
await once(listener, 'listening')
console.log('http://127.0.0.1:' + listener.address().port)
process.stdin.resume()
await once(process.stdin, 'end')
listener.close()
await pds.destroy()
