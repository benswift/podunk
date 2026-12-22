import { createServer } from 'node:http'
import net from 'node:net'
import assert from 'node:assert/strict'
import { randomBytes, createPublicKey, ECDH } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// The upstream test servers default to all interfaces. Restrict this process to loopback.
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0]
  const host = typeof options === 'object' ? options.host : args[1]
  if (
    !options.path &&
    host &&
    typeof host === 'string' &&
    !['127.0.0.1', 'localhost', '::1'].includes(host)
  )
    throw Error('nonlocal ' + host)
  return connect.apply(this, args)
}
const listen = net.Server.prototype.listen
net.Server.prototype.listen = function (...args) {
  if (typeof args[0] === 'number') {
    if (typeof args[1] === 'string') args[1] = '127.0.0.1'
    else args.splice(1, 0, '127.0.0.1')
  } else if (args[0]?.port !== undefined)
    args[0] = { ...args[0], host: '127.0.0.1' }
  else throw Error('unexpected listener')
  return listen.apply(this, args)
}
const apiKey = randomBytes(32).toString('hex')
const { TestBsky, TestBsync, TestPlc } = await import('@atproto/dev-env')
const dbUrl =
  'postgresql://postgres@localhost/postgres?host=' +
  encodeURIComponent(process.env.PGHOST)
await using plc = await TestPlc.create({})
await using bsync = await TestBsync.create({ dbUrl, apiKeys: [apiKey] })
await using app = await TestBsky.create({
  plcUrl: plc.url,
  bsyncUrl: bsync.url,
  bsyncApiKey: apiKey,
  dbPostgresUrl: dbUrl,
  dbPostgresSchema: 'appview',
})
assert.ok(app.port)
console.log('local AppView started')
const { Secp256k1Keypair, formatDidKey, verifySignature } = await import(
  '@atproto/crypto'
)
const { AtpAgent } = await import('@atproto/api')
const { RepoSubscription } = await import('@atproto/bsky')
const handles = new Map()
const idResolver = app.dataplane.idResolver
idResolver.handle.resolve = async (handle) => handles.get(handle)
const reader = new AtpAgent({ service: app.url })

async function transfer(source, dir) {
  const { did, agent } = source
  const identity = await idResolver.did.resolveAtprotoData(did, true)
  assert.equal(identity.pds, source.service)
  assert.equal(identity.signingKey, source.signingKey)
  const sync = agent.com.atproto.sync
  const { data: head } = await sync.getLatestCommit({ did })
  const archive = dir + '/source.car'
  writeFileSync(archive, (await sync.getRepo({ did })).data)
  let cursor
  do {
    const { data } = await sync.listBlobs({ did, cursor, limit: 1 })
    for (const cid of data.cids) {
      assert.match(cid, /^b[a-z2-7]+$/)
      const blob = await sync.getBlob({ did, cid })
      writeFileSync(dir + '/blobs/' + cid, blob.data, { flag: 'wx' })
    }
    cursor = data.cursor
  } while (cursor)
  assert.deepEqual((await sync.getLatestCommit({ did })).data, head)
  execFileSync(
    resolve(process.env.PDS_BIN, 'server'),
    ['import', did, identity.signingKey, head.cid, archive],
    { cwd: dir },
  )
}

async function transition(service, dir, did, active) {
  const method = active ? 'activateAccount' : 'deactivateAccount'
  const response = await fetch(service + '/xrpc/com.atproto.server.' + method, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      authorization: 'Bearer ' + readFileSync(dir + '/access.token', 'utf8').trim(),
    },
    body: active ? undefined : '{}',
  })
  assert.equal(response.status, 200)
  const check = await new AtpAgent({service}).com.atproto.sync.getRepoStatus({did})
  assert.equal(check.data.active, active)
}

