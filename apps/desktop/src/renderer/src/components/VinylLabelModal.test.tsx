// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LABEL_FONT } from '../../../shared/labelFont'
import { DEFAULT_PRINTER, type LabelPrinter } from '../../../shared/labelPrinters'
import type { Settings } from '../../../shared/types'
import i18n from '../i18n'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { findPrinter, hasBluetooth, printLabel } from '../lib/vinylLabelPrint'
import { installApi } from '../test/api'
import { VinylLabelModal } from './VinylLabelModal'

vi.mock('../lib/vinylLabelPrint', async (original) => ({
  ...(await original<typeof import('../lib/vinylLabelPrint')>()),
  loadLabelFont: async () => {},
  printLabel: vi.fn(async () => true),
  findPrinter: vi.fn(),
  computerFonts: async () => ['Futura', 'Helvetica'],
  hasBluetooth: vi.fn(() => true),
}))

const PARTS = [
  { key: 'B', name: 'Base' },
  { key: 'R', name: 'Rollo' },
  { key: '↓', name: 'Baja' },
]

let saved: Partial<Settings>

function Harness({
  initial,
  tracks,
  library,
}: {
  initial: Partial<Settings>
  tracks?: { path: string; name: string }[]
  library?: () => Promise<{ path: string; name: string }[]>[]
}): React.JSX.Element {
  const [settings, setSettings] = useState(initial)
  return (
    <VinylLabelModal
      settings={settings as Settings}
      tracks={tracks}
      library={library}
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

const openFormat = (initial: Partial<Settings> = { vinylParts: PARTS }) => {
  const view = open(initial)
  fireEvent.click(screen.getByTestId('vinyl-tab-format'))
  return view
}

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
    const { unmount } = openFormat()
    fireEvent.change(screen.getByTestId('vinyl-part-name-1'), { target: { value: 'Break' } })
    press('ArrowUp', screen.getByTestId('vinyl-part-key-1'))
    fireEvent.click(screen.getByTestId('vinyl-block-32'))
    unmount()
    expect(saved).toMatchObject({
      vinylParts: [PARTS[0], { key: '↑', name: 'Break' }, PARTS[2]],
      vinylBlock: 32,
    })
    openFormat(saved)
    expect(screen.getByTestId('vinyl-part-name-1')).toHaveValue('Break')
    fireEvent.click(screen.getByTestId('vinyl-tab-count'))
    press('ArrowUp ArrowUp')
    expect(label()).toBe('2. BREAK')
    expect(saved.vinylLastCount).toEqual([{ part: 'Break', beats: 64 }])
  })

  it('does not let two parts share a key', () => {
    openFormat()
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

  // In the footer, beside Print, nobody found it.
  // What changes the view is over it: at the foot of the window it made no sense.
  it('opens its settings from over the sheet, and comes back from over them', () => {
    open()
    const over = (button: string, below: string) =>
      screen.getByTestId(button).compareDocumentPosition(screen.getByTestId(below)) &
      Node.DOCUMENT_POSITION_FOLLOWING
    expect(over('vinyl-tab-format', 'vinyl-sheet')).toBeTruthy()
    fireEvent.click(screen.getByTestId('vinyl-tab-format'))
    expect(over('vinyl-tab-count', 'vinyl-part-name-0')).toBeTruthy()
    fireEvent.click(screen.getByTestId('vinyl-tab-count'))
    press('b')
    expect(label()).toBe('1. BASE')
  })

  // At the end of the sheet they went out of sight with a long count.
  it('keeps another record and the comparison in view, for when there is a count', () => {
    open()
    const actions = ['vinyl-restart', 'vinyl-compare'].map((id) => screen.getByTestId(id))
    for (const action of actions) {
      expect(screen.getByTestId('vinyl-sheet')).not.toContainElement(action)
      expect(action).toBeDisabled()
    }
    press('b')
    for (const action of actions) expect(action).toBeEnabled()
  })

  it('leaves the keys to the field being written', () => {
    openFormat()
    press('b', screen.getByTestId('vinyl-part-name-0'))
    fireEvent.click(screen.getByTestId('vinyl-tab-count'))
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
    openFormat()
    const field = screen.getByTestId('vinyl-part-key-0')
    field.focus()
    press('g', field)
    expect(screen.getByTestId('vinyl-part-key-0')).toHaveValue('G')
    expect(screen.getByTestId('vinyl-part-key-0')).toHaveFocus()
  })

  // Strokes are kept by the name of their part, so two alike would count as one.
  it('never gives a new part the name of another', () => {
    openFormat()
    fireEvent.click(screen.getByTestId('vinyl-part-add'))
    fireEvent.click(screen.getByTestId('vinyl-part-remove-0'))
    fireEvent.click(screen.getByTestId('vinyl-part-add'))
    const names = saved.vinylParts?.map((p) => p.name) ?? []
    expect(names).toHaveLength(4)
    expect(new Set(names).size).toBe(4)
  })
})

