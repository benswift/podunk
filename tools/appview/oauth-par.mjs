import assert from 'node:assert/strict'
import { client_id, redirect_uri, loopbackAgent } from './oauth-agent.mjs'
import { randomBytes } from 'node:crypto'
import { oauthAuthorizationServerMetadataSchema } from '@atproto/oauth-types'

const [base] = process.argv.slice(2)
assert.equal(new URL(base).hostname, '127.0.0.1')
const response = await fetch(base + '/.well-known/oauth-authorization-server', {
  redirect: 'error',
})
assert.equal(response.status, 200)
const metadata = oauthAuthorizationServerMetadataSchema.parse(await response.json())
const issuer = metadata.issuer
assert.ok(issuer === base || issuer === 'http://localhost:2583')
assert.equal(metadata.revocation_endpoint, issuer + '/oauth/revoke')
assert.equal(metadata.pushed_authorization_request_endpoint, issuer + '/oauth/par')
const agent = await loopbackAgent(base, metadata)
const random = () => randomBytes(32).toString('base64url')
const pushed = await agent.request('pushed_authorization_request', {
  client_id,
  redirect_uri,
  scope: 'atproto',
  response_type: 'code',
  state: random(),
  code_challenge_method: 'S256',
  code_challenge: random(),
})
assert.ok(pushed.request_uri.startsWith('urn:ietf:params:oauth:request_uri:'))
assert.ok(pushed.expires_in > 0)
const unknown = { token: random() }
for (let i = 0; i < 2; i++) {
  assert.deepEqual(await agent.request('revocation', unknown), {})
}
console.log('Verified OAuth discovery, PAR and idempotent unknown-token revocation')
