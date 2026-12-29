// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type React from 'react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import type { NormalizeConfig } from '../../../shared/types'
import '../i18n'
import { NormalizePicker } from './NormalizePicker'

afterEach(cleanup)

const config: NormalizeConfig = { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 }
const streaming: NormalizeConfig = { ...config, mode: 'loudness' }
const OPTIONS = ['none', 'peak', 'streaming', 'club', 'custom']

function mount(initial: NormalizeConfig, inSide = false): ReturnType<typeof vi.fn> {
  const onChange = vi.fn()
  function Harness(): React.JSX.Element {
    const [value, setValue] = useState(initial)
    return (
      <NormalizePicker
        value={value}
        inSide={inSide}
        onChange={(...change) => {
          onChange(...change)
          setValue(change[0])
        }}
      />
    )
  }
  render(<Harness />)
  return onChange
}

const press = (testid: string): void => {
  fireEvent.click(screen.getByTestId(testid))
}

function expectLit(option: string): void {
  for (const id of OPTIONS)
    expect(screen.getByTestId(`normalize-option-${id}`)).toHaveAttribute(
      'aria-pressed',
      String(id === option),
    )
}

// A keystroke arrives as an InputEvent, which the field holds as a draft until a pause or
// blur; fireEvent.change lands at once, like a step of the arrows.
function typeDraft(input: HTMLInputElement, figure: string): void {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setValue?.call(input, figure)
  fireEvent(input, new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
}

function enter(testid: string, figure: string): void {
  const input = screen.getByTestId(testid)
  fireEvent.change(input, { target: { value: figure } })
}

describe('NormalizePicker presets', () => {
  // One click is one result: the option has to carry every number it names, and nothing
  // the user set apart from them (DC removal, per-channel gain) may be lost on the way.
  it('sets the whole peak result from Peak −1 and keeps the other keys', () => {
    const initial = { ...streaming, peakDb: -3, removeDcOffset: true, peakPerChannel: true }
    const onChange = mount(initial)
    expect(screen.getByTestId('normalize-option-peak')).toHaveTextContent('Peak −1')
    press('normalize-option-peak')
    expect(onChange).toHaveBeenCalledWith({ ...initial, mode: 'peak', peakDb: -1 })
    expectLit('peak')
  })

  it.each([
    ['streaming', -14],
    ['club', -9],
  ])('sets mode, target and ceiling from %s and keeps the other keys', (id, targetLufs) => {
    const initial = { ...config, targetLufs: -23, truePeakDb: -2, peakDb: -3 }
    const onChange = mount({ ...initial, peakPerChannel: true })
    press(`normalize-option-${id}`)
    expect(onChange).toHaveBeenCalledWith({
      ...initial,
      peakPerChannel: true,
      mode: 'loudness',
      targetLufs,
      truePeakDb: -1,
    })
    expectLit(id)
  })

  it('keeps DC removal when Streaming is picked over it', () => {
    const onChange = mount({ ...config, mode: 'peak', removeDcOffset: true })
    press('normalize-option-streaming')
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ removeDcOffset: true }))
  })

  it('turns normalization off without touching the numbers', () => {
    const onChange = mount(streaming)
    press('normalize-option-none')
    expect(onChange).toHaveBeenCalledWith({ ...streaming, mode: 'none' })
    expectLit('none')
  })

  // A config saved from Settings or an older version must be shown as what it is: a preset
  // lit over -23 would claim the track comes out at another level, and rewriting it on
  // mount would change the user's conversion without a click.
  it.each([
    { ...streaming, targetLufs: -23 },
    { ...streaming, truePeakDb: -2 },
    { ...config, mode: 'peak' as const, peakDb: -0.1 },
  ])('lights Custom for numbers no option carries, leaving them alone: %o', (value) => {
    const onChange = mount(value)
    expectLit('custom')
    expect(onChange).not.toHaveBeenCalled()
  })

  // The section stays mounted while the same track's saved dials arrive, so a Custom
  // press must not outlive the numbers it was made over.
  it('follows a value changed from outside after Custom was pressed', () => {
    const onChange = vi.fn()
    const { rerender } = render(<NormalizePicker value={streaming} onChange={onChange} />)
    press('normalize-option-custom')
    expectLit('custom')
    rerender(<NormalizePicker value={{ ...streaming, targetLufs: -9 }} onChange={onChange} />)
    expectLit('club')
  })
})