describe('the number of a line', () => {
  const rows = [
    { part: 'Base', beats: 14 * 16 },
    { part: 'Base', beats: 84 },
  ]
  const number = (i: number) => screen.getByTestId(`vinyl-count-${i}`)
  const type = (i: number, value: string) => {
    fireEvent.focus(number(i))
    fireEvent.change(number(i), { target: { value } })
  }

  // A label printed across is short. What is under it kept its place by leaving the gap over the
  // arrows, which were then read apart from the label they turn.
  it('keeps the arrows right under the label, and the spare room after them', () => {
    open({ vinylParts: PARTS, vinylLastCount: rows })
    const paper = screen.getByTestId('vinyl-paper')
    expect(paper.nextElementSibling).toBe(screen.getByTestId('vinyl-label-pager'))
    expect(paper.parentElement).toHaveStyle({ height: '355px' })
  })

  // The list on screen is a playlist or a search. The record on the deck is anywhere in the library.
  it('looks for the track to compare in the library too, after the ones in the list', async () => {
    const listed = { path: '/m/tim.aiff', name: 'Tim - Listed' }
    // One program answers at once and Music takes its time: what is there is offered meanwhile.
    let late: (tracks: { path: string; name: string }[]) => void = () => {}
    const library = () => [
      // As another program writes the one in the list.
      Promise.resolve([
        { ...listed, path: '/M/TIM.aiff' },
        { path: '/m/deep.aiff', name: 'Tim - Deep' },
      ]),
      new Promise<{ path: string; name: string }[]>((done) => {
        late = done
      }),
    ]
    render(
      <Harness
        initial={{ vinylParts: PARTS, vinylLastCount: rows }}
        tracks={[listed]}
        library={library}
      />,
    )
    await act(async () => fireEvent.click(screen.getByTestId('vinyl-compare')))
    fireEvent.change(screen.getByTestId('vinyl-compare-search'), { target: { value: 'tim' } })
    const offered = () => screen.getAllByTestId('vinyl-compare-track').map((b) => b.textContent)
    expect(offered()).toEqual(['Tim - Listed', 'Tim - Deep'])
    expect(screen.getByTestId('vinyl-compare-reading')).toBeInTheDocument()
    // One it shares with the program is still one track.
    await act(async () =>
      late([
        { path: '/m/Deep.aiff', name: 'Tim - Deep' },
        { path: '/m/music.m4a', name: 'Tim - In Music' },
      ]),
    )
    expect(offered()).toEqual(['Tim - Listed', 'Tim - Deep', 'Tim - In Music'])
    expect(screen.queryByTestId('vinyl-compare-reading')).toBeNull()
  })

  // They are of the printing and not of the type, and are wanted in the settings too.
  it('asks for the copies beside the button that prints them, in both views', () => {
    open({ vinylParts: PARTS, vinylLastCount: rows })
    const foot = screen.getByTestId('vinyl-print').parentElement
    expect(foot).toContainElement(screen.getByTestId('vinyl-copies'))
    expect(screen.getByTestId('vinyl-look')).not.toContainElement(
      screen.getByTestId('vinyl-copies'),
    )
    fireEvent.click(screen.getByTestId('vinyl-tab-format'))
    expect(foot).toContainElement(screen.getByTestId('vinyl-copies'))
  })

  // An empty sheet is most of the window: it says what to do in its middle, for any key or
  // button and not only the first, and gives the room back at the first stroke.
  it('says how to count in the middle of an empty sheet, until the first stroke', () => {
    open({ vinylParts: PARTS })
    const empty = screen.getByTestId('vinyl-empty')
    expect(empty).toContainElement(screen.getByTestId('empty-disc'))
    expect(empty).toHaveTextContent(i18n.t('vinylLabel.first', { beats: 16 }))
    expect(empty.textContent).not.toMatch(/\bB\b/)
    fireEvent.keyDown(window, { key: 'b' })
    expect(screen.queryByTestId('vinyl-empty')).toBeNull()
  })

  // The other five say what they do on the pointer, and a bare cross beside them did not.
  it('says what the cross of a line does, as its neighbours do', () => {
    open({ vinylParts: PARTS, vinylLastCount: rows })
    fireEvent.keyDown(window, { key: 'Tab' })
    act(() => screen.getByTestId('vinyl-remove-0').focus())
    expect(screen.getByRole('tooltip')).toHaveTextContent(i18n.t('vinylLabel.removeRow', { n: 1 }))
  })

  // Lines are joined once the record is counted: the total on one, and the other goes.
  it('is typed over, and the strokes and the label follow', () => {
    open({ vinylParts: PARTS, vinylLastCount: rows })
    type(0, '19+1')
    fireEvent.blur(number(0))
    fireEvent.click(screen.getByTestId('vinyl-remove-1'))
    expect(saved.vinylLastCount).toEqual([{ part: 'Base', beats: 308 }])
    expect(label()).toBe('19⁺¹. BASE')
  })

  it('offers the bars in a way that can be typed', () => {
    open({ vinylParts: PARTS, vinylLastCount: rows })
    expect(number(1)).toHaveValue('5⁺¹')
    fireEvent.focus(number(1))
    expect(number(1)).toHaveValue('5+1')
  })

  // The record may still be playing, and the next key is a stroke again.
  it('gives the keys back to the count with Return, without opening a line', () => {
    open({ vinylParts: PARTS, vinylLastCount: rows })
    number(0).focus()
    type(0, '20')
    press('Enter', number(0))
    expect(number(0)).not.toHaveFocus()
    expect(screen.queryByTestId('vinyl-new-line')).toBeNull()
    expect(number(0)).toHaveValue('20')
  })

  // App closes the window on an Escape nobody has used.
  it('stays as it was with Escape, and keeps the press from closing the window', () => {
    open({ vinylParts: PARTS, vinylLastCount: rows })
    number(0).focus()
    type(0, '20')
    expect(fireEvent.keyDown(number(0), { key: 'Escape' })).toBe(false)
    expect(number(0)).toHaveValue('14')
    expect(saved.vinylLastCount).toBeUndefined()
  })

  it('stays as it was with what is not a count', () => {
    open({ vinylParts: PARTS, vinylLastCount: rows })
    type(0, '14+16')
    fireEvent.blur(number(0))
    expect(number(0)).toHaveValue('14')
  })
})

describe('a line that was missed', () => {
  const sheet = () =>
    screen
      .getAllByTestId('vinyl-row')
      .map((_, i) => (screen.getByTestId(`vinyl-count-${i}`) as HTMLInputElement).value)
  const type = (value: string) => {
    const field = document.activeElement as HTMLInputElement
    fireEvent.change(field, { target: { value } })
    fireEvent.keyDown(field, { key: 'Enter' })
  }

  // The DJ knows where the change was, so only that number is typed.
  it('splits in two, and typing the first leaves the rest to the second', () => {
    open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', beats: 96 }] })
    fireEvent.click(screen.getByTestId('vinyl-split-0'))
    expect(sheet()).toEqual(['3', '3'])
    expect(screen.getByTestId('vinyl-count-0')).toHaveFocus()
    type('4')
    expect(sheet()).toEqual(['4', '2'])
    // Once the cut is made, each number is its own again.
    act(() => screen.getByTestId('vinyl-count-0').focus())
    type('5')
    expect(sheet()).toEqual(['5', '2'])
  })

  it('goes in under another, with its number ready to type', () => {
    open({
      vinylParts: PARTS,
      vinylLastCount: [
        { part: 'Base', beats: 64 },
        { part: 'Baja', beats: 32 },
      ],
    })
    fireEvent.click(screen.getByTestId('vinyl-insert-0'))
    expect(screen.getByTestId('vinyl-count-1')).toHaveFocus()
    type('6')
    expect(sheet()).toEqual(['4', '6', '2'])
  })

  it('has nothing to split in a single bar', () => {
    open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', beats: 4 }] })
    expect(screen.getByTestId('vinyl-split-0')).toBeDisabled()
  })
})

