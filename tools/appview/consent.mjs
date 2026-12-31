import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer as http } from 'node:http'
import { createServer as https } from 'node:https'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { oauthClientMetadataSchema } from '@atproto/oauth-types'

const [origin, dir, helper, config, browser] = process.argv.slice(2)
assert.equal(new URL(origin).hostname, '127.0.0.1')
const did = 'did:web:repository.test'
const client_id = 'https://client.test/oauth-client-metadata.json'
const redirect_uri = 'https://client.test/callback'
const scope = 'atproto repo:app.bsky.feed.post?action=create'
const metadata = {
  client_id,
  application_type: 'web',
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  redirect_uris: [redirect_uri],
  token_endpoint_auth_method: 'none',
  dpop_bound_access_tokens: true,
  scope,
}
oauthClientMetadataSchema.parse(metadata)
const random = () => randomBytes(32).toString('base64url')
const digest = (s) => createHash('sha256').update(s).digest('base64url')
const keys = await generateKeyPair('ES256')
const jwk = await exportJWK(keys.publicKey)
const operator = readFileSync(join(dir, 'access.token'), 'utf8').trim()
const admin = { Authorization: 'Bearer ' + operator }
const form = (path, data, headers) =>
  fetch(origin + path, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      ...headers,
    },
    body: new URLSearchParams(data).toString(),
  })

async function signed(path, body, access, type = 'application/json') {
  const url = origin + path
  const call = (proof) => {
    const headers = proof ? { DPoP: proof } : {}
    if (!access) return form(path, body, headers)
    return fetch(url, {
      method: 'POST',
      headers: {
        ...headers,
        Authorization: 'DPoP ' + access,
        'Content-Type': type,
      },
      body: JSON.stringify(body),
    })
  }
  const challenge = await call()
  assert.equal(challenge.status, access ? 401 : 400)
  assert.equal((await challenge.json()).error, 'use_dpop_nonce')
  const nonce = challenge.headers.get('DPoP-Nonce')
  assert.ok(nonce)
  const proof = await new SignJWT({
    htu: url,
    htm: 'POST',
    jti: random(),
    nonce,
    iat: Math.floor(Date.now() / 1000),
    ...(access ? { ath: digest(access) } : {}),
  })
    .setProtectedHeader({ alg: 'ES256', typ: 'dpop+jwt', jwk })
    .sign(keys.privateKey)
  return call(proof)
}

const verifier = random()
const params = {
  client_id,
  redirect_uri,
  scope,
  response_type: 'code',
  code_challenge: digest(verifier),
  code_challenge_method: 'S256',
}
const approve = '/oauth/authorize'
async function request(options = {}) {
  const args = { ...params, state: random(), ...options }
  const res = await signed('/oauth/par', args)
  assert.equal(res.status, 201)
  const { request_uri } = await res.json()
  const data = {
    client_id: args.client_id,
    redirect_uri: args.redirect_uri,
    request_uri,
  }
  const url =
    origin +
    approve +
    '?' +
    new URLSearchParams({ client_id: args.client_id, request_uri })
  const page = await fetch(url, {
    headers: { Accept: 'text/html,application/xhtml+xml' },
  })
  assert.equal(page.status, 200)
  assert.equal(page.headers.get('Cache-Control'), 'no-store')
  assert.equal(page.headers.get('Referrer-Policy'), 'same-origin')
  assert.match(
    page.headers.get('Content-Security-Policy'),
    /frame-ancestors 'none'/,
  )
  const html = await page.text()
  assert.ok(html.includes(args.client_id) && html.includes(did))
  assert.equal(html.includes('create posts'), args.scope === scope)
  const output = execFileSync(
    'sh',
    [
      helper,
      dir,
      new URL(origin).port,
      data.client_id,
      data.redirect_uri,
      request_uri,
    ],
    {
      input: 'yes\n',
      stdio: ['pipe', 'pipe', 'pipe'],
      encoding: 'utf8',
    },
  )
    .trim()
    .split('\n')
  assert.equal(output.length, 2)
  assert.equal(JSON.parse(output[0]).scope, args.scope)
  const { approval, scope: approved } = JSON.parse(output[1])
  assert.equal(approved, args.scope)
  assert.ok(approval && !html.includes(approval) && !html.includes(operator))
  return { url, data, approval, state: args.state }
}

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

