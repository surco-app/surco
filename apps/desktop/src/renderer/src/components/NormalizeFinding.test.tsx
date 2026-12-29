// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NormalizeConfig } from '../../../shared/types'
import i18n from '../i18n'
import { NormalizeFinding } from './NormalizeFinding'

const OFF: NormalizeConfig = { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 }

function show(
  samplePeakDb: number | null,
  value: NormalizeConfig = OFF,
): { onApply: ReturnType<typeof vi.fn>; update: (next: NormalizeConfig) => void } {
  const onApply = vi.fn()
  const ui = (v: NormalizeConfig): React.JSX.Element => (
    <NormalizeFinding samplePeakDb={samplePeakDb} value={v} onApply={onApply} />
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
  it('says how much room there is and offers it', () => {
    const { onApply } = show(-5.5)
    expect(screen.getByTestId('normalize-finding')).toHaveTextContent(
      'There is room to go up 4.5 dB without the limiter.',
    )
    const action = screen.getByRole('button', { name: 'Raise 4.5 dB' })
    fireEvent.click(action)
    expect(onApply).toHaveBeenCalledTimes(1)
  })

  // A user asked what the suggestion is. It is this sum, told with the track's own figures.
  it('explains where the room comes from', () => {
    show(-5.5)
    act(() => screen.getByTestId('normalize-suggest').focus())
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Its loudest sample is at -5.5 dBFS. 4.5 dB more takes it to -1.0. The whole track goes up by the same amount, so nothing is limited.',
    )
  })

  // With nothing to press, the sentence itself is the stop that tells why.
  it('explains why there is no room', () => {
    show(-1.5)
    act(() => (screen.getByTestId('normalize-finding').firstElementChild as HTMLElement).focus())
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Its loudest sample is at -1.5 dBFS. A raise without the limiter stops at -1.0, and Surco only offers it from 1.0 dB up.',
    )
  })

  // Under a decibel the change is barely heard, and a hot track would only be turned down.
  it.each([-1.5, -1, 0.3])('offers nothing for a track peaking at %s dB', (peak) => {
    show(peak)
    expect(screen.getByTestId('normalize-finding')).toHaveTextContent(
      'There is no room to raise it without the limiter.',
    )
    expect(screen.queryByTestId('normalize-suggest')).not.toBeInTheDocument()
  })

  // Decided on the raw figure, a hair of floating point under 1 would take the offer from a
  // track with the same room as the next one.
  it.each([-2, -2 + 1e-9, -2 - 1e-9])('offers exactly one decibel at %s', (peak) => {
    show(peak)
    expect(screen.getByTestId('normalize-finding')).toHaveTextContent('go up 1.0 dB')
    expect(screen.getByRole('button', { name: 'Raise 1.0 dB' })).toBeInTheDocument()
  })

  it.each([-1, -1 + 1e-9, -1 - 1e-9])('reads as applied with the peak set to %s', (peakDb) => {
    const { onApply } = show(-5.5, { ...OFF, mode: 'peak', peakDb })
    const action = screen.getByRole('button', { name: 'Applied' })
    expect(action).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(action)
    expect(onApply).not.toHaveBeenCalled()
  })

  it.each<[string, NormalizeConfig]>([
    ['another peak', { ...OFF, mode: 'peak', peakDb: -2 }],
    ['a loudness target', { ...OFF, mode: 'loudness' }],
  ])('still offers it over %s', (_, value) => {
    show(-5.5, value)
    expect(screen.getByRole('button', { name: 'Raise 4.5 dB' })).not.toHaveAttribute(
      'aria-disabled',
    )
  })

  // Pressed from the keyboard, the focus has to stay where it was and the result be heard.
  it('keeps the focus and announces it once applied', () => {
    const { update } = show(-5.5)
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

  // The target is set and the loudest channel reaches it, so no gain is missing.
  it('is applied with the channels taken separately too', () => {
    const { onApply } = show(-5.5, { ...OFF, mode: 'peak', peakPerChannel: true })
    const action = screen.getByRole('button', { name: 'Applied' })
    expect(action).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(action)
    expect(onApply).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent('Applied')
  })

  it('still offers it over another peak with the channels taken separately', () => {
    show(-5.5, { ...OFF, mode: 'peak', peakDb: -2, peakPerChannel: true })
    expect(screen.getByRole('button', { name: 'Raise 4.5 dB' })).not.toHaveAttribute(
      'aria-disabled',
    )
  })

  it('holds both words of the action, so being applied does not resize it', () => {
    const { update } = show(-5.5)
    const words = (): string[] =>
      [...screen.getByTestId('normalize-suggest').querySelectorAll('span span')].map(
        (el) => el.textContent ?? '',
      )
    expect(words()).toEqual(['Raise 4.5 dB', 'Applied'])
    update({ ...OFF, mode: 'peak' })
    expect(words()).toEqual(['Raise 4.5 dB', 'Applied'])
  })

  it.each([
    ['unmeasured', null],
    ['silent', Number.NEGATIVE_INFINITY],
  ])('stays empty for a track that is %s, holding the same room', (_, peak) => {
    show(peak)
    expect(screen.getByTestId('normalize-finding')).toBeEmptyDOMElement()
    const empty = reserved()
    cleanup()
    show(-5.5)
    expect(reserved()).toEqual(empty)
    cleanup()
    show(0.3)
    expect(reserved()).toEqual(empty)
  })

  it('writes its figures with the decimal mark of the language', async () => {
    await i18n.changeLanguage('es')
    show(-5.5)
    expect(screen.getByTestId('normalize-finding')).toHaveTextContent(
      'Hay margen para subir 4,5 dB sin limitador.',
    )
    expect(screen.getByRole('button', { name: 'Subir 4,5 dB' })).toBeInTheDocument()
  })
})