describe('joining two lines', () => {
  it('adds a line to the one above with one press', () => {
    open({
      vinylParts: PARTS,
      vinylLastCount: [
        { part: 'Base', beats: 64 },
        { part: 'Rollo', beats: 128 },
        { part: 'Rollo', beats: 20 },
      ],
    })
    expect(screen.getByTestId('vinyl-join-0')).toBeDisabled()
    fireEvent.click(screen.getByTestId('vinyl-join-2'))
    expect(label()).toBe('4. BASE\n9⁺¹. ROLLO')
  })
})

describe('the strokes of a line', () => {
  const groups = () => screen.getAllByTestId('vinyl-stroke-group').map((g) => g.childElementCount)

  // Mixed with the whole blocks, 4 of them and 3 bars would read as 7.
  it('keeps the spare bars apart from the whole blocks', () => {
    open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', beats: 4 * 16 + 12 }] })
    expect(groups()).toEqual([4, 3])
  })

  // Music goes in fours, so a group is a phrase: in fives no change of part falls on its edge.
  it('groups the strokes in fours', () => {
    open({ vinylLastCount: [{ part: 'Base', beats: 12 * 16 }] })
    expect(groups()).toEqual([4, 4, 4])
  })

  it('draws the same count again in blocks of 32', () => {
    open({ vinylLastCount: [{ part: 'Base', beats: 12 * 16 }], vinylBlock: 32 })
    expect(groups()).toEqual([4, 2])
  })

  it('groups the bars left over in fours too', () => {
    open({ vinylLastCount: [{ part: 'Base', beats: 32 + 20 }], vinylBlock: 32 })
    expect(groups()).toEqual([1, 4, 1])
  })

  // Closed up on its own, the longest line would be drawn shorter than the one before it.
  it('draws every line at the same width of stroke', () => {
    const rows = (blocks: number[]) => blocks.map((n) => ({ part: 'Base', beats: n * 16 }))
    const dense = () => screen.getAllByTestId('vinyl-strokes').map((e) => e.dataset.dense)
    open({ vinylParts: PARTS, vinylLastCount: rows([36, 1]) })
    expect(dense()).toEqual(['false', 'false'])
    cleanup()
    open({ vinylParts: PARTS, vinylLastCount: rows([36, 37]) })
    expect(dense()).toEqual(['true', 'true'])
  })
})

describe('the mouse and the keys together', () => {
  // A button left focused takes the next Return: a stroke again, or one more label off the roll.
  it.each(['vinyl-key-B', 'vinyl-more-0', 'vinyl-print'])(
    'gives the keys back to the sheet after clicking %s',
    async (id) => {
      open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', beats: 16 }] })
      const button = screen.getByTestId(id)
      button.focus()
      await act(async () => fireEvent.click(button, { detail: 1 }))
      expect(button).not.toHaveFocus()
    },
  )

  // The menu puts the focus on its own option as it opens.
  it('leaves the menu of a part open', () => {
    open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', beats: 16 }] })
    fireEvent.click(screen.getByTestId('vinyl-row-part-0'), { detail: 1 })
    // In the app the click is still on its way up once the option has the focus.
    fireEvent.click(document.body, { detail: 1 })
    expect(screen.getByRole('listbox')).toContainElement(document.activeElement as HTMLElement)
  })

  it('gives the keys back once a part is picked with the mouse, and not with the keyboard', () => {
    open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', beats: 16 }] })
    const trigger = screen.getByTestId('vinyl-row-part-0')
    const pick = (detail: number): void => {
      fireEvent.click(trigger, { detail })
      fireEvent.click(screen.getAllByRole('option')[1], { detail })
      fireEvent.click(document.body, { detail })
    }
    pick(0)
    expect(trigger).toHaveFocus()
    pick(1)
    expect(trigger).not.toHaveFocus()
  })

  it('leaves the focus where it is for who moves with the keyboard', async () => {
    open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', beats: 16 }] })
    const more = screen.getByTestId('vinyl-more-0')
    more.focus()
    fireEvent.click(more, { detail: 0 })
    expect(more).toHaveFocus()
  })
})

describe('where the sheet is', () => {
  const count = Array.from({ length: 30 }, (_, i) => ({ part: i % 2 ? 'Base' : 'Baja', beats: 16 }))
  const sheet = () => {
    const el = screen.getByTestId('vinyl-sheet')
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 1200 })
    el.scrollTop = 0
    return el
  }

  it('stays put when a line further up is removed', () => {
    open({ vinylParts: PARTS, vinylLastCount: count })
    const el = sheet()
    fireEvent.click(screen.getByTestId('vinyl-remove-2'))
    expect(el.scrollTop).toBe(0)
  })

  it('stays put too after a key that had nothing to do', () => {
    open({ vinylParts: PARTS, vinylLastCount: count })
    const el = sheet()
    press('Backspace')
    fireEvent.click(screen.getByTestId('vinyl-more-2'))
    expect(el.scrollTop).toBe(0)
  })

  it('goes to the line being written with each stroke', () => {
    open({ vinylParts: PARTS, vinylLastCount: count })
    const el = sheet()
    press('b')
    expect(el.scrollTop).toBe(1200)
  })
})

describe('setting the parts', () => {
  // One long name makes the type of the whole label smaller.
  it('starts with short names in every language', () => {
    const locales = import.meta.glob<{ vinylLabel: { defaults: Record<string, string> } }>(
      '../i18n/locales/*.json',
      { eager: true, import: 'default' },
    )
    const names = Object.values(locales).flatMap((l) => Object.values(l.vinylLabel.defaults))
    expect(names).toHaveLength(24)
    expect(names.filter((name) => name.length > 6)).toEqual([])
  })

  it('goes to the name of a part just added, to write over it', () => {
    openFormat()
    fireEvent.click(screen.getByTestId('vinyl-part-add'), { detail: 1 })
    expect(screen.getByTestId('vinyl-part-name-3')).toHaveFocus()
  })

  it('says whose a key is when it is taken', () => {
    openFormat()
    press('r', screen.getByTestId('vinyl-part-key-0'))
    expect(screen.getByTestId('vinyl-problem')).toHaveTextContent('La R ya es de Rollo')
    press('g', screen.getByTestId('vinyl-part-key-0'))
    expect(screen.queryByTestId('vinyl-problem')).toBeNull()
  })
})

