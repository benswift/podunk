import {isDatetimeString, parseLanguageString, isValidUri} from "@atproto/syntax"
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'

// Upstream TypeScript uses .js specifiers for sibling source modules.
registerHooks({
  resolve(specifier, context, next) {
    const local = specifier.startsWith('.') && specifier.endsWith('.js')
    return next(local ? specifier.slice(0, -3) + '.ts' : specifier, context)
  },
})

const validators = {}
validators.datetime = isDatetimeString
validators.language = text => parseLanguageString(text) !== null
validators.uri = isValidUri
for (const [file, name] of Object.entries({
  recordkey: 'RecordKey',
  tid: 'Tid',
  handle: 'Handle',
  did: 'Did',
  nsid: 'Nsid',
  'at-identifier': 'AtIdentifier',
})) {
  const source = await import(`../../.work/atproto/packages/syntax/src/${file}.ts`)
  validators[name.toLowerCase()] = source['isValid' + name]
}
const { isAtUriString } = await import("../../.work/atproto/packages/syntax/src/aturi_validation.ts")
validators.aturi = text => isAtUriString(text, { strict: true })
validators.path = text => {
  const parts = text.split("/")
  return parts.length === 2 && validators.nsid(parts[0]) && validators.recordkey(parts[1])
}
const cases = JSON.parse(readFileSync(0, 'utf8'))
console.log(JSON.stringify(cases.map(([kind, text]) => validators[kind](text))))
