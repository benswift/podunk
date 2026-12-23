import { client_id, redirect_uri, loopbackAgent } from './oauth-agent.mjs'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import {
  atprotoOAuthTokenResponseSchema,
  oauthAuthorizationServerMetadataSchema,
  oauthProtectedResourceMetadataSchema,
  oauthParResponseSchema,
} from '@atproto/oauth-types'

const [origin, dir] = process.argv.slice(2)
assert.equal(new URL(origin).hostname, '127.0.0.1')
const operator = readFileSync(join(dir, 'access.token'), 'utf8').trim()
const random = () => randomBytes(32).toString('base64url')
const hash = (value) => createHash('sha256').update(value).digest('base64url')
const did = 'did:web:repository.test'
const code_verifier = random()
const state = random()
const client = await generateKeyPair('ES256')
const unrelated = await generateKeyPair('ES256')
const read = async (path) => (await fetch(origin + path)).json()
const resource = oauthProtectedResourceMetadataSchema.parse(
  await read('/.well-known/oauth-protected-resource'),
)
assert.equal(resource.resource, origin)
assert.deepEqual(resource.authorization_servers, [origin])
const metadata = await read('/.well-known/oauth-authorization-server')
oauthAuthorizationServerMetadataSchema.parse(metadata)
assert.equal(metadata.issuer, origin)
assert.equal(metadata.require_pushed_authorization_requests, true)
assert.equal(metadata.dpop_bound_access_tokens, true)
assert.deepEqual(metadata.code_challenge_methods_supported, ['S256'])
const par = origin + '/oauth/par'
const token = origin + '/oauth/token'
const approve = origin + '/oauth/authorize'
assert.equal(metadata.token_endpoint, token)
const revoke = origin + '/oauth/revoke'
assert.equal(metadata.revocation_endpoint, revoke)
assert.equal(metadata.authorization_endpoint, approve)
assert.equal(metadata.pushed_authorization_request_endpoint, par)
const profile = origin + '/xrpc/com.atproto.server.getSession'
const form = (data) => new URLSearchParams(data).toString()
const send = (url, data, headers = {}) =>
  fetch(url, {
    method: 'POST',
    body: form(data),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      ...headers,
    },
    redirect: 'manual',
  })
async function request(
  url,
  data,
  { keys = client, access, jti = random() } = {},
) {
  const call = (proof) => {
    const headers = proof ? { DPoP: proof } : {}
    return access
      ? fetch(url, { headers: { ...headers, Authorization: 'DPoP ' + access } })
      : send(url, data, headers)
  }
  const challenge = await call()
  assert.equal(challenge.status, access ? 401 : 400)
  assert.equal((await challenge.json()).error, 'use_dpop_nonce')
  const nonce = challenge.headers.get('DPoP-Nonce')
  assert.ok(nonce)
  const claims = {
    htm: access ? 'GET' : 'POST',
    htu: url,
    jti,
    nonce,
    iat: Math.floor(Date.now() / 1000),
  }
  if (access) claims.ath = hash(access)
  const proof = await new SignJWT(claims)
    .setProtectedHeader({
      alg: 'ES256',
      typ: 'dpop+jwt',
      jwk: await exportJWK(keys.publicKey),
    })
    .sign(keys.privateKey)
  const response = await call(proof)
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
  return { response, replay: () => call(proof) }
}
const params = {
  client_id,
  redirect_uri,
  scope: 'atproto',
  response_type: 'code',
  state,
  code_challenge_method: 'S256',
  code_challenge: hash(code_verifier),
}
for (const patch of [
  { redirect_uri: 'https://example.invalid/' },
  { scope: 'atproto transition:generic' },
  { code_challenge_method: 'plain' },
]) {
  const { response } = await request(par, { ...params, ...patch })
  assert.equal(response.status, 400)
  assert.equal((await response.json()).error, 'invalid_request')
}
const jti = random()
const pushed = await request(par, params, { jti })
assert.equal(pushed.response.status, 201)
const { request_uri } = oauthParResponseSchema.parse(
  await pushed.response.json(),
)
assert.equal((await pushed.replay()).status, 400)
assert.equal((await request(par, params, { jti })).response.status, 400)
const consent = { client_id, request_uri, redirect_uri }
const pending = await fetch(approve + '?' + form({ client_id, request_uri }))
assert.deepEqual(await pending.json(), {
  client_id,
  redirect_uri,
  scope: 'atproto',
})
assert.equal((await send(approve, consent)).status, 401)
const headers = { Authorization: 'Bearer ' + operator }
assert.equal(
  (
    await send(
      approve,
      { ...consent, redirect_uri: 'http://127.0.0.1:1/' },
      headers,
    )
  ).status,
  400,
)
const allowed = await send(approve, consent, headers)
assert.equal(allowed.status, 303)
const callback = new URL(allowed.headers.get('Location'))
assert.equal(callback.origin + '/', redirect_uri)
assert.equal(callback.searchParams.get('iss'), origin)
assert.equal(callback.searchParams.get('state'), state)
assert.equal((await send(approve, consent, headers)).status, 400)
const grant = {
  client_id,
  redirect_uri,
  grant_type: 'authorization_code',
  code: callback.searchParams.get('code'),
  code_verifier,
}
assert.equal(
  (await request(token, { ...grant, code_verifier: random() })).response.status,
  400,
)
assert.equal(
  (await request(token, grant, { keys: unrelated })).response.status,
  400,
)
async function exchange(data) {
  const { response } = await request(token, data)
  assert.equal(response.status, 200)
  const result = atprotoOAuthTokenResponseSchema.parse(await response.json())
  assert.equal(result.sub, did)
  assert.equal(result.scope, 'atproto')
  assert.equal(result.token_type, 'DPoP')
  assert.equal((await request(token, data)).response.status, 400)
  return result
}
const initial = await exchange(grant)
const access = initial.access_token
assert.equal(
  (await fetch(profile, { headers: { Authorization: 'Bearer ' + access } }))
    .status,
  401,
)
assert.equal(
  (await request(profile, null, { access, keys: unrelated })).response.status,
  401,
)
const session = await request(profile, null, { access })
assert.equal((await session.response.json()).did, did)
assert.equal((await session.replay()).status, 401)
const renewed = await exchange({
  grant_type: 'refresh_token',
  client_id,
  refresh_token: initial.refresh_token,
})
assert.ok(
  renewed.access_token !== access &&
    renewed.refresh_token !== initial.refresh_token,
)
assert.equal(
  (await fetch(profile, { headers: { Authorization: 'DPoP ' + access } }))
    .status,
  401,
)
assert.equal(
  (await request(profile, null, { access: renewed.access_token })).response
    .status,
  200,
)
console.log(
  'Verified OAuth discovery, PAR, operator approval, PKCE, DPoP, replay rejection and refresh rotation',
)

