// @vitest-environment jsdom
import { EXAMPLE_DROP, EXAMPLE_DURATION_MS, examplePlan } from '@surco/shared/cueExampleTrack'
import { MIX_IN_3X64 } from '@surco/shared/cueFlows'
import { HOT_KINDS } from '@surco/shared/cueRules'
import { hotCueColor, MEMORY_CUE_COLOR } from '@surco/shared/rekordboxCueColors'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadI18n } from '../i18n'
import FlowWave from './FlowWave'

let root: Root | null = null

afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = null
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

async function draw(flow: typeof MIX_IN_3X64): Promise<HTMLElement> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const i18n = await loadI18n('es')
  const container = document.createElement('div')
  document.body.append(container)
  const { id: _id, ...shared } = flow
  await act(async () => {
    root = createRoot(container)
    root.render(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(FlowWave, { flow: shared, height: 96 }),
      ),
    )
  })
  return container
}

const at = (el: Element | null): number => Number.parseFloat((el as HTMLElement).style.left) / 100

// The page promises the cues Surco would put on the example track, so every mark has to come
// from Surco's own plan: a cue drawn a bar off, or in another colour, teaches a DJ a flow
// that marks something else.
describe('flow wave', () => {
  it('puts each hot cue where Surco plans it, with its letter and its rekordbox colour', async () => {
    const container = await draw(MIX_IN_3X64)
    const plan = examplePlan(MIX_IN_3X64)
    if (plan.status !== 'plan') throw new Error('the example plan has no cues')
    const hot = plan.wanted.filter((c) => c.kind !== 0)
    expect(hot.length).toBe(3)
    for (const cue of hot) {
      const letter = 'ABCDEFGH'[HOT_KINDS.indexOf(cue.kind)]
      const mark = container.querySelector<HTMLElement>(`[data-testid="flow-wave-hot-${letter}"]`)
      expect(mark?.textContent).toBe(letter)
      expect(at(mark)).toBeCloseTo(cue.ms / EXAMPLE_DURATION_MS, 6)
      expect(mark?.dataset.colour).toBe(hotCueColor(cue.color))
    }
    expect(container.querySelectorAll('[data-testid^="flow-wave-hot-"]').length).toBe(hot.length)
  })

  it('draws each CALL Surco plans in the memory cue red', async () => {
    const container = await draw(MIX_IN_3X64)
    const plan = examplePlan(MIX_IN_3X64)
    if (plan.status !== 'plan') throw new Error('the example plan has no cues')
    const calls = [...new Set(plan.wanted.filter((c) => c.kind === 0).map((c) => c.ms))]
    expect(calls.length).toBeGreaterThan(0)
    for (const ms of calls) {
      const mark = container.querySelector<HTMLElement>(`[data-testid="flow-wave-call-${ms}"]`)
      expect(at(mark)).toBeCloseTo(ms / EXAMPLE_DURATION_MS, 6)
      expect(mark?.dataset.colour).toBe(MEMORY_CUE_COLOR)
    }
  })

  it('shows where the drop is, the point every rule counts from', async () => {
    const container = await draw(MIX_IN_3X64)
    const drop = container.querySelector('[data-testid="flow-wave-drop"]')
    expect(at(drop)).toBeCloseTo(EXAMPLE_DROP / EXAMPLE_DURATION_MS, 6)
    expect(drop?.textContent).toBe('drop')
  })
})
