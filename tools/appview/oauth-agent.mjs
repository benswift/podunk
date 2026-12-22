import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { JoseKey } from '@atproto/jwk-jose'
import { OAuthServerAgent } from '@atproto/oauth-client'

export const client_id = 'http://localhost'
export const redirect_uri = 'http://127.0.0.1:12345/'

export async function loopbackAgent(base, metadata, resolver) {
  const issuer = metadata.issuer
  assert.equal(new URL(base).hostname, '127.0.0.1')
  assert.ok(issuer === base || issuer === 'http://localhost:2583')
  return new OAuthServerAgent(
    { method: 'none' },
    await JoseKey.generate(['ES256']),
    metadata,
    { client_id, redirect_uris: [redirect_uri], token_endpoint_auth_method: 'none' },
    new Map(),
    resolver,
    { sha256: (input) => createHash('sha256').update(input).digest() },
    undefined,
    async (req) => {
      // The reference server advertises localhost:2583 on an ephemeral port.
      const url = new URL(req.url)
      assert.equal(url.origin, issuer)
      assert.ok(['/oauth/par', '/oauth/token', '/oauth/revoke'].includes(url.pathname))
      return fetch(base + url.pathname, {
        method: req.method,
        headers: req.headers,
        body: await req.text(),
        redirect: 'error',
      })
    },
  )
}
