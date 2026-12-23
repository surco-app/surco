// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LoudnessResult, NormalizeConfig } from '../../../shared/types'
import i18n from '../i18n'
import { NormalizeFinding } from './NormalizeFinding'

const OFF: NormalizeConfig = { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 }

function measured(truePeakDb: number): LoudnessResult {
  return {
    integratedLufs: -18,
    truePeakDb,
    lra: 6,
    channelBalanceDb: null,
    dcOffset: null,
    crestDb: null,
    noiseFloorDb: null,
  } as LoudnessResult
}

function show(
  loudness: LoudnessResult | null | undefined,
  value: NormalizeConfig = OFF,
): { onApply: ReturnType<typeof vi.fn>; update: (next: NormalizeConfig) => void } {
  const onApply = vi.fn()
  const ui = (v: NormalizeConfig): React.JSX.Element => (
    <NormalizeFinding loudness={loudness} value={v} onApply={onApply} />
  )
  const { rerender } = render(ui(value))
  return { onApply, update: (next) => rerender(ui(next)) }
}

const reserved = (): string[] =>
  screen.getAllByTestId('normalize-finding-sizer').map((el) => el.outerHTML)

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

describe('NormalizeFinding', () => {
  it('says how far the peaks reach and offers the room left under them', () => {
    const { onApply } = show(measured(-5.5))
    expect(screen.getByTestId('normalize-finding')).toHaveTextContent(
      'Peaks reach -5.5 dB. It can go up 4.5 dB without the limiter.',
    )
    const action = screen.getByRole('button', { name: 'Raise 4.5 dB' })
    fireEvent.click(action)
    expect(onApply).toHaveBeenCalledTimes(1)
  })

  // Under a decibel the change is barely heard, and a hot track would only be turned down.
  it.each([-1.5, -1, 0.3])('offers nothing for a track peaking at %s dB', (peak) => {
    show(measured(peak))
    expect(screen.getByTestId('normalize-finding')).toHaveTextContent(
      'There is no room to raise it without the limiter.',
    )
    expect(screen.queryByTestId('normalize-suggest')).not.toBeInTheDocument()
  })

  // Decided on the raw figure, a hair of floating point under 1 would read "can go up 1.0"
  // on one track and "no room" on the next one with the same peak on screen.
  it.each([-2, -2 + 1e-9, -2 - 1e-9])('offers exactly one decibel at %s', (peak) => {
    show(measured(peak))
    expect(screen.getByTestId('normalize-finding')).toHaveTextContent('Peaks reach -2.0 dB')
    expect(screen.getByRole('button', { name: 'Raise 1.0 dB' })).toBeInTheDocument()
  })

  it.each([-1, -1 + 1e-9, -1 - 1e-9])('reads as applied with the peak set to %s', (peakDb) => {
    const { onApply } = show(measured(-5.5), { ...OFF, mode: 'peak', peakDb })
    const action = screen.getByRole('button', { name: 'Applied' })
    expect(action).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(action)
    expect(onApply).not.toHaveBeenCalled()
  })

  it.each<[string, NormalizeConfig]>([
    ['another peak', { ...OFF, mode: 'peak', peakDb: -2 }],
    ['a loudness target', { ...OFF, mode: 'loudness' }],
  ])('still offers it over %s', (_, value) => {
    show(measured(-5.5), value)
    expect(screen.getByRole('button', { name: 'Raise 4.5 dB' })).not.toHaveAttribute(
      'aria-disabled',
    )
  })

  // Pressed from the keyboard, the focus has to stay where it was and the result be heard.
  it('keeps the focus and announces it once applied', () => {
    const { update } = show(measured(-5.5))
    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()
    const action = screen.getByTestId('normalize-suggest')
    action.focus()
    update({ ...OFF, mode: 'peak' })
    expect(screen.getByTestId('normalize-suggest')).toBe(action)
    expect(action).toBeEnabled()
    expect(action).toHaveFocus()
    expect(status).toHaveTextContent('Applied')
  })

  it('holds both words of the action, so being applied does not resize it', () => {
    const { update } = show(measured(-5.5))
    const words = (): string[] =>
      [...screen.getByTestId('normalize-suggest').querySelectorAll('span span')].map(
        (el) => el.textContent ?? '',
      )
    expect(words()).toEqual(['Raise 4.5 dB', 'Applied'])
    update({ ...OFF, mode: 'peak' })
    expect(words()).toEqual(['Raise 4.5 dB', 'Applied'])
  })

  it.each([
    ['unmeasured', undefined],
    ['failed', null],
    ['silent', measured(Number.NEGATIVE_INFINITY)],
  ])('stays empty for a track that is %s, holding the same room', (_, loudness) => {
    show(loudness)
    expect(screen.getByTestId('normalize-finding')).toBeEmptyDOMElement()
    const empty = reserved()
    cleanup()
    show(measured(-5.5))
    expect(reserved()).toEqual(empty)
    cleanup()
    show(measured(0.3))
    expect(reserved()).toEqual(empty)
  })

  it('writes its figures with the decimal mark of the language', async () => {
    await i18n.changeLanguage('es')
    show(measured(-5.5))
    expect(screen.getByTestId('normalize-finding')).toHaveTextContent(
      'Los picos llegan a -5,5 dB. Puede subir 4,5 dB sin limitador.',
    )
    expect(screen.getByRole('button', { name: 'Subir 4,5 dB' })).toBeInTheDocument()
  })
})