async function provision(name, source) {
  const dir = process.env.PGHOST + '/' + name
  const handle = source?.handle ?? name + '.test'
  execFileSync('sh', [
    resolve(process.env.PDS_BIN, 'init-local.sh'),
    dir,
    handle,
  ])
  writeFileSync(dir + '/appview.did', app.serverDid)
  writeFileSync(dir + '/appview.port', String(app.port))
  const { x, y } = createPublicKey(readFileSync(dir + '/signing.pem')).export({
    format: 'jwk',
  })
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(x, 'base64url'),
    Buffer.from(y, 'base64url'),
  ])
  const signingKey = formatDidKey(
    'ES256',
    ECDH.convertKey(point, 'prime256v1', undefined, undefined, 'compressed'),
  )
  const signer = source?.signer ?? (await Secp256k1Keypair.create())
  const probe = net.createServer().listen(0)
  await once(probe, 'listening')
  const { port } = probe.address()
  await new Promise((done) => probe.close(done))
  const service = 'http://127.0.0.1:' + port
  if (source) await transfer(source, dir)
  const did =
    source?.did ??
    (await plc.getClient().createDid({
      signingKey,
      rotationKeys: [signer.did()],
      handle,
      pds: service,
      signer,
    }))
  handles.set(handle, did)
  const server = spawn(
    resolve(process.env.PDS_BIN, 'server'),
    ['local', did, String(port)],
    {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  )
  const sub = new RepoSubscription({
    service: service.replace('http:', 'ws:'),
    db: app.db,
    idResolver,
    backgroundConcurrency: 1,
  })
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    try {
      await sub.destroy()
    } finally {
      if (server.kill()) await once(server, 'exit')
    }
  }
  try {
    const [address] = await once(server.stdout, 'data', {
      signal: AbortSignal.timeout(5000),
    })
    assert.equal(address.toString().trim(), service)
    const agent = new AtpAgent({ service })
    if (source) {
      await transition(service, dir, did, false)
      await plc.getClient().updateData(did, signer, (op) => {
        op.verificationMethods.atproto = signingKey
        op.services.atproto_pds.endpoint = service
        return op
      })
      const current = await idResolver.did.resolveAtprotoData(did, true)
      assert.equal(current.signingKey, signingKey)
      assert.equal(current.pds, service)
      assert.equal(current.handle, handle)
      await transition(service, dir, did, true)
      await transition(source.service, source.dir, did, false)
      await source[Symbol.asyncDispose]()
    }
    await agent.login({
      identifier: handle,
      password: readFileSync(dir + '/app-password', 'utf8').trim(),
    })
    assert.equal(agent.session.did, did)
    await sub.start()
    return {
      agent,
      signer,
      did,
      handle,
      service,
      dir,
      signingKey,
      [Symbol.asyncDispose]: close,
    }
  } catch (error) {
    await close()
    throw error
  }
}

async function eventually(label, check) {
  for (let i = 0; i < 50; i++) {
    if (await check()) return
    await delay(200)
  }
  assert.fail(label)
}

await using alice = await provision('alice')
await using bob = await provision('bob')
const url = bob.service + '/xrpc/app.bsky.actor.getProfile?actor=' + alice.did
assert.equal((await fetch(url)).status, 401)
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)
const {
  data: { blob },
} = await alice.agent.uploadBlob(image, { encoding: 'image/png' })
const post = await alice.agent.post({
  embed: {
    $type: 'app.bsky.embed.images',
    images: [{ image: blob, alt: 'pixel' }],
  },
  text: 'Local test',
  createdAt: new Date().toISOString(),
})
const getPost = async () =>
  (await reader.app.bsky.feed.getPosts({ uris: [post.uri] })).data.posts[0]
await eventually('post missing', async () => !!(await getPost()))
const indexed = await getPost()
assert.equal(indexed.author.did, alice.did)
assert.equal(indexed.author.handle, alice.handle)
assert.equal(indexed.cid, post.cid)
assert.equal(indexed.record.text, 'Local test')
const follow = await bob.agent.follow(alice.did)
const followers = async () =>
  (await reader.app.bsky.graph.getFollowers({ actor: alice.did })).data
    .followers
await eventually('follow missing', async () => (await followers()).length === 1)
assert.equal((await followers())[0].did, bob.did)
const like = await bob.agent.like(post.uri, post.cid)
await eventually('like missing', async () => (await getPost()).likeCount === 1)
const viewed = async () =>
  (await bob.agent.app.bsky.feed.getPosts({ uris: [post.uri] })).data.posts[0]