describe('the format of the label', () => {
  const counted = {
    vinylParts: PARTS,
    vinylLastCount: [
      { part: 'Base', beats: 192 },
      { part: 'Baja', beats: 84 },
    ],
  }

  it('writes the label as each DJ does, and is still so the next time', () => {
    const { unmount } = openFormat(counted)
    fireEvent.click(screen.getByTestId('vinyl-format-run'))
    expect(label()).toBe('12B-5⁺¹↓')
    unmount()
    open({ ...counted, ...saved })
    expect(label()).toBe('12B-5⁺¹↓')
  })

  it('leaves each piece to a DJ who writes it some other way', () => {
    openFormat(counted)
    fireEvent.click(screen.getByTestId('vinyl-format-own'))
    fireEvent.click(screen.getByTestId('vinyl-own-order-part-name'))
    fireEvent.change(screen.getByTestId('vinyl-own-between'), { target: { value: ':' } })
    fireEvent.change(screen.getByTestId('vinyl-own-separator'), { target: { value: ' + ' } })
    expect(label()).toBe('BASE:12 + BAJA:5⁺¹')
    fireEvent.click(screen.getByTestId('vinyl-own-lines'))
    expect(label()).toBe('BASE:12\nBAJA:5⁺¹')
  })

  it('shows each choice written with the count, and keeps a text that starts like one', () => {
    openFormat(counted)
    fireEvent.click(screen.getByTestId('vinyl-format-own'))
    fireEvent.click(screen.getByTestId('vinyl-own-between-2'))
    expect(screen.getByTestId('vinyl-own-order-part-name')).toHaveTextContent('BASE. 12')
    const separator = screen.getByTestId('vinyl-own-separator')
    fireEvent.change(separator, { target: { value: '-' } })
    expect(separator).toHaveValue('-')
    expect(screen.getByTestId('vinyl-own-separator-0')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.change(separator, { target: { value: '->' } })
    fireEvent.blur(separator)
    expect(separator).toHaveValue('->')
    expect(label()).toBe('12. B->5⁺¹. ↓')
  })

  // A stroke put there without seeing the sheet would be on the printed label.
  it('counts nothing while the format is being set', () => {
    openFormat(counted)
    press('b r Enter')
    expect(label()).toBe('12. BASE\n5⁺¹. BAJA')
  })

  it('takes a part already counted along with its new name, also when undone', () => {
    openFormat()
    fireEvent.click(screen.getByTestId('vinyl-tab-count'))
    press('b r')
    fireEvent.click(screen.getByTestId('vinyl-tab-format'))
    const name = screen.getByTestId('vinyl-part-name-0')
    fireEvent.focus(name)
    fireEvent.change(name, { target: { value: 'Intro' } })
    fireEvent.blur(name)
    fireEvent.click(screen.getByTestId('vinyl-format-run'))
    expect(label()).toBe('1B-1R')
    fireEvent.click(screen.getByTestId('vinyl-tab-count'))
    press('Backspace')
    expect(saved.vinylLastCount).toEqual([{ part: 'Intro', beats: 16 }])
  })

  // Escape takes the window away with the field still being written.
  it('takes the lines along with the name when the window closes on it', () => {
    const { unmount } = openFormat(counted)
    fireEvent.change(screen.getByTestId('vinyl-part-name-0'), { target: { value: 'Intro' } })
    unmount()
    expect(saved.vinylParts?.[0].name).toBe('Intro')
    expect(saved.vinylLastCount?.[0].part).toBe('Intro')
  })

  it('does not leave two parts with one name', () => {
    openFormat()
    const name = screen.getByTestId('vinyl-part-name-1')
    fireEvent.focus(name)
    fireEvent.change(name, { target: { value: 'Base' } })
    fireEvent.blur(name)
    expect(name).toHaveValue('Rollo')
    expect(saved.vinylParts).toBeUndefined()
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
        end = { ok: () => ok(true), fail }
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
    expect(screen.getByTestId('vinyl-problem')).toBeInTheDocument()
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
  // Linux has no Bluetooth for a page, and its DJs have printers all the same.
  it('prints through the system where there is no Bluetooth', async () => {
    vi.mocked(hasBluetooth).mockReturnValue(false)
    open(counted)
    await act(async () => fireEvent.click(button()))
    expect(vi.mocked(printLabel).mock.calls[0][1].id).toBe('system')
    vi.mocked(hasBluetooth).mockReturnValue(true)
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
    expect(printLabel).toHaveBeenCalledExactlyOnceWith(
      { entries: ['12. BASE', '5⁺¹. BAJA'], run: false },
      { ...DEFAULT_PRINTER, guess: true },
      1,
      DEFAULT_LABEL_FONT,
    )
    expect(screen.queryByTestId('vinyl-problem')).toBeNull()
  })

  // Every press is a label off the roll.
  it('prints one label however many times it is pressed while it works', async () => {
    let end = (): void => {}
    vi.mocked(printLabel).mockReturnValueOnce(new Promise((done) => (end = () => done(true))))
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
    expect(screen.getByTestId('vinyl-problem')).toHaveTextContent('La B1 no tiene etiquetas')
    await act(async () => fireEvent.click(button()))
    expect(screen.queryByTestId('vinyl-problem')).toBeNull()
  })

  it('has nothing to print until something is counted', () => {
    open()
    expect(button()).toBeDisabled()
  })
})

describe('the printers of a DJ', () => {
  const SMALL: LabelPrinter = {
    id: 'D110_M-G527051281',
    model: 'D110_M',
    dpi: 203,
    head: 96,
    size: { across: 12, along: 40 },
  }
  const pick = async (menu: string, name: RegExp) => {
    const settings = screen.queryByTestId('vinyl-tab-format')
    if (settings) fireEvent.click(settings)
    fireEvent.click(screen.getByTestId(menu))
    await act(async () => fireEvent.click(screen.getByRole('option', { name })))
  }

  it('looks for a printer once and remembers it, in place of the one it guessed', async () => {
    vi.mocked(findPrinter).mockResolvedValueOnce(SMALL)
    open()
    await pick('vinyl-printer', /Buscar/)
    expect(findPrinter).toHaveBeenCalledWith([])
    expect(saved.labelPrinters?.map((p) => p.id)).toEqual([SMALL.id, 'system'])
    expect(saved.labelPrinter).toBe(SMALL.id)
    expect(screen.getByTestId('vinyl-printer')).toHaveTextContent('Niimbot D110 M')
    expect(screen.getByTestId('vinyl-size')).toHaveTextContent('12 × 40 mm')
  })

  it('keeps a roll changed while the first label was printing', async () => {
    let end = (): void => {}
    vi.mocked(printLabel).mockReturnValueOnce(new Promise((done) => (end = () => done(true))))
    open({ vinylLastCount: [{ part: 'Base', beats: 64 }] })
    fireEvent.click(screen.getByTestId('vinyl-print'))
    await pick('vinyl-size', /40 × 30/)
    await act(async () => end())
    expect(saved.labelPrinters?.[0]).toMatchObject({ size: { across: 40, along: 30 } })
    expect(saved.labelPrinters?.[0].guess).toBeUndefined()
  })

  // Set before anything was printed, the B1 of the DJ was left out of the search as already known.
  it('still finds the printer it guessed after its roll was set, and keeps that roll', async () => {
    vi.mocked(findPrinter).mockResolvedValueOnce({ ...DEFAULT_PRINTER, id: 'B1-G228060517' })
    open()
    await pick('vinyl-size', /40 × 30/)
    await pick('vinyl-printer', /Buscar/)
    expect(findPrinter).toHaveBeenLastCalledWith([])
    expect(saved.labelPrinters?.map((p) => p.id)).toEqual(['B1-G228060517', 'system'])
    expect(saved.labelPrinters?.[0].size).toEqual({ across: 40, along: 30 })
    expect(saved.labelPrinters?.[0].guess).toBeUndefined()
  })

  it('keeps the roll of each printer when going from one to the other', async () => {
    const big = { ...DEFAULT_PRINTER, id: 'B1-G228060517' }
    open({ labelPrinters: [big, SMALL], labelPrinter: big.id })
    await pick('vinyl-size', /40 × 30/)
    await pick('vinyl-printer', /D110/)
    expect(screen.getByTestId('vinyl-size')).toHaveTextContent('12 × 40 mm')
    await pick('vinyl-printer', /B1/)
    expect(screen.getByTestId('vinyl-size')).toHaveTextContent('40 × 30 mm')
  })

  it('does not lose the printer that already printed when another is found', async () => {
    vi.mocked(findPrinter).mockResolvedValueOnce(SMALL)
    open({ vinylLastCount: [{ part: 'Base', beats: 64 }] })
    await act(async () => fireEvent.click(screen.getByTestId('vinyl-print')))
    await pick('vinyl-printer', /Buscar/)
    expect(saved.labelPrinters?.map((p) => p.id)).toEqual(['B1-', SMALL.id, 'system'])
  })

  it('keeps a roll changed during the search, and prints nothing until it ends', async () => {
    let end = (_: LabelPrinter): void => {}
    vi.mocked(findPrinter).mockReturnValueOnce(new Promise((ok) => (end = ok)))
    const big = { ...DEFAULT_PRINTER, id: 'B1-G228060517' }
    open({ vinylLastCount: [{ part: 'Base', beats: 64 }], labelPrinters: [big] })
    await pick('vinyl-printer', /Buscar/)
    expect(screen.getByTestId('vinyl-print')).toBeDisabled()
    await pick('vinyl-size', /40 × 30/)
    await act(async () => end(SMALL))
    expect(saved.labelPrinters?.[0].size).toEqual({ across: 40, along: 30 })
    expect(screen.getByTestId('vinyl-print')).toBeEnabled()
  })

  it('does not offer a Bluetooth printer where there is no Bluetooth', () => {
    vi.mocked(hasBluetooth).mockReturnValue(false)
    openFormat({ labelPrinters: [SMALL], labelPrinter: SMALL.id })
    expect(screen.getByTestId('vinyl-printer')).toHaveTextContent('Otra impresora')
    vi.mocked(hasBluetooth).mockReturnValue(true)
  })

  it('prints the copies the DJ always makes, and remembers them', async () => {
    open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', beats: 64 }] })
    fireEvent.click(screen.getByTestId('vinyl-copies-more'))
    expect(saved.labelCopies).toBe(2)
    await act(async () => fireEvent.click(screen.getByTestId('vinyl-print')))
    expect(vi.mocked(printLabel).mock.calls[0][2]).toBe(2)
  })

  it('takes a roll that is not on the list, once it is a size', async () => {
    open()
    await pick('vinyl-size', /Otra medida/)
    fireEvent.change(screen.getByTestId('vinyl-size-across'), { target: { value: '4' } })
    expect(saved.labelPrinters).toBeUndefined()
    fireEvent.change(screen.getByTestId('vinyl-size-across'), { target: { value: '45' } })
    expect(saved.labelPrinters?.[0].size).toEqual({ across: 45, along: 30 })
  })

  // They open at the foot of the settings, which may be out of sight.
  it('brings the fields of another size into view', async () => {
    const seen = vi.fn()
    Element.prototype.scrollIntoView = seen
    open()
    await pick('vinyl-size', /40 × 30/)
    seen.mockClear()
    await pick('vinyl-size', /Otra medida/)
    expect(seen.mock.contexts).toContain(screen.getByTestId('vinyl-size-own'))
  })

  it('says there is no other printer around, and keeps the one in use', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('navigator', { ...navigator, bluetooth: { getAvailability: async () => true } })
    vi.mocked(findPrinter).mockRejectedValueOnce(new DOMException('none', 'NotFoundError'))
    open()
    await pick('vinyl-printer', /Buscar/)
    expect(screen.getByTestId('vinyl-problem')).toHaveTextContent('No encuentro ninguna más')
    expect(screen.getByTestId('vinyl-printer')).toHaveTextContent('Niimbot B1')
    vi.unstubAllGlobals()
  })

  // Nobody has to be told that they closed a window.
  it('says nothing when the print window of the system is closed', async () => {
    vi.mocked(printLabel).mockResolvedValueOnce(false)
    open({ vinylLastCount: [{ part: 'Base', beats: 64 }], labelPrinter: 'system' })
    await act(async () => fireEvent.click(screen.getByTestId('vinyl-print')))
    expect(screen.getByTestId('vinyl-print')).toHaveAttribute('aria-busy', 'false')
    expect(screen.queryByTestId('vinyl-problem')).toBeNull()
  })
})

describe('how the label is set', () => {
  // Beside the sheet: it is on seeing a second label that a DJ makes the text smaller.
  it('keeps the font, size, weight and spacing set while counting, and prints with them', async () => {
    open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', beats: 64 }] })
    await act(async () => {})
    fireEvent.click(screen.getByTestId('vinyl-font-family'))
    fireEvent.click(screen.getByRole('option', { name: 'Futura' }))
    fireEvent.click(screen.getByTestId('vinyl-font-bold'))
    fireEvent.click(screen.getByTestId('vinyl-font-bigger'))
    fireEvent.click(screen.getByTestId('vinyl-spacing-more'))
    const font = { family: 'Futura', size: 13, bold: true, spacing: -0.6 }
    expect(saved.labelFont).toEqual(font)
    expect(screen.getByTestId('vinyl-spacing')).toHaveTextContent('-0,6')
    await act(async () => fireEvent.click(screen.getByTestId('vinyl-print')))
    expect(vi.mocked(printLabel).mock.calls[0][3]).toEqual(font)
  })

  // A letter typed to find a font is not a part going by.
  it('counts nothing while a font is being looked for', async () => {
    open()
    await act(async () => {})
    fireEvent.click(screen.getByTestId('vinyl-font-family'))
    press('b', document.activeElement ?? document.body)
    expect(screen.queryAllByTestId('vinyl-row')).toHaveLength(0)
  })

  // Settings that come from another computer, or a font since removed.
  it('still names a font this computer does not have', async () => {
    open({
      vinylParts: PARTS,
      labelFont: { family: 'Gotham', size: 12, bold: false, spacing: -0.7 },
    })
    await act(async () => {})
    expect(screen.getByTestId('vinyl-font-family')).toHaveTextContent('Gotham')
  })

  // One letter, as in a text editor: two words took a row of their own.
  it('sets the bold with one button, which says whether it is on', () => {
    open({ vinylParts: PARTS, vinylLastCount: [{ part: 'Base', beats: 64 }] })
    const bold = screen.getByTestId('vinyl-font-bold')
    expect(bold).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(bold)
    expect(saved.labelFont?.bold).toBe(true)
    expect(bold).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(bold)
    expect(saved.labelFont?.bold).toBe(false)
  })

  it('shows a made-up record while nothing is counted, and only there', () => {
    openFormat()
    expect(label()).toBe('12. BASE\n4. ROLLO\n8. BAJA')
    expect(screen.getByTestId('vinyl-print')).toBeDisabled()
    fireEvent.click(screen.getByTestId('vinyl-tab-count'))
    expect(label()).toBe('')
  })
})

describe('the order of the parts', () => {
  const names = (): (string | null)[] =>
    screen.getAllByTestId(/^vinyl-part-name-/).map((el) => (el as HTMLInputElement).value)

  it('follows the one dragged by its grip, and so do the keys to count with', () => {
    openFormat()
    fireEvent.mouseDown(screen.getByTestId('vinyl-part-grip-2'))
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' }
    fireEvent.dragStart(screen.getByTestId('vinyl-part-2'), { dataTransfer })
    fireEvent.dragOver(screen.getByTestId('vinyl-part-0'))
    fireEvent.drop(screen.getByTestId('vinyl-part-0'))
    expect(names()).toEqual(['Baja', 'Base', 'Rollo'])
    expect(saved.vinylParts).toEqual([PARTS[2], PARTS[0], PARTS[1]])
  })

  it('changes with the arrows too, with the grip still in hand', () => {
    openFormat()
    screen.getByTestId('vinyl-part-grip-0').focus()
    press('ArrowDown', screen.getByTestId('vinyl-part-grip-0'))
    expect(names()).toEqual(['Rollo', 'Base', 'Baja'])
    expect(screen.getByTestId('vinyl-part-grip-1')).toHaveFocus()
    press('ArrowUp', screen.getByTestId('vinyl-part-grip-1'))
    press('ArrowUp', screen.getByTestId('vinyl-part-grip-0'))
    expect(names()).toEqual(['Base', 'Rollo', 'Baja'])
  })
})

describe('where the text goes', () => {
  // jsdom has no canvas: every letter as wide as half the type. Nor PointerEvent: a mouse event
  // carries the same.
  beforeEach(() => {
    vi.stubGlobal('PointerEvent', window.MouseEvent)
    const ctx = {
      font: '',
      measureText(text: string) {
        const width = (text.length * Number(/([\d.]+)px/.exec(this.font)?.[1])) / 2
        return { width, fontBoundingBoxAscent: 0, fontBoundingBoxDescent: 0 }
      },
    }
    const nothing = (): void => {}
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      new Proxy(ctx, { get: (on, name) => Reflect.get(on, name) ?? nothing }) as never,
    )
    Element.prototype.setPointerCapture = nothing
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const counted = { vinylParts: PARTS, vinylLastCount: [{ part: 'Base', beats: 64 }] }
  const drag = (x: number, y: number): void => {
    const paper = screen.getByTestId('vinyl-paper')
    fireEvent.pointerDown(paper, { button: 0, clientX: 20, clientY: 20 })
    fireEvent.pointerMove(paper, { clientX: 20 + x, clientY: 20 + y })
    fireEvent.pointerUp(paper)
  }
  const spot = () => saved.labelPrinters?.[0].spot

  it('is where the DJ drags it, and the label is printed there', async () => {
    open(counted)
    await act(async () => {})
    drag(0, 79)
    expect(screen.getByTestId('vinyl-frame')).toHaveFocus()
    // The label is 50 mm tall and the preview 317 pixels: 79 are about 12 mm.
    expect(spot()?.y).toBeGreaterThan(12)
    expect(spot()?.y).toBeLessThan(14)
    await act(async () => fireEvent.click(screen.getByTestId('vinyl-print')))
    expect(vi.mocked(printLabel).mock.calls[0][1].spot).toEqual(spot())
  })

  it('does not move with a click, and goes back to the corner with two', async () => {
    open(counted)
    await act(async () => {})
    drag(1, 1)
    expect(saved.labelPrinters).toBeUndefined()
    drag(0, 79)
    expect(spot()).toBeDefined()
    fireEvent.doubleClick(screen.getByTestId('vinyl-paper'))
    expect(spot()).toBeUndefined()
  })

  // The down arrow is also the key of a part.
  it('moves with the arrows without counting a stroke', async () => {
    open(counted)
    await act(async () => {})
    press('ArrowDown', screen.getByTestId('vinyl-frame'))
    expect(spot()?.y).toBeCloseTo(5 / 8 + 0.5)
    expect(label()).toBe('4. BASE')
  })

  describe('when the count takes more than one label', () => {
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ part: PARTS[i % 2].name, beats: 64 }))
    const which = () => screen.getByTestId('vinyl-label-count').textContent

    it('shows them one at a time at their usual size, and goes round with the arrows', async () => {
      open({ vinylParts: PARTS, vinylLastCount: rows(12) })
      await act(async () => {})
      expect(screen.getAllByTestId('vinyl-paper')).toHaveLength(1)
      expect(which()).toBe('1/2')
      fireEvent.click(screen.getByTestId('vinyl-label-next'))
      expect(which()).toBe('2/2')
      fireEvent.click(screen.getByTestId('vinyl-label-next'))
      expect(which()).toBe('1/2')
      fireEvent.click(screen.getByTestId('vinyl-label-prev'))
      expect(which()).toBe('2/2')
    })

    describe('and the DJ wants it in one', () => {
      const size = () => Number(screen.getByTestId('vinyl-font-size').textContent)
      const fitButton = () => screen.getByTestId('vinyl-fit')
      const openWith = async (n: number, more: Partial<Settings> = {}) => {
        const view = open({ vinylParts: PARTS, vinylLastCount: rows(n), ...more })
        await act(async () => {})
        return view
      }

      it('sets the biggest type that fits, prints with it, and gives the usual one back', async () => {
        await openWith(12)
        // In the bar of the type, which is what it sets. Alone under the label it read as lost.
        expect(screen.getByTestId('vinyl-look')).toContainElement(fitButton())
        expect(screen.getByTestId('vinyl-label-pager')).not.toContainElement(fitButton())
        fireEvent.click(fitButton())
        expect(size()).toBe(11)
        expect(screen.queryByTestId('vinyl-label-count')).toBeNull()
        await act(async () => fireEvent.click(screen.getByTestId('vinyl-print')))
        expect(vi.mocked(printLabel).mock.lastCall?.[3]).toMatchObject({ size: 11 })
        expect(saved.labelFont).toBeUndefined()
        fireEvent.click(fitButton())
        expect(size()).toBe(12)
        expect(which()).toBe('1/2')
      })

      it('makes a short count bigger, and smaller again as it grows', async () => {
        await openWith(4)
        fireEvent.click(fitButton())
        const four = size()
        expect(four).toBeGreaterThan(12)
        for (let i = 0; i < 9; i++) press(i % 2 ? 'ArrowDown' : 'b')
        press('Enter')
        expect(size()).toBeLessThan(four)
        expect(screen.queryByTestId('vinyl-label-count')).toBeNull()
      })

      it('goes on by hand from the size that is seen', async () => {
        await openWith(12)
        fireEvent.click(fitButton())
        fireEvent.click(screen.getByTestId('vinyl-font-smaller'))
        expect(size()).toBe(10)
        expect(saved.labelFont?.size).toBe(10)
        expect(fitButton()).toHaveAttribute('aria-pressed', 'false')
      })

      it('keeps the usual size when only the weight changes', async () => {
        await openWith(12)
        fireEvent.click(fitButton())
        fireEvent.click(screen.getByTestId('vinyl-font-bold'))
        expect(saved.labelFont).toMatchObject({ size: 12, bold: true })
        expect(size()).toBe(11)
      })

      it('is off with the next record, and still on when this one is opened again', async () => {
        const view = await openWith(12)
        fireEvent.click(fitButton())
        view.unmount()
        await openWith(12, saved)
        expect(size()).toBe(11)
        fireEvent.click(screen.getByTestId('vinyl-restart'))
        press('b')
        expect(size()).toBe(12)
        expect(fitButton()).toHaveAttribute('aria-pressed', 'false')
      })

      it('comes back with the count when starting another was a slip', async () => {
        await openWith(12)
        fireEvent.click(fitButton())
        fireEvent.click(screen.getByTestId('vinyl-restart'))
        press('Backspace')
        expect(screen.getAllByTestId('vinyl-row')).toHaveLength(12)
        expect(size()).toBe(11)
      })

      it('cannot be asked of a count that fits at no size', async () => {
        await openWith(40)
        expect(fitButton()).toHaveAttribute('aria-disabled', 'true')
        fireEvent.click(fitButton())
        expect(size()).toBe(12)
        expect(saved.vinylFit).toBeUndefined()
      })
    })

    // Counting by ear, nobody has a hand free to turn to the label being written.
    it('goes to the label that changes', async () => {
      open({ vinylParts: PARTS, vinylLastCount: rows(11) })
      await act(async () => {})
      expect(screen.queryByTestId('vinyl-label-count')).toBeNull()
      press('ArrowDown')
      expect(which()).toBe('2/2')
      fireEvent.click(screen.getByTestId('vinyl-more-0'))
      expect(which()).toBe('1/2')
      press('ArrowDown')
      expect(which()).toBe('2/2')
      press('Backspace Backspace Backspace')
      expect(screen.queryByTestId('vinyl-label-count')).toBeNull()
      expect(screen.getByTestId('vinyl-frame')).toBeInTheDocument()
    })

    // A part adds its separator to the one before, which changes the label already full, and the
    // third label turns them all and shares the parts out again.
    it('stays on the label being written when the parts go in a run', async () => {
      const labelFont = { ...DEFAULT_LABEL_FONT, size: 20 }
      open({ vinylParts: PARTS, vinylFormat: 'run', labelFont, vinylLastCount: rows(24) })
      await act(async () => {})
      let most = 1
      for (let i = 0; i < 16; i++) {
        press(i % 2 ? 'ArrowDown' : 'b')
        const [at, total] = (screen.queryByTestId('vinyl-label-count')?.textContent ?? '1/1').split(
          '/',
        )
        expect(at).toBe(total)
        most = Math.max(most, Number(total))
      }
      expect(most).toBeGreaterThan(2)
    })

    // The next label begins with a part too long for the place left, so only this one changes.
    it('goes to a full label that loses its last row when nothing moves up to it', async () => {
      open({
        vinylParts: PARTS,
        vinylFormat: 'run',
        labelFont: { ...DEFAULT_LABEL_FONT, size: 20 },
        vinylLastCount: [...rows(15), { part: 'Estribillo', beats: 64 }],
      })
      await act(async () => {})
      fireEvent.click(screen.getByTestId('vinyl-label-next'))
      expect(which()).toBe('2/2')
      fireEvent.click(screen.getByTestId('vinyl-remove-14'))
      expect(which()).toBe('1/2')
    })

    // The same words on more labels are not something written.
    it('stays on the first label when larger type takes more of them', async () => {
      open({ vinylParts: PARTS, vinylLastCount: rows(8) })
      await act(async () => {})
      expect(screen.queryByTestId('vinyl-label-count')).toBeNull()
      for (let i = 0; i < 8; i++) fireEvent.click(screen.getByTestId('vinyl-font-bigger'))
      expect(which()).toBe('1/2')
    })
  })
})

