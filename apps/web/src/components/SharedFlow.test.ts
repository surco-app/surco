// @vitest-environment jsdom
import { EXAMPLE_DURATION_MS, examplePlan } from '@surco/shared/cueExampleTrack'
import { cueFlowAppLink, cueFlowWebLink, packCueFlow } from '@surco/shared/cueFlowPackage'
import { MIX_IN_3X64 } from '@surco/shared/cueFlows'
import { cueRuleSentence } from '@surco/shared/cueRuleSentence'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadI18n } from '../i18n'
import es from '../i18n/locales/es.json'
import { loadCueFlowWords } from '../lib/cueFlowWords'
import { HOME, PAGES } from '../lib/nav'
import SharedFlowPage from './SharedFlow'

let root: Root | null = null

afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = null
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  history.replaceState(null, '', '/marcar')
  document.body.replaceChildren()
})

const NAME = 'Cuenta atrás de Vicent'
const PACK = packCueFlow(MIX_IN_3X64, NAME)
const hashOf = (pack: string): string => cueFlowWebLink(pack).split('#')[1]

const byId = (container: HTMLElement, id: string) =>
  container.querySelector<HTMLElement>(`[data-testid="${id}"]`)

async function settle(container: HTMLElement, id: string): Promise<HTMLElement> {
  for (let i = 0; i < 50; i++) {
    const found = byId(container, id)
    if (found) return found
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)))
  }
  throw new Error(`${id} never showed up`)
}

async function openPage(hash: string, lang: string | null = 'es'): Promise<HTMLElement> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  if (lang) localStorage.setItem('surco_lang', lang)
  history.replaceState(null, '', `/marcar#${hash}`)
  const i18n = await loadI18n('en')
  const container = document.createElement('div')
  document.body.append(container)
  await act(async () => {
    root = createRoot(container)
    root.render(createElement(SharedFlowPage, { i18n }))
  })
  return container
}