assert.equal((await viewed()).viewer.like, like.uri)
const profile = await bob.agent.app.bsky.actor.getProfile({ actor: alice.did })
assert.equal(profile.data.viewer.following, follow.uri)
const graph = await alice.agent.app.bsky.graph.getFollowers({
  actor: alice.did,
})
assert.equal(graph.data.followers[0].did, bob.did)
const likes = await alice.agent.app.bsky.feed.getLikes({ uri: post.uri })
assert.equal(likes.data.likes[0].actor.did, bob.did)
await bob.agent.deleteLike(like.uri)
await eventually('like retained', async () => (await getPost()).likeCount === 0)
assert.equal((await viewed()).viewer.like, undefined)
await bob.agent.deleteFollow(follow.uri)
await eventually(
  'follow retained',
  async () => (await followers()).length === 0,
)
await using moved = await provision('moved', alice)
assert.equal(moved.did, alice.did)
assert.notEqual(moved.signingKey, alice.signingKey)
assert.notEqual(moved.service, alice.service)
const restored = await moved.agent.com.atproto.repo.getRecord({
  repo: moved.did,
  collection: 'app.bsky.feed.post',
  rkey: post.uri.split('/').at(-1),
})
assert.equal(restored.data.cid, post.cid)
const transferred = await moved.agent.com.atproto.sync.getBlob({
  did: moved.did,
  cid: blob.ref.toString(),
})
assert.deepEqual(Buffer.from(transferred.data), image)
const oldAccess = await fetch(
  moved.service + '/xrpc/com.atproto.server.getSession',
  {
    headers: { authorization: 'Bearer ' + alice.agent.session.accessJwt },
  },
)
assert.equal(oldAccess.status, 401)
const newLike = await moved.agent.like(post.uri, post.cid)
await eventually(
  'new signer like missing',
  async () => (await getPost()).likeCount === 1,
)
const view = await moved.agent.app.bsky.feed.getPosts({ uris: [post.uri] })
assert.equal(view.data.posts[0].viewer.like, newLike.uri)
await moved.agent.deleteLike(newLike.uri)
await moved.agent.deletePost(post.uri)
console.log(
  'Verified local PLC key and endpoint rotation, prior record and isolated sessions',
)
await eventually('post retained', async () => !(await getPost()))
console.log('AppView indexed a post, a follow, a like and all three deletions')

// Observe the service boundary separately from the real AppView.
const received = []
await using redirect = createServer((req, res) => {
  received.push(req)
  res.writeHead(302, {
    Location: bob.service + '/xrpc/com.atproto.server.describeServer',
  })
  res.end()
}).listen(0)
await once(redirect, 'listening')
writeFileSync(bob.dir + '/appview.port', String(redirect.address().port))
const headers = {
  Authorization: 'Bearer ' + bob.agent.session.accessJwt,
  Cookie: 'test=private',
}
const nonces = new Set()
for (let i = 0; i < 2; i++) {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(4000),
  })
  assert.equal(response.status, 502)
  const req = received[i]
  assert.equal(req.headers.cookie, undefined)
  assert.ok(req.headers.authorization !== headers.Authorization)
  const [h, p, s] = req.headers.authorization.slice(7).split('.')
  assert.ok(
    await verifySignature(
      bob.signingKey,
      Buffer.from(h + '.' + p),
      Buffer.from(s, 'base64url'),
    ),
  )
  const claims = JSON.parse(Buffer.from(p, 'base64url'))
  assert.equal(claims.aud, app.serverDid)
  assert.equal(claims.iss, bob.did)
  assert.equal(claims.lxm, 'app.bsky.actor.getProfile')
  assert.equal(claims.exp - claims.iat, 60)
  assert.match(claims.jti, /^[0-9a-f]{32}$/i)
  nonces.add(claims.jti)
}
assert.equal(nonces.size, 2)
assert.equal(received.length, 2)
console.log(
  'Verified method-scoped service tokens, cookie isolation and redirect rejection',
)

// A stalled upstream must not monopolise the single foreground listener.
await using stalled = createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'application/json' })
  response.write('{')
}).listen(0)
await once(stalled, 'listening')
writeFileSync(bob.dir + '/appview.port', String(stalled.address().port))
const start = performance.now()
const timedOut = await fetch(url, { headers, signal: AbortSignal.timeout(6000) })
assert.equal(timedOut.status, 502)
assert.ok(performance.now() - start > 2500)
assert.equal((await bob.agent.com.atproto.server.getSession()).data.did, bob.did)
console.log('AppView timeout released the listener and preserved the active session')
