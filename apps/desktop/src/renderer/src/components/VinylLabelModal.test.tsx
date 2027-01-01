// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../../../shared/types'
import i18n from '../i18n'
import { printLabel } from '../lib/vinylLabelPrint'
import { VinylLabelModal } from './VinylLabelModal'

vi.mock('../lib/vinylLabelPrint', async (original) => ({
  ...(await original<typeof import('../lib/vinylLabelPrint')>()),
  loadLabelFont: async () => {},
  printLabel: vi.fn(async () => {}),
}))

const BEAT = 60000 / 128
const PARTS = [
  { key: 'B', name: 'Base' },
  { key: 'R', name: 'Rollo' },
  { key: '↓', name: 'Baja' },
]

let saved: Partial<Settings>

function Harness({ initial }: { initial: Partial<Settings> }): React.JSX.Element {
  const [settings, setSettings] = useState(initial)
  return (
    <VinylLabelModal
      settings={settings as Settings}
      onSave={(patch) => {
        saved = { ...saved, ...patch }
        setSettings((s) => ({ ...s, ...patch }))
      }}
      onClose={() => {}}
    />
  )
}

const open = (initial: Partial<Settings> = { vinylParts: PARTS }) =>
  render(<Harness initial={initial} />)

// The count is read off the instant of each event, which jsdom cannot be told.
function press(key: string, beat: number, target: Element = document.body): void {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  Object.defineProperty(event, 'timeStamp', { value: 1000 + beat * BEAT })
  act(() => {
    target.dispatchEvent(event)
  })
}

const beatAlong = (from: number): void => {
  for (let i = 0; i < 16; i++) press(' ', from + i)
}

const label = (): string => screen.getByTestId('vinyl-preview').textContent ?? ''

beforeEach(async () => {
  saved = {}
  await i18n.changeLanguage('es')
})
afterEach(() => {
  cleanup()
  vi.mocked(printLabel).mockClear()
})

describe('VinylLabelModal', () => {
  it('counts a record from the keys pressed while it plays', () => {
    open()
    press('b', 0)
    beatAlong(8)
    press('ArrowDown', 192)
    press('r', 276)
    press('Enter', 340)
    expect(label()).toBe('12. BASE\n5⁺¹. BAJA\n4. ROLLO')
  })

  it('takes back the last change with Backspace', () => {
    open()
    press('b', 0)
    beatAlong(8)
    press('r', 100)
    press('Backspace', 101)
    press('Enter', 128)
    expect(label()).toBe('8. BASE')
  })

  it('keeps the parts and keys a DJ sets, for the next time', () => {
    const { unmount } = open()
    fireEvent.change(screen.getByTestId('vinyl-part-name-1'), { target: { value: 'Break' } })
    press('ArrowUp', 0, screen.getByTestId('vinyl-part-key-1'))
    fireEvent.click(screen.getByTestId('vinyl-block-32'))
    unmount()
    expect(saved).toMatchObject({
      vinylParts: [PARTS[0], { key: '↑', name: 'Break' }, PARTS[2]],
      vinylBlock: 32,
    })
    open(saved)
    expect(screen.getByTestId('vinyl-part-name-1')).toHaveValue('Break')
    press('ArrowUp', 0)
    beatAlong(8)
    press('Enter', 84)
    expect(label()).toBe('3 (-12). BREAK')
  })

  it('does not let two parts share a key', () => {
    open()
    press('b', 0, screen.getByTestId('vinyl-part-key-1'))
    expect(screen.getByTestId('vinyl-part-key-1')).toHaveValue('R')
    expect(saved.vinylParts).toBeUndefined()
  })

  // Eight minutes of listening would go with a stray Esc.
  it('ends and keeps the count when the window closes midway', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000 + 128 * BEAT)
    const { unmount } = open()
    press('b', 0)
    beatAlong(8)
    unmount()
    now.mockRestore()
    expect(saved.vinylLastCount).toMatchObject([{ part: 'Base', beats: 128 }])
    open({ vinylParts: PARTS, ...saved })
    expect(label()).toBe('8. BASE')
  })

  it('leaves the keys to the field being written', () => {
    open()
    press('b', 0, screen.getByTestId('vinyl-part-name-0'))
    expect(screen.getByTestId('vinyl-finish')).toBeDisabled()
  })

  it('corrects a finished row by a bar', () => {
    open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', ms: null, beats: 64 }] })
    fireEvent.click(screen.getByTestId('vinyl-more-0'))
    expect(label()).toBe('4⁺¹. BASE')
    expect(saved.vinylLastCount).toMatchObject([{ beats: 68 }])
  })
})

describe('printing the label', () => {
  const counted = {
    vinylParts: PARTS,
    vinylLastCount: [
      { part: 'Base', ms: null, beats: 192 },
      { part: 'Baja', ms: null, beats: 84 },
    ],
  }
  const button = (): HTMLElement => screen.getByTestId('vinyl-print')

  it('prints the lines that are on the preview', async () => {
    open(counted)
    await act(async () => fireEvent.click(button()))
    expect(printLabel).toHaveBeenCalledExactlyOnceWith(['12. BASE', '5⁺¹. BAJA'])
    expect(screen.queryByTestId('vinyl-print-problem')).toBeNull()
  })

  // Every press is a label off the roll.
  it('prints one label however many times it is pressed while it works', async () => {
    let end = (): void => {}
    vi.mocked(printLabel).mockReturnValueOnce(new Promise((done) => (end = done)))
    open(counted)
    fireEvent.click(button())
    fireEvent.click(button())
    expect(printLabel).toHaveBeenCalledTimes(1)
    expect(button()).toHaveAttribute('aria-busy', 'true')
    await act(async () => end())
    expect(button()).toHaveAttribute('aria-busy', 'false')
  })

  it('says why it did not print, and lets go of it on the next try', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(printLabel).mockRejectedValueOnce(Object.assign(new Error('x'), { reasonId: 2 }))
    open(counted)
    await act(async () => fireEvent.click(button()))
    expect(screen.getByTestId('vinyl-print-problem')).toHaveTextContent('La B1 no tiene etiquetas')
    await act(async () => fireEvent.click(button()))
    expect(screen.queryByTestId('vinyl-print-problem')).toBeNull()
  })

  // Without the tempo the lines are minutes, which are no use on the record.
  it('does not print until every part has its blocks', () => {
    open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', ms: 90000, beats: null }] })
    expect(button()).toBeDisabled()
  })
})
