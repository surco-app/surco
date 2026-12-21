import { cueFlowAppLink, cueFlowWebLink, unpackCueFlow } from '@surco/shared/cueFlowPackage'
import { BUNDLED_FLOWS, sameFlowRules } from '@surco/shared/cueFlows'
import { describe, expect, it } from 'vitest'
import { LANGUAGES } from '../i18n'
import { loadCueFlowWords } from './cueFlowWords'
import { MARKING_WAYS, markingWayRows } from './markingWays'

// The gallery is the one page that tells a DJ which ways of marking exist, so a row that opens
// nothing, or one named in another language than the page, sends them off with a broken flow.
describe.each(LANGUAGES)('marking ways in %s', (lng) => {
  it('lists every bundled flow in Surco order, each as a link that unpacks', async () => {
    const words = await loadCueFlowWords(lng)
    const rows = markingWayRows(MARKING_WAYS, words)
    expect(rows.map((r) => r.name)).toEqual(
      BUNDLED_FLOWS.map((f) => words(`cueFlows.builtIn.${f.id}`)),
    )
    for (const [i, row] of rows.entries()) {
      const read = unpackCueFlow(row.pack)
      expect(read.ok).toBe(true)
      if (read.ok) expect(sameFlowRules(read.flow, BUNDLED_FLOWS[i])).toBe(true)
    }
  })

  it('links the name to its page on the same site and Abrir en Surco to the app', async () => {
    const words = await loadCueFlowWords(lng)
    for (const row of markingWayRows(MARKING_WAYS, words)) {
      expect(row.href).toBe(`/marcar#${cueFlowWebLink(row.pack).split('#')[1]}`)
      expect(row.openHref).toBe(cueFlowAppLink(row.pack))
    }
  })

  it('describes each flow that has a description and leaves the rest bare', async () => {
    const words = await loadCueFlowWords(lng)
    const rows = markingWayRows(MARKING_WAYS, words)
    for (const [i, row] of rows.entries()) {
      const key = `cueFlows.description.${BUNDLED_FLOWS[i].id}`
      const described = words(key) !== key
      expect(row.description).toBe(described ? words(key) : null)
    }
  })
})

describe('a pack added from a shared link', () => {
  it('is listed under the name it was shared with', async () => {
    const words = await loadCueFlowWords('es')
    const { packCueFlow } = await import('@surco/shared/cueFlowPackage')
    const pack = packCueFlow(BUNDLED_FLOWS[0], 'De un colega')
    const [row] = markingWayRows([{ pack }], words)
    expect(row.name).toBe('De un colega')
    expect(row.pack).toBe(pack)
  })

  it('stops the build when the pack cannot be read', async () => {
    const words = await loadCueFlowWords('es')
    expect(() => markingWayRows([{ pack: 'nope' }], words)).toThrow()
  })
})
