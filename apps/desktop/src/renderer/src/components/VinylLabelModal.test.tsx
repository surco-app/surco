// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../../../shared/types'
import i18n from '../i18n'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { canPrint, printLabel } from '../lib/vinylLabelPrint'
import { VinylLabelModal } from './VinylLabelModal'

vi.mock('../lib/vinylLabelPrint', async (original) => ({
  ...(await original<typeof import('../lib/vinylLabelPrint')>()),
  loadLabelFont: async () => {},
  printLabel: vi.fn(async () => {}),
  canPrint: vi.fn(() => true),
}))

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

function press(keys: string, target: Element = document.body): void {
  for (const key of keys.split(' ')) fireEvent.keyDown(target, { key })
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
  it('counts as on paper, a stroke for each press on the line of its part', () => {
    open()
    press('b b b ArrowDown r r')
    expect(label()).toBe('3. BASE\n1. BAJA\n2. ROLLO')
    expect(screen.getAllByTestId('vinyl-stroke')).toHaveLength(6)
  })

  it('writes a part again on the next line, and the bar left over', () => {
    open()
    press('r r Enter')
    expect(screen.getByTestId('vinyl-new-line')).toBeInTheDocument()
    press('r +')
    expect(label()).toBe('2. ROLLO\n1⁺¹. ROLLO')
    expect(screen.queryByTestId('vinyl-new-line')).toBeNull()
  })

  it('takes back the last stroke with Backspace', () => {
    open()
    press('b b r Backspace')
    expect(label()).toBe('2. BASE')
  })

  // A key held down a moment too long is one stroke of the pen.
  it('does not count a key that repeats while held', () => {
    open()
    press('b')
    fireEvent.keyDown(document.body, { key: 'b', repeat: true })
    expect(label()).toBe('1. BASE')
  })

  it('keeps the parts and keys a DJ sets, for the next time', () => {
    const { unmount } = open()
    fireEvent.change(screen.getByTestId('vinyl-part-name-1'), { target: { value: 'Break' } })
    press('ArrowUp', screen.getByTestId('vinyl-part-key-1'))
    fireEvent.click(screen.getByTestId('vinyl-block-32'))
    unmount()
    expect(saved).toMatchObject({
      vinylParts: [PARTS[0], { key: '↑', name: 'Break' }, PARTS[2]],
      vinylBlock: 32,
    })
    open(saved)
    expect(screen.getByTestId('vinyl-part-name-1')).toHaveValue('Break')
    press('ArrowUp ArrowUp')
    expect(label()).toBe('2. BREAK')
    expect(saved.vinylLastCount).toEqual([{ part: 'Break', beats: 64 }])
  })

  it('does not let two parts share a key', () => {
    open()
    press('b', screen.getByTestId('vinyl-part-key-1'))
    expect(screen.getByTestId('vinyl-part-key-1')).toHaveValue('R')
    expect(saved.vinylParts).toBeUndefined()
  })

  // Eight minutes of listening would go with a stray Esc.
  it('keeps the count when the window closes midway, and goes on from there', () => {
    const { unmount } = open()
    press('b b')
    unmount()
    open({ vinylParts: PARTS, ...saved })
    press('b')
    expect(label()).toBe('3. BASE')
  })

  it('brings back a count that was started over by mistake', () => {
    open()
    press('b r')
    fireEvent.click(screen.getByTestId('vinyl-restart'))
    expect(label()).toBe('')
    press('Backspace')
    expect(label()).toBe('1. BASE\n1. ROLLO')
  })

  it('leaves the keys to the field being written', () => {
    open()
    press('b', screen.getByTestId('vinyl-part-name-0'))
    expect(label()).toBe('')
  })

  it('corrects a line by a bar', () => {
    open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', beats: 64 }] })
    fireEvent.click(screen.getByTestId('vinyl-more-0'))
    expect(label()).toBe('4⁺¹. BASE')
    expect(saved.vinylLastCount).toEqual([{ part: 'Base', beats: 68 }])
  })
})

