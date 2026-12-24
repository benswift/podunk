// An empty PLC directory in memory, which prints its address and stops at the
// end of its input.
import { once } from 'node:events'
import './loopback.mjs'

const { TestPlc } = await import('@atproto/dev-env')
await using plc = await TestPlc.create({})
console.log('http://127.0.0.1:' + plc.port)
process.stdin.resume()
await once(process.stdin, 'end')
