// Derive the compressed public point independently from an interop test vector.
import { createECDH } from 'node:crypto'
import { readFileSync } from 'node:fs'

function decode58(text) {
  const digits = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  let n = 0n
  for (const ch of text) {
    const i = digits.indexOf(ch)
    if (i < 0) throw Error('Invalid base58')
    n = n * 58n + BigInt(i)
  }
  const hex = n.toString(16)
  const zeros = text.match(/^1*/)[0].length
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex.padStart(hex.length + hex.length % 2, '0'), 'hex')])
}

const item = JSON.parse(readFileSync(0, 'utf8'))
const p256 = Object.hasOwn(item, 'privateKeyBytesBase58')
const key = createECDH(p256 ? 'prime256v1' : 'secp256k1')
const raw = p256 ? decode58(item.privateKeyBytesBase58) : Buffer.from(item.privateKeyBytesHex, 'hex')
if (raw.length !== 32) throw Error('Invalid test vector length')
key.setPrivateKey(raw)
process.stdout.write(key.getPublicKey('base64', 'compressed'))