async function browserFlow() {
  const callback = http((req, res) => res.end('Callback received'))
  const port = await listen(callback)
  const session = 'consent-' + randomBytes(6).toString('hex')
  const cli = (args, input) =>
    execFileSync('agent-browser', ['--session', session, ...args], {
      input,
      timeout: 15000,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
  try {
    const local = await request({
      client_id: 'http://localhost',
      scope: 'atproto',
      redirect_uri: 'http://127.0.0.1:' + port + '/',
    })
    const received = once(callback, 'request', {
      signal: AbortSignal.timeout(20000),
    })
    cli(['open', local.url])
    cli(
      ['eval', '--stdin'],
      'document.querySelector("input[name=approval]").value=' +
        JSON.stringify(local.approval) +
        ';void 0',
    )
    const click = spawn(
      'agent-browser',
      ['--session', session, 'click', 'button[value=allow]'],
      { stdio: 'ignore', timeout: 15000 },
    )
    const clicked = once(click, 'exit')
    const [req] = await received
    assert.equal((await clicked)[0], 0)
    const query = new URL(req.url, origin).searchParams
    assert.equal(query.get('state'), local.state)
    assert.equal(query.get('iss'), origin)
    assert.ok(query.get('code'))
    assert.equal(req.headers.referer, undefined)
    const exchange = await signed('/oauth/token', {
      client_id: local.data.client_id,
      redirect_uri: local.data.redirect_uri,
      grant_type: 'authorization_code',
      code: query.get('code'),
      code_verifier: verifier,
    })
    assert.equal(exchange.status, 200)
    const tokens = await exchange.json()
    assert.equal(tokens.sub, did)
    assert.equal(tokens.scope, 'atproto')
    console.log(
      'Chromium completed consent and returned to the loopback callback',
    )
  } finally {
    callback.close()
    cli(['close'])
  }
}

async function workflow() {
  const identity = await request({ scope: 'atproto' })
  const basic = await form(approve, identity.data, admin)
  assert.equal(basic.status, 303)
  const code = new URL(basic.headers.get('Location')).searchParams.get('code')
  const login = await signed('/oauth/token', {
    client_id,
    redirect_uri,
    code,
    code_verifier: verifier,
    grant_type: 'authorization_code',
  })
  assert.equal(login.status, 200)
  const limited = await login.json()
  assert.equal(limited.scope, 'atproto')
  const outOfScope = await signed(
    '/xrpc/com.atproto.repo.createRecord',
    {
      collection: 'app.bsky.feed.post',
      repo: did,
    },
    limited.access_token,
  )
  assert.equal(outOfScope.status, 403)
  const denied = await request()
  const no = await form(
    approve,
    { ...denied.data, decision: 'deny' },
    { Origin: origin },
  )
  assert.equal(no.status, 303)
  const rejected = new URL(no.headers.get('Location'))
  assert.equal(rejected.searchParams.get('error'), 'access_denied')
  assert.equal(rejected.searchParams.get('state'), denied.state)
  assert.equal(rejected.searchParams.has('code'), false)
  const grant = await request()
  const allow = { ...grant.data, approval: grant.approval, decision: 'allow' }
  assert.equal((await form(approve, grant.data, admin)).status, 400)
  assert.equal(
    (await form(approve, allow, { Origin: 'https://client.test' })).status,
    401,
  )
  assert.equal(
    (
      await form(
        approve,
        { ...allow, approval: denied.approval },
        { Origin: origin },
      )
    ).status,
    401,
  )
  const accepted = await form(approve, allow, { Origin: origin })
  assert.equal(accepted.status, 303)
  assert.equal((await form(approve, allow, { Origin: origin })).status, 400)
  const callback = new URL(accepted.headers.get('Location'))
  assert.equal(callback.origin + callback.pathname, redirect_uri)
  assert.equal(callback.searchParams.get('state'), grant.state)
  assert.equal(callback.searchParams.get('iss'), origin)
  const exchange = {
    client_id,
    redirect_uri,
    code: callback.searchParams.get('code'),
    code_verifier: verifier,
    grant_type: 'authorization_code',
  }
  assert.equal(
    (
      await signed('/oauth/token', {
        ...exchange,
        client_id: 'http://localhost',
      })
    ).status,
    400,
  )
  const pair = await signed('/oauth/token', exchange)
  assert.equal(pair.status, 200)
  const initial = await pair.json()
  assert.equal(initial.scope, scope)
  const wrongClient = await signed('/oauth/token', {
    client_id: 'http://localhost',
    grant_type: 'refresh_token',
    refresh_token: initial.refresh_token,
  })
  assert.equal(wrongClient.status, 400)
  const renewal = await signed('/oauth/token', {
    client_id,
    grant_type: 'refresh_token',
    refresh_token: initial.refresh_token,
  })
  assert.equal(renewal.status, 200)
  const next = await renewal.json()
  assert.equal(next.scope, scope)
  const collection = 'app.bsky.feed.post'
  const record = {
    $type: collection,
    text: 'Scoped post',
    createdAt: new Date().toISOString(),
  }
  const input = { repo: did, collection, record, rkey: '3jzfcijpj2z2a' }
  const write = (method, data, type) =>
    signed('/xrpc/com.atproto.repo.' + method, data, next.access_token, type)
  assert.equal(
    (await write('createRecord', { ...input, validate: false })).status,
    403,
  )
  const created = await write('createRecord', input)
  assert.equal(created.status, 200)
  assert.equal(
    (await created.json()).uri,
    'at://' + did + '/' + collection + '/3jzfcijpj2z2a',
  )
  for (const method of ['deleteRecord', 'putRecord', 'uploadBlob']) {
    assert.equal((await write(method, input)).status, 403)
    // The scope decides first, whatever the media type.
    assert.equal((await write(method, input, 'text/plain')).status, 403)
  }
  assert.equal(
    (
      await write('createRecord', {
        ...input,
        collection: 'app.bsky.graph.follow',
      })
    ).status,
    403,
  )
  assert.equal(
    (
      await write('createRecord', {
        ...input,
        record: { ...record, text: 'replacement' },
      })
    ).status,
    400,
  )
  // A batch needs permission for its own writes, and one without it stops them all.
  const batch = async (...writes) =>
    (await write('applyWrites', { repo: did, writes })).status
  const step = (action, rkey, type = collection) => ({
    $type: 'com.atproto.repo.applyWrites#' + action,
    collection: type,
    rkey,
    ...(action === 'delete' ? {} : { value: { ...record, $type: type } }),
  })
  assert.equal(
    await batch(
      step('create', '3jzfcijpj2z2c'),
      step('create', '3jzfcijpj2z2d'),
    ),
    200,
  )
  for (const other of [
    step('update', '3jzfcijpj2z2c'),
    step('delete', '3jzfcijpj2z2c'),
    step('create', '3jzfcijpj2z2f', 'app.bsky.graph.follow'),
  ]) {
    assert.equal(await batch(step('create', '3jzfcijpj2z2e'), other), 403)
  }
  const stored = await fetch(
    origin +
      '/xrpc/com.atproto.repo.listRecords?' +
      new URLSearchParams({ repo: did, collection, reverse: 'true' }),
  )
  assert.deepEqual(
    (await stored.json()).records.map((item) => item.uri.split('/').pop()),
    ['3jzfcijpj2z2a', '3jzfcijpj2z2c', '3jzfcijpj2z2d'],
  )
  const read = await fetch(
    origin +
      '/xrpc/com.atproto.repo.getRecord?' +
      new URLSearchParams({ repo: did, collection, rkey: '3jzfcijpj2z2a' }),
  )
  assert.deepEqual((await read.json()).value, record)
  console.log(
    'Verified browser form, denial, client binding and post-create scope after refresh',
  )
}

// A grant for two collections, with different actions in each.
async function widerGrant() {
  const wider =
    'atproto repo:app.bsky.graph.follow repo:app.bsky.feed.post?action=delete'
  const grant = await request({ scope: wider })
  const allowed = await form(
    approve,
    { ...grant.data, approval: grant.approval, decision: 'allow' },
    { Origin: origin },
  )
  assert.equal(allowed.status, 303)
  const pair = await signed('/oauth/token', {
    client_id,
    redirect_uri,
    code: new URL(allowed.headers.get('Location')).searchParams.get('code'),
    code_verifier: verifier,
    grant_type: 'authorization_code',
  })
  const { access_token, scope: granted } = await pair.json()
  assert.equal(granted, wider)
  const write = async (method, data, expected) => {
    const res = await signed(
      '/xrpc/com.atproto.repo.' + method,
      { repo: did, ...data },
      access_token,
    )
    assert.equal(res.status, expected, method + ' ' + (await res.text()))
  }
  const follow = 'app.bsky.graph.follow'
  const post = 'app.bsky.feed.post'
  const rkey = '3jzfcijpj2z2b'
  const createdAt = new Date().toISOString()
  const record = { $type: follow, subject: did, createdAt }
  await write('createRecord', { collection: follow, rkey, record }, 200)
  await write('putRecord', { collection: follow, rkey, record }, 200)
  const text = { $type: post, text: 'No', createdAt }
  await write('createRecord', { collection: post, record: text }, 403)
  await write('putRecord', { collection: post, rkey, record: text }, 403)
  // The post from the first grant.
  await write('deleteRecord', { collection: post, rkey: '3jzfcijpj2z2a' }, 200)
  const step = (kind, collection, value) => ({
    $type: 'com.atproto.repo.applyWrites#' + kind,
    collection,
    rkey,
    value,
  })
  const mixed = [step('update', follow, record), step('create', post, text)]
  await write('applyWrites', { writes: mixed }, 403)
  await write('applyWrites', { writes: [step('delete', follow)] }, 200)
}

async function checkRemote() {
  const key = join(dir, 'client.key')
  const cert = join(dir, 'client.crt')
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=client.test',
      '-addext',
      'subjectAltName=DNS:client.test',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  )
  let payload = metadata
  let status = 200
  let requests = 0
  const client = https(
    { key: readFileSync(key), cert: readFileSync(cert) },
    (req, res) => {
      assert.equal(req.headers.host, 'client.test')
      assert.equal(req.headers.authorization, undefined)
      assert.equal(req.url, '/oauth-client-metadata.json')
      requests++
      res.writeHead(status, {
        'Content-Type': 'application/json',
        Location: '/elsewhere',
      })
      res.end(JSON.stringify(payload))
    },
  )
  const port = await listen(client)
  const unused = http()
  const proxy = await listen(unused)
  unused.close()
  const child = spawn(
    'caddy',
    ['run', '--config', config, '--adapter', 'caddyfile'],
    {
      env: {
        ...process.env,
        HOME: dir,
        XDG_DATA_HOME: dir,
        XDG_CONFIG_HOME: dir,
        CLIENT_PROXY_PORT: String(proxy),
        CLIENT_HOST: 'client.test',
        CLIENT_UPSTREAM: '127.0.0.1:' + port,
        SSL_CERT_FILE: cert,
      },
      stdio: 'ignore',
    },
  )
  try {
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) throw new Error('Caddy exited early')
      const res = await fetch('http://127.0.0.1:' + proxy + '/').catch(
        () => null,
      )
      if (res?.status === 404) break
      await delay(40)
    }
    writeFileSync(join(dir, 'oauth.host'), 'client.test')
    writeFileSync(join(dir, 'oauth.port'), String(proxy))
    const bad = async (patch) => {
      const res = await signed('/oauth/par', {
        ...params,
        state: random(),
        ...patch,
      })
      assert.equal(res.status, 400)
      assert.equal((await res.json()).error, 'invalid_request')
    }
    await bad({
      client_id: 'https://unregistered.test/oauth-client-metadata.json',
    })
    await bad({ redirect_uri: 'https://unregistered.test/callback' })
    assert.equal(requests, 0)
    status = 302
    await bad({})
    assert.equal(requests, 1)
    status = 200
    for (const patch of [
      { client_name: 'x'.repeat(16384) },
      { client_id: 'https://unregistered.test/oauth-client-metadata.json' },
      { dpop_bound_access_tokens: false },
      { token_endpoint_auth_method: 'private_key_jwt' },
      { redirect_uris: [] },
      { scope: 'atproto' },
    ]) {
      payload = { ...metadata, ...patch }
      await bad({})
    }
    payload = metadata
    await bad({ scope: 'atproto repo:*' })
    await workflow()
    payload = {
      ...metadata,
      scope:
        'atproto transition:generic repo:app.bsky.graph.follow repo:app.bsky.feed.post?action=delete',
    }
    await bad({})
    await widerGrant()
  } finally {
    client.close()
    child.kill()
    if (child.exitCode === null) await once(child, 'exit')
  }
}
if (browser) await browserFlow()
await checkRemote()
