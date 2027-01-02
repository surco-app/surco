// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecorderInput, RecorderLevels, RecorderState } from '../../../shared/recorder'
import { useRecorder } from '../hooks/useRecorder'
import '../i18n'
import { installApi } from '../test/api'
import { createFakeRecorder, MIXER } from '../test/fakeRecorder'
import { RecorderInputMenu } from './RecorderInputMenu'

// The same mixer twice, which share their name, and a webcam of one channel.
const TWIN: RecorderInput = { ...MIXER, id: 'mixer: 2@usb', channels: 4 }
const MIC: RecorderInput = { ...MIXER, id: 'mic', name: 'Webcam', channels: 1 }

let fake: ReturnType<typeof createFakeRecorder>
const onChoose = vi.fn()
beforeEach(() => {
  onChoose.mockClear()
  fake = createFakeRecorder({ inputs: [MIXER, TWIN, MIC], pair: 5 })
  installApi({ recorder: fake.api })
})
afterEach(cleanup)

const show = (patch: Partial<RecorderState> = {}, last: RecorderLevels | null = null) =>
  render(
    <RecorderInputMenu
      state={{ ...fake.state(), ...patch }}
      levels={{ current: last }}
      onChoose={onChoose}
    />,
  )
const openMenu = (): HTMLElement[] => {
  fireEvent.click(screen.getByTestId('recorder-input'))
  return screen.getAllByRole('option')
}

describe('RecorderInputMenu', () => {
  it('says the input and its pair without opening it', () => {
    show()
    expect(screen.getByTestId('recorder-input')).toHaveAccessibleName(/Xone:96 · 11\/12$/)
  })

  it('lists every pair of every input, and marks only the chosen one', () => {
    show()
    const options = openMenu()
    expect(options).toHaveLength(6 + 2 + 1)
    const chosen = options.filter((o) => o.getAttribute('aria-selected') === 'true')
    expect(chosen).toEqual([options[5]])
  })

  it('chooses the pair of the input it belongs to, even with two of the same name', () => {
    show()
    fireEvent.click(openMenu()[7])
    expect(onChoose).toHaveBeenCalledExactlyOnceWith('mixer: 2@usb', 1)
  })

  it('moves the level of each pair of the input listened to, and draws none for the others', () => {
    show()
    const options = openMenu()
    const peaks = Array(12).fill(0)
    peaks[3] = 1
    act(() => fake.levels(peaks))
    const meter = (o: HTMLElement) => within(o).queryByTestId('recorder-meter-fill')
    expect(meter(options[0])?.style.transform).toBe('scaleX(0)')
    expect(meter(options[1])?.style.transform).toBe('scaleX(1)')
    expect(options.slice(6).map(meter)).toEqual([null, null, null])
  })

  // The last level of a mixer that was unplugged stayed there as if it still sounded.
  it('draws no level of an input that has gone', () => {
    show({ phase: 'off', problem: 'device' }, { peaks: Array(12).fill(1), peak: 1, seconds: 0 })
    const meters = openMenu().map((o) => within(o).queryByTestId('recorder-meter-fill'))
    expect(meters).toEqual(Array(9).fill(null))
  })

  // Each one crosses from the other process, twenty times a second.
  it('takes the levels of all its pairs with the one listener the page already has', () => {
    renderHook(() => useRecorder())
    show()
    const before = fake.listeners()
    openMenu()
    expect(screen.getAllByTestId('recorder-meter-fill')).toHaveLength(6)
    expect(fake.listeners()).toBe(before)
  })

  it.each(['recording', 'paused', 'done'] as const)('is off while %s', (phase) => {
    show({ phase })
    expect(screen.getByTestId('recorder-input')).toBeDisabled()
  })

  it('is off with nothing to choose from', () => {
    show({ inputs: [], input: null })
    expect(screen.getByTestId('recorder-input')).toBeDisabled()
  })

  // The one that was unplugged is not the only one there is.
  it('can still be changed when the input has gone', () => {
    show({ phase: 'off', problem: 'device' })
    expect(screen.getByTestId('recorder-input')).toBeEnabled()
  })
})
