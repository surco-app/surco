// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it, vi } from 'vitest'
import { loadI18n } from '../i18n'
import { StatsView } from './Stats'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const stats = {
  days: [
    { date: '2026-10-29', mac: 4, windows: 3 },
    { date: '2026-11-04', mac: 273, windows: 757 },
  ],
}

const es = await loadI18n('es')

describe('hovering the weekly bars', () => {
  it('reads out the week under the pointer, and keeps it after a finger lifts', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () =>
      root.render(
        createElement(I18nextProvider, { i18n: es }, createElement(StatsView, { stats })),
      ),
    )
    const chart = host.querySelector('[data-testid="stats-weekly-chart"]') as HTMLElement
    const readout = () => host.querySelector('[data-testid="stats-week-readout"]')?.textContent
    chart.getBoundingClientRect = () => ({ left: 0, width: 220 }) as DOMRect
    const point = (type: string, pointerType: string) =>
      act(async () => {
        // jsdom has no PointerEvent; React reads the pointer type off whatever event arrives.
        const event = new MouseEvent(type, { bubbles: true, clientX: 215 })
        chart.dispatchEvent(Object.assign(event, { pointerType }))
      })
    expect(readout()).toBe('')
    await point('pointermove', 'mouse')
    expect(readout()).toBe('1.023 · semana incompleta')
    await point('pointerout', 'touch')
    expect(readout()).not.toBe('')
    await point('pointerout', 'mouse')
    expect(readout()).toBe('')
    await act(async () => root.unmount())
    host.remove()
  })
})