// What is tuned by hand becomes the default for the next track; what one click picks is for
// this track alone, so the figure it carries must not pass for a preference.
describe('NormalizePicker hand-tuned values', () => {
  const tuned = (onChange: ReturnType<typeof vi.fn>): unknown => onChange.mock.lastCall?.[1]

  it.each(['peak', 'streaming', 'club', 'none', 'custom'])('reports none for %s', (option) => {
    const onChange = mount({ ...streaming, targetLufs: -23 })
    press(`normalize-option-${option}`)
    expect(onChange).toHaveBeenCalledOnce()
    expect(tuned(onChange)).toBeUndefined()
  })

  it('reports the figure typed and nothing else', () => {
    const onChange = mount(streaming)
    press('normalize-option-club')
    enter('normalize-true-peak', '-2')
    expect(tuned(onChange)).toEqual({ truePeakDb: -2 })
  })

  it('reports the box ticked and nothing else', () => {
    const onChange = mount(streaming)
    press('normalize-option-peak')
    press('normalize-peak-per-channel')
    expect(tuned(onChange)).toEqual({ peakPerChannel: true })
  })
})

// Settings does the same: Custom names no figure, so the next thing to do is type one.
describe('NormalizePicker caret', () => {
  function expectCaret(testid: string): void {
    const field = screen.getByTestId(testid) as HTMLInputElement
    expect(field).toHaveFocus()
    expect(select).toHaveBeenCalledOnce()
    expect(select.mock.contexts[0]).toBe(field)
  }
  let select: MockInstance<() => void>
  beforeEach(() => {
    select = vi.spyOn(HTMLInputElement.prototype, 'select')
  })
  afterEach(() => {
    select.mockRestore()
  })

  it.each([
    ['loudness', streaming, 'normalize-target-lufs'],
    ['peak', { ...config, mode: 'peak' as const }, 'normalize-peak'],
  ])('selects the first number of the %s mode when Custom is picked', (_, value, testid) => {
    mount(value)
    press('normalize-option-custom')
    expectCaret(testid)
  })

  // The field is still disabled when the click lands.
  it('does it from Off too, once the click has enabled the field', () => {
    mount(config)
    press('normalize-option-custom')
    expectCaret('normalize-target-lufs')
  })

  it('leaves the focus alone for the other options', () => {
    mount(config)
    press('normalize-option-streaming')
    press('normalize-option-peak')
    expect(select).not.toHaveBeenCalled()
  })
})

