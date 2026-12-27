import { describe, expect, it } from 'vitest'
import {
  addImportedFlow,
  CUE_FLOW_PACKAGE_VERSION,
  cueFlowAppLink,
  cueFlowWebLink,
  packCueFlow,
  packOfLink,
  unpackCueFlow,
} from './cueFlowPackage'
import { BUNDLED_FLOWS, type CueFlow } from './cueFlows'

const flow = (
  id: string,
  name: string,
  markPoint = true,
  rules: CueFlow['rules'] = [],
): CueFlow => ({
  id,
  name,
  markPoint,
  rules,
})

describe('flow package', () => {
  it('round-trips every bundled flow so a shared flow arrives exactly as it left', () => {
    for (const f of BUNDLED_FLOWS) {
      expect(unpackCueFlow(packCueFlow(f, 'X'))).toEqual({
        ok: true,
        flow: { name: 'X', markPoint: f.markPoint, rules: f.rules },
      })
    }
  })

  it('never carries the id, which belongs to the sender library', () => {
    const parsed = JSON.parse(packCueFlow(BUNDLED_FLOWS[0], 'X'))
    expect(parsed.flow.id).toBeUndefined()
    expect(parsed.surcoflow).toBe(CUE_FLOW_PACKAGE_VERSION)
    expect(CUE_FLOW_PACKAGE_VERSION).toBe(1)
  })

  it('refuses a newer package instead of reading it wrong', () => {
    expect(unpackCueFlow('{"surcoflow":2,"flow":{"rules":[]}}')).toEqual({
      ok: false,
      reason: 'newer',
    })
  })

  it.each(['', 'null', '{"surcoflow":1}', '{"surcoflow":1,"flow":{"rules":"x"}}', '\u0000PNG'])(
    'refuses what is not a flow: %j',
    (text) => {
      expect(unpackCueFlow(text)).toEqual({ ok: false, reason: 'invalid' })
    },
  )

  it('keeps a rule it does not know so a newer Surco flow survives a round trip', () => {
    const known = BUNDLED_FLOWS.find((b) => b.rules.length > 0)?.rules[0]
    const text = JSON.stringify({
      surcoflow: 1,
      flow: { name: 'F', rules: [known, { ...known, from: 'future-thing' }] },
    })
    const result = unpackCueFlow(text)
    expect(result.ok && result.flow.rules).toEqual([known])
    expect(result.ok && result.flow.foreign).toEqual([
      { at: 1, rule: { ...known, from: 'future-thing' } },
    ])
  })

  it('carries the unknown rules of a flow when packing it again', () => {
    const known = BUNDLED_FLOWS.find((b) => b.rules.length > 0)?.rules[0]
    const first = unpackCueFlow(
      JSON.stringify({
        surcoflow: 1,
        flow: { name: 'F', rules: [known, { ...known, from: 'x' }] },
      }),
    )
    if (!first.ok) throw new Error('unpack failed')
    const again = unpackCueFlow(packCueFlow({ id: 'a', ...first.flow }, 'F'))
    expect(again).toEqual(first)
  })
})

describe('flow links', () => {
  const p = packCueFlow(BUNDLED_FLOWS[0], 'Entrada à 32 ×3 «ñ»')
  const web = cueFlowWebLink(p)
  const app = cueFlowAppLink(p)

  it('round-trips non-ASCII names through the web and app links', () => {
    expect(web.startsWith('https://getsurco.app/marcar#')).toBe(true)
    expect(app.startsWith('surcoapp://flow/')).toBe(true)
    expect(packOfLink(web)).toBe(p)
    expect(packOfLink(app)).toBe(p)
    expect(web.split('#')[1]).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('reads a link the way a chat leaves it', () => {
    expect(packOfLink(`${web}).`)).toBe(p)
    expect(packOfLink(` ${web}\n`)).toBe(p)
    expect(packOfLink(web.replace('#', '%23'))).toBe(p)
    expect(packOfLink(web.split('#')[1])).toBe(p)
  })

  it('refuses links that are not a flow', () => {
    expect(packOfLink('surco://media/x')).toBeNull()
    expect(packOfLink('surcoapp://other/abc')).toBeNull()
    expect(packOfLink('https://getsurco.app/marcar#@@@')).toBeNull()
  })

  it('accepts the site with www, plain http or a trailing slash', () => {
    const fragment = web.split('#')[1]
    expect(packOfLink(`https://www.getsurco.app/marcar#${fragment}`)).toBe(p)
    expect(packOfLink(`http://getsurco.app/marcar#${fragment}`)).toBe(p)
    expect(packOfLink(`https://getsurco.app/marcar/#${fragment}`)).toBe(p)
  })

  it('refuses a domain the site does not own', () => {
    const fragment = web.split('#')[1]
    expect(packOfLink(`https://surco.app/marcar#${fragment}`)).toBeNull()
    expect(packOfLink(`https://evilgetsurco.app/marcar#${fragment}`)).toBeNull()
    expect(packOfLink(`https://getsurco.app/other#${fragment}`)).toBeNull()
  })
})

describe('addImportedFlow', () => {
  const name = (f: CueFlow) => f.name
  const incoming = (n: string, markPoint = false) => ({ name: n, markPoint, rules: [] })

  it('appends and never overwrites what the DJ already has', () => {
    const flows = [flow('a', 'A'), flow('b', 'B')]
    const result = addImportedFlow(flows, incoming('C'), 'new', name)
    expect(result.flows.slice(0, 2)).toEqual(flows)
    expect(result.flows[2]).toEqual({ id: 'new', ...incoming('C') })
    expect(result.id).toBe('new')
  })

  it('renames a taken name by its displayed form, skipping numbers in use', () => {
    const flows = [flow('a', 'Mi flujo'), flow('b', 'Mi flujo 2')]
    const result = addImportedFlow(flows, incoming('Mi flujo'), 'new', name)
    expect(result.flows.at(-1)?.name).toBe('Mi flujo 3')
  })

  it('counts the translated name of a bundled flow as taken', () => {
    const flows = [flow('mix-in', '')]
    const result = addImportedFlow(flows, incoming('Entrada'), 'new', () => 'Entrada')
    expect(result.flows.at(-1)?.name).toBe('Entrada 2')
  })

  // An unnamed flow shows the same placeholder as any other unnamed one, so a second unnamed
  // import would be indistinguishable in the list unless it is numbered too. The first stays
  // unnamed, so its placeholder follows the language instead of freezing in today's.
  it('keeps a first unnamed import unnamed and numbers a second by the name it is shown with', () => {
    const shown = (f: CueFlow) => f.name || 'Sin nombre'
    const first = addImportedFlow([], incoming(''), 'one', shown)
    const second = addImportedFlow(first.flows, incoming('', true), 'two', shown)
    expect(second.flows.map((f) => f.name)).toEqual(['', 'Sin nombre 2'])
  })

  it('reuses the flow that already has the same rules instead of duplicating it', () => {
    const flows = [flow('a', 'A', false), flow('b', 'B', true)]
    const result = addImportedFlow(flows, incoming('Other', true), 'new', name)
    expect(result).toEqual({ flows, id: 'b' })
  })
})
