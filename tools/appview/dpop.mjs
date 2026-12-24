// Write fixtures/dpop.json: proofs signed by jose, for src/offline/dpop.cinch.
// ECDSA signatures from jose are random, so each run changes the file.
import { createHash, randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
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
const describe = (changes) =>
  Object.entries(changes).map(([key, value]) => key + ' ' + (JSON.stringify(value) ?? 'missing')).join()
const cases = []
const check = (name, jwt, valid, access = null) => cases.push({ name, access, valid, jwt })
const jwt = await sign()
check('plain', jwt, true)
check('missing ath', jwt, false, token)
const ath = createHash('sha256').update(token).digest('base64url')
check('ath', await sign({ ath }), true, token)
check('unexpected ath', await sign({ ath }), false)
check('wrong ath', await sign({ ath: 'wrong' }), false, token)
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
  check('claims ' + describe(changes), await sign(changes), false)
}
for (const changes of [
  { typ: 'JWT' },
  { jwk: { ...jwk, d: 'invalid' } },
  { jwk: { ...jwk, y: jwk.x } },
  { jwk: undefined },
]) {
  check('header ' + describe(changes), await sign({}, { ...header, ...changes }), false)
}
const [h, p, s] = jwt.split('.')
check('altered signature', [h, p, (s[0] === 'A' ? 'B' : 'A') + s.slice(1)].join('.'), false)
check('extra part', jwt + '.', false)
check('padding', jwt + '=', false)
check('too long', 'x'.repeat(8193), false)
const fixture = { url, nonce, now: claims.iat, thumbprint: thumb, cases }
writeFileSync('fixtures/dpop.json', JSON.stringify(fixture, null, 1) + '\n')
