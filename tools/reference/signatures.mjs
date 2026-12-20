import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { P256Keypair, Secp256k1Keypair, bytesToMultibase, verifySignature } from '@atproto/crypto'

const b64 = bytes => Buffer.from(bytes).toString('base64').replace(/=+$/, '')
let checks = 0
for (const Provider of [P256Keypair, Secp256k1Keypair]) {
  const key = await Provider.create()
  const publicKey = bytesToMultibase(key.publicKeyBytes(), 'base58btc')
  for (const length of [0, 1, 32, 55, 56, 64, 1024]) {
    const message = Buffer.alloc(length, 0xa5)
    const signature = await key.sign(message)
    for (const [input, expected] of [[message, true], [Buffer.concat([message, Buffer.of(0)]), false]]) {
      assert.equal(await verifySignature(key.did(), input, signature), expected)
      const args = [key.jwtAlg, key.did(), publicKey, b64(input), b64(signature)]
      try {
        execFileSync('.work/verify', args, {timeout: 3000})
        assert.equal(expected, true)
      } catch (error) {
        if (expected || error.status !== 1) throw error
      }
      checks++
    }
  }
}
console.log(checks, 'signature comparisons passed')
