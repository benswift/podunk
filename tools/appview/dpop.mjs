import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  calculateJwkThumbprint,
  exportJWK,
  generateKeyPair,
  SignJWT,
} from 'jose'

const { privateKey, publicKey } = await generateKeyPair('ES256')
const jwk = await exportJWK(publicKey)
const thumb = await calculateJwkThumbprint(jwk)
const url = 'https://repository.test/oauth/token'
const nonce = randomBytes(16).toString('base64url')
const token = randomBytes(32).toString('base64url')
const header = { alg: 'ES256', typ: 'dpop+jwt', jwk }
const claims = {
  htm: 'POST',
  htu: url,
  nonce,
  iat: 1700000000,
  jti: randomBytes(16).toString('hex'),
}
const sign = (changes = {}, key = header) =>
  new SignJWT({ ...claims, ...changes })
    .setProtectedHeader(key)
    .sign(privateKey)
let count = 0
function check(jwt, valid, access = '') {
  const result = spawnSync('.work/proofcheck', [url, nonce, access, jwt], {
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.equal(result.status, valid ? 0 : 1, 'case ' + count)
  assert.equal(result.stdout, valid ? thumb : '')
  count++
}
const jwt = await sign()
check(jwt, true)
check(jwt, false, token)
const ath = createHash('sha256').update(token).digest('base64url')
check(await sign({ ath }), true, token)
check(await sign({ ath }), false)
check(await sign({ ath: 'wrong' }), false, token)
for (const changes of [
  { htm: 'GET' },
  { htu: url + '?query=1' },
  { nonce: undefined },
  { nonce: 'other' },
  { iat: 1699999939 },
  { iat: 1700000006 },
  { jti: '' },
  { jti: undefined },
]) {
  check(await sign(changes), false)
}
for (const changes of [
  { typ: 'JWT' },
  { jwk: { ...jwk, d: 'invalid' } },
  { jwk: { ...jwk, y: jwk.x } },
  { jwk: undefined },
]) {
  check(await sign({}, { ...header, ...changes }), false)
}
const [h, p, s] = jwt.split('.')
check([h, p, (s[0] === 'A' ? 'B' : 'A') + s.slice(1)].join('.'), false)
check(jwt + '.', false)
check(jwt + '=', false)
check('x'.repeat(8193), false)
console.log(count, 'DPoP proof checks against jose passed')
