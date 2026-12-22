import { Secp256k1Keypair } from '@atproto/crypto'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AtpAgent } from '@atproto/api'
import { readCarWithRoot } from '@atproto/car'
import { getSigningDidKey } from '@atproto/common-web'
import { MemoryBlockstore, Repo, verifyRepoCar } from '@atproto/repo'

const [service, dir, phase] = process.argv.slice(2)
assert.equal(new URL(service).hostname, '127.0.0.1')
const { did, signing, token } = JSON.parse(
  readFileSync(join(dir, 'session.json')),
)
const agent = new AtpAgent({ service })
const sync = agent.com.atproto.sync
const sourceFile = join(dir, 'source.car')
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)
const collection = 'app.bsky.feed.post'
const target = { repo: did, collection, rkey: '3jzfcijpj2z2a' }

async function load(bytes, key) {
  await verifyRepoCar(bytes, did, key)
  const { root, blocks } = await readCarWithRoot(bytes)
  const repo = await Repo.load(new MemoryBlockstore(blocks), root)
  assert.equal(repo.did, did)
  return repo
}

if (phase === 'source') {
  const headers = { authorization: 'Bearer ' + token }
  const upload = await fetch(service + '/xrpc/com.atproto.repo.uploadBlob', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'image/png' },
    body: image,
  })
  assert.equal(upload.status, 200)
  const { blob } = await upload.json()
  const record = {
    $type: collection,
    text: 'Before migration',
    createdAt: new Date().toISOString(),
    embed: {
      $type: 'app.bsky.embed.images',
      images: [{ image: blob, alt: 'pixel' }],
    },
  }
  const response = await fetch(
    service + '/xrpc/com.atproto.repo.createRecord',
    {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ ...target, record }),
    },
  )
  assert.equal(response.status, 200)
  for (let i = 0; i < 12; i++) {
    const result = await fetch(
      service + '/xrpc/com.atproto.repo.createRecord',
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          repo: did,
          collection: 'example.test.entry',
          rkey: 'entry' + i,
          record: { $type: 'example.test.entry', value: i % 6 },
        }),
      },
    )
    assert.equal(result.status, 200)
  }
  const { data } = await sync.getRepo({ did })
  const repo = await load(data, signing)
  const latest = (await sync.getLatestCommit({ did })).data
  assert.equal(repo.cid.toString(), latest.cid)
  const cid = blob.ref.$link
  assert.deepEqual((await sync.listBlobs({ did })).data, {
    cids: [cid],
    cursor: cid,
  })
  const bytes = (await sync.getBlob({ did, cid })).data
  assert.deepEqual(Buffer.from(bytes), image)
  writeFileSync(sourceFile, data)
  writeFileSync(join(dir, 'pixel'), bytes)
  writeFileSync(
    join(dir, 'metadata.json'),
    JSON.stringify({
      cid,
      head: latest.cid,
      unrelated: (await Secp256k1Keypair.create()).did(),
    }),
  )
} else {
  const before = await load(readFileSync(sourceFile), signing)
  const description = await agent.com.atproto.repo.describeRepo({ repo: did })
  assert.deepEqual(description.data.collections, [
    collection,
    'example.test.entry',
  ])
  const key = getSigningDidKey(
    await (await fetch(service + '/.well-known/did.json')).json(),
  )
  assert.notEqual(key, signing)
  const after = await load((await sync.getRepo({ did })).data, key)
  assert.ok(after.commit.rev > before.commit.rev)
  assert.notEqual(after.cid.toString(), before.cid.toString())
  if (phase === 'destination') {
    assert.equal(after.commit.data.toString(), before.commit.data.toString())
    const { data } = await agent.com.atproto.repo.getRecord(target)
    assert.equal(data.value.text, 'Before migration')
    const cid = data.value.embed.images[0].image.ref.toString()
    assert.deepEqual((await sync.listBlobs({ did })).data, {
      cids: [cid],
      cursor: cid,
    })
    assert.deepEqual(
      Buffer.from((await sync.getBlob({ did, cid })).data),
      image,
    )
    await agent.login({
      identifier: 'repository.test',
      password: readFileSync(
        join(dir, 'destination/app-password'),
        'utf8',
      ).trim(),
    })
    const added = await agent.post({
      text: 'After migration',
      createdAt: new Date().toISOString(),
    })
    writeFileSync(join(dir, 'post.json'), JSON.stringify(added))
  } else {
    const post = JSON.parse(readFileSync(join(dir, 'post.json')))
    const { data } = await agent.com.atproto.repo.getRecord({
      ...target,
      rkey: post.uri.split('/').at(-1),
    })
    assert.equal(data.cid, post.cid)
    assert.equal(data.value.text, 'After migration')
    assert.equal(
      (await agent.com.atproto.repo.getRecord(target)).data.value.text,
      'Before migration',
    )
  }
}