describe('the parts of a DJ', () => {
  // Gone from the field, the next key would be a stroke on the count.
  it('keeps the key field focused after a key is set', () => {
    open()
    const field = screen.getByTestId('vinyl-part-key-0')
    field.focus()
    press('g', field)
    expect(screen.getByTestId('vinyl-part-key-0')).toHaveValue('G')
    expect(screen.getByTestId('vinyl-part-key-0')).toHaveFocus()
  })

  // Strokes are kept by the name of their part, so two alike would count as one.
  it('never gives a new part the name of another', () => {
    open()
    fireEvent.click(screen.getByTestId('vinyl-part-add'))
    fireEvent.click(screen.getByTestId('vinyl-part-remove-0'))
    fireEvent.click(screen.getByTestId('vinyl-part-add'))
    const names = saved.vinylParts?.map((p) => p.name) ?? []
    expect(names).toHaveLength(4)
    expect(new Set(names).size).toBe(4)
  })
})

describe('copying the label', () => {
  // The page has no permission for the clipboard of the browser.
  it('copies through the app', async () => {
    const copyText = vi.fn(async () => {})
    vi.stubGlobal('api', { copyText })
    open()
    press('b b r')
    await act(async () => fireEvent.click(screen.getByTestId('vinyl-copy')))
    expect(copyText).toHaveBeenCalledWith('2. BASE\n1. ROLLO')
    vi.unstubAllGlobals()
  })
})

describe('a label on its way to the printer', () => {
  const printing = async () => {
    let end = { ok: () => {}, fail: (_: Error) => {} }
    vi.mocked(printLabel).mockReturnValueOnce(
      new Promise((ok, fail) => {
        end = { ok, fail }
      }),
    )
    press('b')
    await act(async () => fireEvent.click(screen.getByTestId('vinyl-print')))
    return end
  }
  const busy = () => screen.getByTestId('vinyl-print').getAttribute('aria-busy')

  // The printer takes one connection at a time.
  it('is not sent twice by starting another record', async () => {
    open()
    const end = await printing()
    fireEvent.click(screen.getByTestId('vinyl-restart'))
    press('b')
    fireEvent.click(screen.getByTestId('vinyl-print'))
    expect(printLabel).toHaveBeenCalledTimes(1)
    await act(async () => end.ok())
  })

  it('is still on its way when the window opens again', async () => {
    const first = open()
    const end = await printing()
    first.unmount()
    open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', beats: 16 }] })
    expect(busy()).toBe('true')
    fireEvent.click(screen.getByTestId('vinyl-print'))
    expect(printLabel).toHaveBeenCalledTimes(1)
    await act(async () => end.fail(Object.assign(new Error('x'), { reasonId: 1 })))
    expect(busy()).toBe('false')
    expect(screen.getByTestId('vinyl-print-problem')).toBeInTheDocument()
  })

  it('says it failed on the bar once the window is closed', async () => {
    const line = createActionLineStore()
    const arrive = vi.spyOn(line, 'arrive')
    const view = render(
      <ActionLineContext.Provider value={line}>
        <Harness initial={{ vinylParts: PARTS }} />
      </ActionLineContext.Provider>,
    )
    const end = await printing()
    view.unmount()
    await act(async () => end.fail(Object.assign(new Error('x'), { reasonId: 2 })))
    expect(arrive).toHaveBeenCalledTimes(1)
  })
})

describe('printing the label', () => {
  it('does not offer to print where the system has no Bluetooth for it', () => {
    vi.mocked(canPrint).mockReturnValueOnce(false)
    open()
    expect(screen.queryByTestId('vinyl-print')).toBeNull()
    expect(screen.getByTestId('vinyl-copy')).toBeInTheDocument()
  })

  const counted = {
    vinylParts: PARTS,
    vinylLastCount: [
      { part: 'Base', beats: 192 },
      { part: 'Baja', beats: 84 },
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

  it('has nothing to print until something is counted', () => {
    open()
    expect(button()).toBeDisabled()
  })
})
