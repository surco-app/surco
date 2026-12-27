import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LANGUAGES } from '../i18n'
import { loadCueFlowWords } from './cueFlowWords'

const read = (path: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'))

describe('cue flow words', () => {
  it.each(LANGUAGES)('stays in sync with Surco in %s', (lng) => {
    const surco = read(`../../../desktop/src/renderer/src/i18n/locales/${lng}.json`)
    expect(read(`../i18n/cueFlows/${lng}.json`)).toEqual({
      settings: { cueFlows: surco.settings.cueFlows },
      cueFlows: surco.cueFlows,
    })
  })

  it('says bars with the plural of each language, as the rule sentences need', async () => {
    const es = await loadCueFlowWords('es')
    const en = await loadCueFlowWords('en')
    expect(es('settings.cueFlows.bars', { count: 1 })).not.toBe(
      es('settings.cueFlows.bars', { count: 16 }),
    )
    expect(en('settings.cueFlows.bars', { count: 1 })).toMatch(/\b1\b.*bar$/)
    expect(en('settings.cueFlows.bars', { count: 16 })).toMatch(/\b16\b.*bars$/)
  })
})
