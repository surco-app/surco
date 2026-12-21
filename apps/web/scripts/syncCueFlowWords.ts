// Copies the cue flow words out of Surco's own locales, so the site says each rule exactly
// as the app does. Run `npm run sync:cue-words` after the desktop wording changes.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const LANGUAGES = ['es', 'en', 'de', 'fr', 'pt-BR', 'ja', 'ca', 'it']
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

mkdirSync(here('../src/i18n/cueFlows'), { recursive: true })
for (const lng of LANGUAGES) {
  const surco = JSON.parse(
    readFileSync(here(`../../desktop/src/renderer/src/i18n/locales/${lng}.json`), 'utf8'),
  )
  const words = { settings: { cueFlows: surco.settings.cueFlows }, cueFlows: surco.cueFlows }
  writeFileSync(here(`../src/i18n/cueFlows/${lng}.json`), `${JSON.stringify(words, null, 2)}\n`)
}
