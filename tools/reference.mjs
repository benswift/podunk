import { isValidRecordKey } from '../.work/atproto/packages/syntax/src/recordkey.ts'
import { isValidTid } from '../.work/atproto/packages/syntax/src/tid.ts'
import { readFileSync } from 'node:fs'

const validators = { recordkey: isValidRecordKey, tid: isValidTid }
const cases = JSON.parse(readFileSync(0, 'utf8'))
console.log(JSON.stringify(cases.map(([kind, text]) => validators[kind](text))))