async function newCode() {
  const { response } = await request(par, { ...params, state: random() })
  assert.equal(response.status, 201)
  const { request_uri } = oauthParResponseSchema.parse(await response.json())
  const result = await send(approve, { ...consent, request_uri }, headers)
  assert.equal(result.status, 303)
  return new URL(result.headers.get('Location')).searchParams.get('code')
}

async function newPair() {
  return exchange({ ...grant, code: await newCode() })
}

// A client drops a grant that it hears is invalid. If the server cannot
// spend a code, it must say so and leave the code usable.
const code = await newCode()
const failing = new DatabaseSync(join(dir, 'repo.sqlite'))
try {
  failing.exec(`
    CREATE TRIGGER keep_code BEFORE DELETE ON ticket_v1
    WHEN instr(CAST(OLD.value AS TEXT), '"pkce":') > 0
    BEGIN SELECT RAISE(ABORT, 'interrupted'); END
  `)
  const attempt = await request(token, { ...grant, code })
  assert.equal(attempt.response.status, 503)
} finally {
  failing.exec('DROP TRIGGER IF EXISTS keep_code')
  failing.close()
}
await exchange({ ...grant, code })

// Force a failure on the second deletion of a pair. The nonce and
// proof are still single-use, but both credentials must remain valid.
const interrupted = await newPair()
const store = new DatabaseSync(join(dir, 'repo.sqlite'))
try {
  store.exec(`
    CREATE TRIGGER interrupt_pair BEFORE DELETE ON ticket_v1
    WHEN instr(CAST(OLD.value AS TEXT), '"ref":') > 0
      AND (SELECT count(*) FROM ticket_v1 WHERE value=OLD.value) = 1
    BEGIN SELECT RAISE(ABORT, 'interrupted'); END
  `)
  const attempt = await request(revoke, {
    client_id,
    token: interrupted.refresh_token,
  })
  assert.equal(attempt.response.status, 503)
  assert.equal((await attempt.replay()).status, 400)
} finally {
  store.exec('DROP TRIGGER IF EXISTS interrupt_pair')
  store.close()
}
const intact = await request(profile, null, { access: interrupted.access_token })
assert.equal(intact.response.status, 200)
await exchange({
  grant_type: 'refresh_token',
  client_id,
  refresh_token: interrupted.refresh_token,
})

