// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { NormalizeFinding } from './NormalizeFinding'

function show(samplePeakDb: number | null): { onApply: ReturnType<typeof vi.fn> } {
  const onApply = vi.fn()
  render(<NormalizeFinding samplePeakDb={samplePeakDb} onApply={onApply} />)
  return { onApply }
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