describe('NormalizePicker Custom', () => {
  // Over a preset's own numbers the press would look dead if the preset stayed lit.
  it('keeps the numbers and lights Custom', () => {
    const onChange = mount(streaming)
    press('normalize-option-custom')
    expect(onChange).toHaveBeenLastCalledWith(streaming)
    expectLit('custom')
  })

  // Same numbers under both, so only the press tells them apart.
  it('gives the highlight back to the preset picked after it', () => {
    mount(streaming)
    press('normalize-option-custom')
    press('normalize-option-streaming')
    expectLit('streaming')
  })

  it('restores the mode last used when pressed from Off', () => {
    const onChange = mount({ ...config, mode: 'peak', peakDb: -3 })
    press('normalize-option-none')
    press('normalize-option-custom')
    expect(onChange).toHaveBeenLastCalledWith({ ...config, mode: 'peak', peakDb: -3 })
    expectLit('custom')
  })

  // The mode comes from the option picked last, not from the one the section opened with.
  it('restores the mode of an option picked after mounting in another', () => {
    const onChange = mount(streaming)
    press('normalize-option-peak')
    press('normalize-option-none')
    press('normalize-option-custom')
    expect(onChange).toHaveBeenLastCalledWith({ ...config, mode: 'peak' })
    expectLit('custom')
  })

  it('falls back to loudness from Off when no mode was used yet', () => {
    const onChange = mount(config)
    press('normalize-option-custom')
    expect(onChange).toHaveBeenLastCalledWith(streaming)
    expectLit('custom')
  })

  // A figure set by hand is kept in Settings for the next track, and an option was the only
  // way to its mode: writing its own number over it made the user type theirs on every track.
  it.each([
    ['peak', { ...streaming, peakDb: -0.3 }, { mode: 'peak', peakDb: -0.3 }],
    ['peak', { ...config, peakDb: -0.3 }, { mode: 'peak', peakDb: -0.3 }],
    [
      'club',
      { ...config, mode: 'peak' as const, targetLufs: -11, truePeakDb: -2 },
      { mode: 'loudness', targetLufs: -11, truePeakDb: -2 },
    ],
  ])('brings back the figures set by hand when picked over %s', (option, initial, own) => {
    const onChange = mount(initial)
    press(`normalize-option-${option}`)
    press('normalize-option-custom')
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining(own))
    expectLit('custom')
  })

  it('brings back a figure typed on this track after trying the options', () => {
    const onChange = mount(streaming)
    enter('normalize-target-lufs', '-11')
    press('normalize-option-club')
    press('normalize-option-peak')
    enter('normalize-peak', '-3')
    press('normalize-option-streaming')
    press('normalize-option-custom')
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ mode: 'loudness', targetLufs: -11 })
    press('normalize-option-peak')
    press('normalize-option-custom')
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ mode: 'peak', peakDb: -3 })
  })

  // Typed back to the option's own number, that is the figure the user wants.
  it('does not bring back a figure the user has since typed over', () => {
    const onChange = mount({ ...config, mode: 'peak', peakDb: -3 })
    enter('normalize-peak', '-1')
    press('normalize-option-custom')
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ mode: 'peak', peakDb: -1 })
  })

  // With no figure of the user's to go back to, a jump to another target would be a surprise.
  it('keeps the numbers of the option when none were set by hand', () => {
    const onChange = mount(streaming)
    press('normalize-option-club')
    press('normalize-option-custom')
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ mode: 'loudness', targetLufs: -9 })
  })

  // The numbers are the user's own from the moment they are touched, even if they happen
  // to land back on a preset's.
  it.each([
    [streaming, 'normalize-target-lufs', '-12'],
    [streaming, 'normalize-true-peak', '-2'],
    [{ ...config, mode: 'peak' as const }, 'normalize-peak', '-3'],
  ])('lights Custom when a number is edited', (initial, testid, figure) => {
    mount(initial)
    enter(testid, figure)
    expectLit('custom')
    enter(testid, String(testid === 'normalize-target-lufs' ? -14 : -1))
    expectLit('custom')
  })

  // Clicking an option blurs the field first, which commits the half-finished draft: the
  // click that follows has to be what stays.
  it('lets an option win over a draft committed by the blur before it', () => {
    const onChange = mount(streaming)
    const input = screen.getByTestId('normalize-target-lufs') as HTMLInputElement
    fireEvent.focus(input)
    typeDraft(input, '-11')
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.blur(input)
    expect(onChange).toHaveBeenLastCalledWith(
      { ...streaming, targetLufs: -11 },
      { targetLufs: -11 },
    )
    press('normalize-option-club')
    expect(onChange).toHaveBeenLastCalledWith({ ...streaming, targetLufs: -9 })
    expectLit('club')
    expect(input).toHaveValue(-9)
  })

  // Adding DC removal to a custom result must not hand the highlight back to the preset
  // whose numbers it happens to share.
  it('stays lit when a checkbox is toggled after it', () => {
    mount(streaming)
    press('normalize-option-custom')
    press('normalize-remove-dc')
    expectLit('custom')
  })

  // The only way to a peak of one's own: the options already say by what the track is matched,
  // so Custom has to stay on the side of the one it was picked over.
  it.each([
    ['peak', 'normalize-peak', 'normalize-fields-peak'],
    ['club', 'normalize-target-lufs', 'normalize-fields-loudness'],
  ])('goes by what %s went by when picked over it', (option, testid, fields) => {
    const onChange = mount(config)
    press(`normalize-option-${option}`)
    press('normalize-option-custom')
    expect(screen.getByTestId(fields)).not.toHaveClass('invisible')
    expect(screen.getByTestId(testid)).toHaveFocus()
    enter(testid, '-6')
    expect(onChange.mock.lastCall?.[0].mode).toBe(option === 'peak' ? 'peak' : 'loudness')
    expectLit('custom')
  })

  // A checkbox adds a correction on top of a result; it does not change which result.
  it('keeps the lit option when a checkbox is toggled', () => {
    const onChange = mount(streaming)
    press('normalize-remove-dc')
    expect(onChange).toHaveBeenCalledWith(
      { ...streaming, removeDcOffset: true },
      { removeDcOffset: true },
    )
    expectLit('streaming')
    press('normalize-option-peak')
    press('normalize-peak-per-channel')
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ peakPerChannel: true, removeDcOffset: true }),
      { peakPerChannel: true },
    )
    expectLit('peak')
  })
})