describe('the count against the track', () => {
  // Lows that come and go every line, as in a record with breakdowns.
  const LINES = [64, 32, 96, 32, 128, 52, 96, 64]
  const profile = {
    bands: [1, 0, 0].map((low) =>
      LINES.flatMap((beats, i) => Array<number>(beats).fill(low && i % 2 ? 0.0001 : 1)),
    ),
  }
  const track = { path: '/m/so-right.aiff', name: '2 Black 4 U - So Right' }
  const sheet = (wrong?: number) =>
    LINES.map((beats, i) => ({
      part: i % 2 ? 'Baja' : 'Base',
      beats: i === wrong ? beats - 16 : beats,
    }))
  const compare = async (rows: { part: string; beats: number }[], answer: unknown = profile) => {
    installApi({ vinylProfile: vi.fn(async () => answer as never) })
    render(<Harness initial={{ vinylParts: PARTS, vinylLastCount: rows }} tracks={[track]} />)
    fireEvent.click(screen.getByTestId('vinyl-compare'))
    await act(async () => fireEvent.click(screen.getByTestId('vinyl-compare-track')))
  }
  const verdict = () => screen.getByTestId('vinyl-verdict')

  it('says the line that differs, and it matches once put right', async () => {
    await compare(sheet(4))
    expect(window.api.vinylProfile).toHaveBeenCalledWith(track.path)
    expect(verdict()).toHaveTextContent('1 línea distinta')
    fireEvent.click(screen.getByTestId('vinyl-put-4'))
    expect(screen.getByTestId('vinyl-count-4')).toHaveValue('8')
    expect(verdict()).toHaveTextContent('Coincide')
    expect(screen.queryByTestId('vinyl-put-4')).toBeNull()
  })

  it('offers the line the count skipped before its first, and not a longer first line', async () => {
    installApi({
      vinylProfile: vi.fn(async () => ({
        bands: profile.bands.map((band, i) => [...Array<number>(4).fill(i ? 1 : 0.0001), ...band]),
      })),
    })
    render(<Harness initial={{ vinylParts: PARTS, vinylLastCount: sheet() }} tracks={[track]} />)
    fireEvent.click(screen.getByTestId('vinyl-compare'))
    await act(async () => fireEvent.click(screen.getByTestId('vinyl-compare-track')))
    expect(verdict()).toHaveTextContent('Falta una línea')
    expect(screen.queryByTestId('vinyl-put-0')).toBeNull()
    expect(screen.getByTestId('vinyl-segment-lead')).toHaveTextContent('⁺¹')
    // Side by side, or the offer would cover what corrects the row.
    expect(screen.getByTestId('vinyl-put-lead').parentElement?.parentElement).toContainElement(
      screen.getByTestId('vinyl-less-0'),
    )
    fireEvent.click(screen.getByTestId('vinyl-put-lead'))
    expect(saved.vinylLastCount?.slice(0, 2)).toEqual([
      { part: 'Baja', beats: 4 },
      { part: 'Base', beats: 64 },
    ])
    expect(verdict()).toHaveTextContent('Coincide')
  })

  it('does not correct a count against another song', async () => {
    await compare([...sheet().reverse(), ...sheet()])
    expect(verdict()).toHaveTextContent('No es la misma versión')
    expect(screen.queryByTestId('vinyl-put-0')).toBeNull()
  })

  it('says so when the track has no beat to go by', async () => {
    await compare(sheet(), null)
    expect(verdict()).toHaveTextContent('No lo puedo comprobar')
  })

  it('counts nothing while a track is being looked for', async () => {
    render(<Harness initial={{ vinylParts: PARTS, vinylLastCount: sheet() }} tracks={[track]} />)
    fireEvent.click(screen.getByTestId('vinyl-compare'))
    press('b r', screen.getByTestId('vinyl-compare-file'))
    expect(screen.getAllByTestId('vinyl-row')).toHaveLength(LINES.length)
    fireEvent.change(screen.getByTestId('vinyl-compare-search'), {
      target: { value: 'right black' },
    })
    expect(screen.getByTestId('vinyl-compare-track')).toHaveTextContent(track.name)
    fireEvent.change(screen.getByTestId('vinyl-compare-search'), { target: { value: 'otra' } })
    expect(screen.queryByTestId('vinyl-compare-track')).toBeNull()
  })

  it('keeps the keys in the menu after a click between its items', () => {
    render(<Harness initial={{ vinylParts: PARTS, vinylLastCount: sheet() }} tracks={[track]} />)
    fireEvent.click(screen.getByTestId('vinyl-compare'))
    expect(screen.getByTestId('vinyl-compare-menu')).toHaveAttribute('tabindex', '-1')
  })

  // In Japanese, Enter confirms the word being written.
  it('picks nothing with the Enter that ends a composition', () => {
    const vinylProfile = vi.fn(async () => null)
    installApi({ vinylProfile })
    render(<Harness initial={{ vinylParts: PARTS, vinylLastCount: sheet() }} tracks={[track]} />)
    fireEvent.click(screen.getByTestId('vinyl-compare'))
    fireEvent.keyDown(screen.getByTestId('vinyl-compare-search'), {
      key: 'Enter',
      isComposing: true,
    })
    expect(vinylProfile).not.toHaveBeenCalled()
    expect(screen.getByTestId('vinyl-compare-menu')).toBeInTheDocument()
  })

  it('says it could not read the track, and leaves the count alone', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    installApi({ vinylProfile: vi.fn().mockRejectedValue(new Error('gone')) })
    render(<Harness initial={{ vinylParts: PARTS, vinylLastCount: sheet() }} tracks={[track]} />)
    fireEvent.click(screen.getByTestId('vinyl-compare'))
    await act(async () => fireEvent.click(screen.getByTestId('vinyl-compare-track')))
    expect(screen.getByTestId('vinyl-problem')).toHaveTextContent('No se ha podido leer la pista')
    expect(screen.queryByTestId('vinyl-compared')).toBeNull()
  })
})