for (const type of ['refresh_token', 'access_token']) {
  const pair = await newPair()
  const data = {
    client_id,
    token: pair[type],
    // An incorrect hint must not prevent revocation.
    token_type_hint: type === 'access_token' ? 'refresh_token' : 'access_token',
  }
  assert.equal((await request(revoke, { client_id })).response.status, 400)
  const other = await request(revoke, data, { keys: unrelated })
  assert.equal(other.response.status, 200)
  assert.deepEqual(await other.response.json(), {})
  const active = await request(profile, null, { access: pair.access_token })
  assert.equal(active.response.status, 200)
  for (const value of [data.token, data.token, random()]) {
    const result = await request(revoke, { ...data, token: value })
    assert.equal(result.response.status, 200)
    assert.deepEqual(await result.response.json(), {})
    assert.equal((await result.replay()).status, 400)
  }
  const denied = await fetch(profile, {
    headers: { Authorization: 'DPoP ' + pair.access_token },
  })
  assert.equal(denied.status, 401)
  assert.equal((await denied.json()).error, 'InvalidToken')
  const retry = await request(token, {
    grant_type: 'refresh_token',
    client_id,
    refresh_token: pair.refresh_token,
  })
  assert.equal(retry.response.status, 400)
  assert.equal((await retry.response.json()).error, 'invalid_grant')
}
// A refresh token can outlive its access row. Expire just that row.
const older = await newPair()
const db = new DatabaseSync(join(dir, 'repo.sqlite'))
try {
  const result = db.prepare(`
    UPDATE ticket_v1 SET expires=1
    WHERE instr(CAST(value AS TEXT), ?) > 0 AND expires < unixepoch()+600
  `).run(hash(older.access_token))
  assert.equal(result.changes, 1)
} finally {
  db.close()
}
const signOut = await request(revoke, { client_id, token: older.refresh_token })
assert.equal(signOut.response.status, 200)
const afterSignOut = await request(token, {
  grant_type: 'refresh_token',
  client_id,
  refresh_token: older.refresh_token,
})
assert.equal(afterSignOut.response.status, 400)
assert.equal((await afterSignOut.response.json()).error, 'invalid_grant')

const retained = await request(profile, null, { access: renewed.access_token })
assert.equal(retained.response.status, 200)
console.log('Verified proof-bound revocation of individual OAuth pairs')
// Pin the disposable did:web service to this test's loopback socket.
// Re-read both discovery documents on exchange and refresh.
const resolver = {
  async resolveFromIdentity(sub) {
    assert.equal(sub, did)
    const doc = await read('/.well-known/did.json')
    assert.equal(doc.id, did)
    const pds = doc.service.find((s) => s.type === 'AtprotoPersonalDataServer')
    assert.equal(pds.serviceEndpoint, 'https://repository.test')
    const info = oauthProtectedResourceMetadataSchema.parse(
      await read('/.well-known/oauth-protected-resource'),
    )
    assert.equal(info.resource, origin)
    assert.deepEqual(info.authorization_servers, [origin])
    return {
      pds: new URL(info.resource),
      metadata: oauthAuthorizationServerMetadataSchema.parse(
        await read('/.well-known/oauth-authorization-server'),
      ),
    }
  },
}
const agent = await loopbackAgent(origin, metadata, resolver)
const officialState = random()
const pushedByAgent = await agent.request('pushed_authorization_request', {
  ...params,
  state: officialState,
})
const approved = await send(
  approve,
  { ...consent, request_uri: pushedByAgent.request_uri },
  headers,
)
assert.equal(approved.status, 303)
const returned = new URL(approved.headers.get('Location'))
assert.equal(returned.origin + '/', redirect_uri)
assert.equal(returned.searchParams.get('state'), officialState)
assert.equal(returned.searchParams.get('iss'), origin)
const first = await agent.exchangeCode(
  returned.searchParams.get('code'),
  code_verifier,
  redirect_uri,
)
assert.equal(first.sub, did)
assert.equal(first.aud, origin + '/')
const next = await agent.refresh(first)
assert.notEqual(first.access_token, next.access_token)
await agent.revoke(next.refresh_token)
await assert.rejects(agent.refresh(next), (err) => err.error === 'invalid_grant')
console.log('Verified exchange, refresh and revocation with OAuthServerAgent')


// Neither member of the refreshed pair may survive an account transition.
for (const action of ['deactivateAccount', 'activateAccount']) {
  const res = await fetch(origin + '/xrpc/com.atproto.server.' + action, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: action === 'deactivateAccount' ? '{}' : undefined,
  })
  assert.equal(res.status, 200)
}
const expired = await fetch(profile, {
  headers: { Authorization: 'DPoP ' + renewed.access_token },
})
assert.equal(expired.status, 401)
assert.equal((await expired.json()).error, 'InvalidToken')
const invalid = await request(token, {
  grant_type: 'refresh_token',
  client_id,
  refresh_token: renewed.refresh_token,
})
assert.equal(invalid.response.status, 400)
assert.equal((await invalid.response.json()).error, 'invalid_grant')
console.log('Verified deactivation invalidated both OAuth credentials')