describe('NormalizePicker detail row', () => {
  const inputs = [
    'normalize-target-lufs',
    'normalize-true-peak',
    'normalize-peak',
    'normalize-peak-per-channel',
    'normalize-remove-dc',
  ]

  // With Off the conversion applies no filter at all, so nothing there may look usable.
  it('is dimmed and off when normalization is off', () => {
    const onChange = mount(config)
    expect(screen.getByTestId('normalize-detail')).toHaveClass('opacity-40')
    for (const id of inputs) expect(screen.getByTestId(id)).toBeDisabled()
    expect(onChange).not.toHaveBeenCalled()
  })

  // Combining a preset with DC removal is possible today and has to stay so.
  it('stays usable under a preset, per-channel aside in loudness mode', () => {
    mount(streaming)
    expect(screen.getByTestId('normalize-detail')).not.toHaveClass('opacity-40')
    expect(screen.getByTestId('normalize-target-lufs')).toBeEnabled()
    expect(screen.getByTestId('normalize-remove-dc')).toBeEnabled()
    expect(screen.getByTestId('normalize-peak-per-channel')).toBeDisabled()
    press('normalize-option-peak')
    expect(screen.getByTestId('normalize-peak-per-channel')).toBeEnabled()
  })

  // A tick beside Off read as a filter the conversion was about to apply. The choice itself is
  // kept, and shows again as soon as an option uses it.
  it('ticks a box only while the option picked uses it', () => {
    mount({ ...config, peakPerChannel: true, removeDcOffset: true })
    const ticked = (): boolean[] =>
      ['normalize-peak-per-channel', 'normalize-remove-dc'].map(
        (id) => (screen.getByTestId(id) as HTMLInputElement).checked,
      )
    expect(ticked()).toEqual([false, false])
    press('normalize-option-streaming')
    expect(ticked()).toEqual([false, true])
    press('normalize-option-peak')
    expect(ticked()).toEqual([true, true])
  })

  // At 447 px one floated at the right and the other fell alone to a line of its own.
  it('moves both boxes to the next line together when they do not fit', () => {
    mount(streaming)
    const boxes = ['normalize-peak-per-channel', 'normalize-remove-dc'].map((id) =>
      screen.getByTestId(id).closest('label'),
    )
    const pair = boxes[0]?.parentElement
    expect([...(pair?.children ?? [])]).toEqual(boxes)
    expect(pair?.parentElement).toBe(screen.getByTestId('normalize-detail'))
  })

  // A box that cannot be ticked has to look it, and only once: under Off the whole row is
  // already dimmed, and a second dim would all but erase it.
  it('dims per-channel on its own only while the rest of the row is in use', () => {
    mount(streaming)
    const label = (): HTMLElement | null =>
      screen.getByTestId('normalize-peak-per-channel').closest('label')
    expect(label()).toHaveClass('opacity-40')
    expect(screen.getByTestId('normalize-remove-dc').closest('label')).not.toHaveClass('opacity-40')
    press('normalize-option-peak')
    expect(label()).not.toHaveClass('opacity-40')
    press('normalize-option-none')
    expect(label()).not.toHaveClass('opacity-40')
  })

  it('dims per-channel only through the row when Off follows loudness', () => {
    mount(config)
    expect(screen.getByTestId('normalize-peak-per-channel').closest('label')).not.toHaveClass(
      'opacity-40',
    )
  })

  // A second row of buttons, with a Peak of its own, read as the same choice asked twice.
  it('has one row of buttons and only figures and boxes under it', () => {
    mount(streaming)
    expect(screen.getAllByRole('group')).toEqual([
      screen.getByRole('group', { name: 'Loudness normalization' }),
    ])
    expect(within(screen.getByTestId('normalize-detail')).queryAllByRole('button')).toEqual([])
  })

  // The wave sits above this row and must not move: both groups are always laid out in the
  // same grid cell, and only the one in use can be seen or reached.
  it.each([
    [config, 'loudness', 'peak'],
    [streaming, 'loudness', 'peak'],
    [{ ...config, mode: 'peak' as const }, 'peak', 'loudness'],
  ])('lays out both field groups and hides the idle one', (value, shown, idle) => {
    mount(value)
    const on = screen.getByTestId(`normalize-fields-${shown}`)
    const off = screen.getByTestId(`normalize-fields-${idle}`)
    expect(off.parentElement).toBe(on.parentElement)
    expect(on).not.toHaveClass('invisible')
    expect(on).not.toHaveAttribute('inert')
    expect(off).toHaveClass('invisible')
    expect(off).toHaveAttribute('inert')
  })

  // Off must not swap the fields under the dimmed row.
  it('keeps showing the mode last used after Off', () => {
    mount({ ...config, mode: 'peak' })
    press('normalize-option-none')
    expect(screen.getByTestId('normalize-fields-loudness')).toHaveClass('invisible')
    expect(screen.getByTestId('normalize-fields-peak')).not.toHaveClass('invisible')
  })
})

