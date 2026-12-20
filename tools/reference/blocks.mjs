import { readFileSync } from 'node:fs'
import { cidForLex, encode } from '@atproto/lex-cbor'

const values = JSON.parse(readFileSync(0, 'utf8'))
const results = await Promise.all(values.map(async value => [
  Buffer.from(encode(value)).toString('base64'),
  (await cidForLex(value)).toString(),
]))
console.log(JSON.stringify(results))
