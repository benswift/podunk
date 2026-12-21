import assert from 'node:assert/strict'
import { AtpAgent } from '@atproto/api'
import { getHandle, getPdsEndpoint, getSigningDidKey, isValidDidDoc } from '@atproto/common-web'
import { verifyRepoCar } from '@atproto/repo'

const [service] = process.argv.slice(2)
assert.equal(new URL(service).hostname, '127.0.0.1')
const did = 'did:web:repository.test'
const handle = 'repository.test'
const agent = new AtpAgent({ service })
const wellKnown = await fetch(service + '/.well-known/atproto-did')
assert.equal(wellKnown.status, 200)
assert.equal(await wellKnown.text(), did)
const doc = await (await fetch(service + '/.well-known/did.json')).json()
assert.ok(isValidDidDoc(doc))
assert.equal(getHandle(doc), handle)
assert.equal(getPdsEndpoint(doc), 'https://' + handle)
const api = agent.com.atproto
assert.equal((await api.identity.resolveHandle({ handle })).data.did, did)
await assert.rejects(api.identity.resolveHandle({ handle: 'unknown.test' }), e => e.error === 'HandleNotFound')
assert.deepEqual((await api.identity.resolveDid({ did })).data.didDoc, doc)
const description = (await api.repo.describeRepo({ repo: handle })).data
assert.equal(description.handle, handle)
assert.deepEqual(description.didDoc, doc)
assert.deepEqual(description.collections, [])
assert.equal((await api.sync.getRepoStatus({ did })).data.active, true)
const repo = await api.sync.getRepo({ did })
await verifyRepoCar(repo.data, did, getSigningDidKey(doc))
console.log('Official client resolved the local handle, DID document and signing key and verified the CAR')