// A DJ opens a link another DJ pasted in a chat, often without Surco at hand: the page has to
// show what that flow marks, in Surco's words, before asking them to install anything.
describe('shared flow page', () => {
  it('draws what Surco would mark, with the shipped description and each rule as Surco says it', async () => {
    const container = await openPage(hashOf(PACK))
    await settle(container, 'shared-flow')
    const words = await loadCueFlowWords('es')
    expect(byId(container, 'shared-flow-name')?.textContent).toBe(NAME)
    expect(byId(container, 'shared-flow-description')?.textContent).toBe(
      words('cueFlows.description.mix-in-3x64'),
    )
    const rows = [...container.querySelectorAll('[data-testid="shared-flow-rule"]')]
    expect(rows.map((r) => r.textContent)).toEqual(
      MIX_IN_3X64.rules.map((rule) => cueRuleSentence(rule, words, 'es')),
    )
    const plan = examplePlan(MIX_IN_3X64)
    if (plan.status !== 'plan') throw new Error('the example plan has no cues')
    const drawn = [...container.querySelectorAll<HTMLElement>('[data-testid^="flow-wave-hot-"]')]
      .map((m) => Number.parseFloat(m.style.left) / 100)
      .sort((a, b) => a - b)
    const planned = plan.wanted
      .filter((c) => c.kind !== 0)
      .map((c) => c.ms / EXAMPLE_DURATION_MS)
      .sort((a, b) => a - b)
    expect(drawn.length).toBe(planned.length)
    for (const [i, x] of drawn.entries()) expect(x).toBeCloseTo(planned[i], 6)
  })

  // The shipped line promises the marks of the flow as Surco ships it; a DJ's own rules mark
  // something else, and the rows have to say it all.
  it('leaves the description out for a flow whose rules the DJ changed', async () => {
    const own = {
      ...MIX_IN_3X64,
      rules: [{ ...MIX_IN_3X64.rules[0], bars: 8 }],
    }
    const container = await openPage(hashOf(packCueFlow(own, NAME)))
    await settle(container, 'shared-flow')
    expect(byId(container, 'shared-flow-name')?.textContent).toBe(NAME)
    expect(byId(container, 'shared-flow-description')).toBeNull()
  })

  it('opens the same flow in Surco, and offers it as a file when Surco does not open', async () => {
    const files: Blob[] = []
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL(blob: Blob) {
          files.push(blob)
          return 'blob:flow'
        }
        static revokeObjectURL() {}
      },
    )
    const container = await openPage(hashOf(PACK))
    await settle(container, 'shared-flow')
    expect(byId(container, 'shared-flow-open')?.getAttribute('href')).toBe(cueFlowAppLink(PACK))
    expect(byId(container, 'shared-flow-open')?.textContent).toBe('Abrir en Surco')
    const file = byId(container, 'shared-flow-download')
    expect(file?.textContent).toBe('Descargar archivo')
    expect(file?.getAttribute('href')).toBe('blob:flow')
    expect(file?.getAttribute('download')).toBe(`${NAME}.surcoflow`)
    const reader = new FileReader()
    const text = new Promise((resolve) =>
      reader.addEventListener('load', () => resolve(reader.result)),
    )
    reader.readAsText(files.at(-1) as Blob)
    expect(await text).toBe(PACK)
    const getSurco = byId(container, 'shared-flow-get-surco')
    expect(getSurco?.closest('p')?.textContent).toBe('¿No se abre? Descarga Surco')
    expect(getSurco?.getAttribute('href')).toBe(`${HOME.es}#instalar`)
  })

  it('says a broken link carries no flow and leads to the marking ways', async () => {
    const container = await openPage('not-a-flow')
    const error = await settle(container, 'shared-flow-invalid')
    expect(error.textContent).toContain(es.sharedFlow.invalid)
    expect(byId(container, 'shared-flow-marking-ways')?.getAttribute('href')).toBe(
      PAGES.markingWays.es,
    )
    expect(byId(container, 'shared-flow-open')).toBeNull()
  })

  it('asks to update Surco for a flow made by a newer Surco', async () => {
    const newer = JSON.stringify({ surcoflow: 99, flow: { name: NAME, rules: [] } })
    const container = await openPage(hashOf(newer))
    const error = await settle(container, 'shared-flow-newer')
    expect(error.textContent).toContain(es.sharedFlow.newer)
    expect(byId(container, 'shared-flow-get-surco')?.getAttribute('href')).toBe(
      `${HOME.es}#instalar`,
    )
  })

  // A second link pasted into the same tab only changes the hash: the browser loads nothing.
  it('draws the new flow when the hash changes', async () => {
    const container = await openPage(hashOf(PACK))
    await settle(container, 'shared-flow')
    await act(async () => {
      history.replaceState(null, '', `/marcar#${hashOf(packCueFlow(MIX_IN_3X64, 'Otra'))}`)
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    expect(byId(container, 'shared-flow-name')?.textContent).toBe('Otra')
  })

  it('speaks the browser language when the visitor never chose one', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-AT')
    const container = await openPage(hashOf(PACK), null)
    await settle(container, 'shared-flow')
    await vi.waitFor(() =>
      expect(byId(container, 'shared-flow-open')?.textContent).toBe('In Surco öffnen'),
    )
  })

  // The page has one address for every language, so the header's language menu leads back to
  // it: the choice has to take effect here, with the flow still on screen.
  it('switches language from the header without losing the flow', async () => {
    const container = await openPage(hashOf(PACK))
    await settle(container, 'shared-flow')
    await act(async () => byId(container, 'language-menu-toggle')?.click())
    await act(async () => byId(container, 'language-menu-it')?.click())
    await vi.waitFor(() =>
      expect(byId(container, 'shared-flow-open')?.textContent).toBe('Apri in Surco'),
    )
    expect(byId(container, 'language-menu-toggle')?.getAttribute('aria-expanded')).toBe('false')
    expect(byId(container, 'shared-flow-name')?.textContent).toBe(NAME)
    expect(localStorage.getItem('surco_lang')).toBe('it')
  })
})