// A whole side raises all its songs alike, so a target picked for one of them is that song's own:
// still marked as the side's, the next change of the side would write over it.
describe('NormalizePicker on a song of a vinyl side', () => {
  const whole: NormalizeConfig = { ...config, mode: 'peak', wholeSide: true }

  it('offers the whole side only to a song of one', () => {
    mount(config)
    expect(screen.queryByTestId('normalize-option-whole')).toBeNull()
  })

  it('lights the whole side, not the peak it shares its figure with', () => {
    mount(whole, true)
    expect(screen.getByTestId('normalize-option-whole')).toHaveAttribute('aria-pressed', 'true')
    expectLit('')
  })

  it.each([
    'normalize-option-none',
    'normalize-option-peak',
    'normalize-option-streaming',
    'normalize-option-custom',
    'normalize-option-club',
    'normalize-remove-dc',
  ])('makes the volume its own with %s', (testid) => {
    const onChange = mount(whole, true)
    press(testid)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0]).not.toHaveProperty('wholeSide')
  })

  it('takes the volume of the whole side, one gain for both channels', () => {
    const onChange = mount({ ...streaming, peakDb: -3, peakPerChannel: true }, true)
    press('normalize-option-whole')
    expect(onChange.mock.calls[0]).toEqual([
      {
        mode: 'peak',
        peakDb: -1,
        targetLufs: -14,
        truePeakDb: -1,
        wholeSide: true,
        sideUnmeasured: true,
      },
    ])
    expect(screen.getByTestId('normalize-option-whole')).toHaveAttribute('aria-pressed', 'true')
  })
})
