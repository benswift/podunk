import assert from 'node:assert/strict'
import { AtpAgent } from '@atproto/api'
import { getHandle, getPdsEndpoint, getSigningDidKey, isValidDidDoc } from '@atproto/common-web'
import { verifyRepoCar } from '@atproto/repo'

// The last argument is the server's public name, if it has one.
const [service, did, handle, host] = process.argv.slice(2)
const url = new URL(service)
assert.equal(url.hostname, '127.0.0.1')
const agent = new AtpAgent({ service })
const api = agent.com.atproto
const wellKnown = await fetch(service + '/.well-known/atproto-did')
assert.equal(wellKnown.status, 200)
assert.equal(await wellKnown.text(), did)
const doc = (await api.identity.resolveDid({ did })).data.didDoc
assert.ok(isValidDidDoc(doc))
assert.equal(doc.id, did)
assert.equal(getHandle(doc), handle)
assert.equal(getPdsEndpoint(doc), 'https://' + (host ?? handle))
const served = await fetch(service + '/.well-known/did.json')
if (did.startsWith('did:plc:')) assert.equal(served.status, 404)
else assert.deepEqual(await served.json(), doc)
const server = await api.server.describeServer()
assert.equal(server.data.did, 'did:web:' + (host ?? 'localhost%3A' + url.port))
// OAuth is for clients on this machine.
const metadata = await fetch(service + '/.well-known/oauth-authorization-server')
assert.equal(metadata.status, host ? 400 : 200)
assert.equal((await api.identity.resolveHandle({ handle })).data.did, did)
await assert.rejects(api.identity.resolveHandle({ handle: 'unknown.test' }), e => e.error === 'HandleNotFound')
const description = (await api.repo.describeRepo({ repo: handle })).data
assert.equal(description.handle, handle)
assert.deepEqual(description.didDoc, doc)
assert.deepEqual(description.collections, [])
assert.equal((await api.sync.getRepoStatus({ did })).data.active, true)
const repo = await api.sync.getRepo({ did })
await verifyRepoCar(repo.data, did, getSigningDidKey(doc))
console.log('Official client resolved ' + did + ' and verified the CAR')
