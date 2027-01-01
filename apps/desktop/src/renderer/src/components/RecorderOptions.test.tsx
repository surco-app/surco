// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RECORDER_DEFAULTS, type RecorderState } from '../../../shared/recorder'
import i18n from '../i18n'
import { installApi } from '../test/api'
import { createFakeRecorder, MIXER } from '../test/fakeRecorder'
import { RecorderOptions } from './RecorderOptions'

let fake: ReturnType<typeof createFakeRecorder>
let redraw: (patch: Partial<RecorderState>) => void

function draw(initial: Partial<RecorderState> = {}): void {
  fake = createFakeRecorder(initial)
  installApi({ recorder: fake.api })
  const { rerender } = render(<RecorderOptions state={fake.state()} />)
  redraw = (patch) => {
    fake.set(patch)
    rerender(<RecorderOptions state={fake.state()} />)
  }
}
const trigger = (): HTMLElement => screen.getByTestId('recorder-options')
const panel = (): HTMLElement | null => screen.queryByTestId('recorder-options-panel')
const open = (initial?: Partial<RecorderState>): void => {
  draw(initial)
  fireEvent.click(trigger())
}
const labels = (menu: string): (string | null)[] => {
  fireEvent.click(screen.getByTestId(menu))
  return screen.getAllByRole('option').map((o) => o.textContent)
}
const pick = (menu: string, value: string): void => {
  fireEvent.click(screen.getByTestId(menu))
  fireEvent.click(screen.getByTestId(`${menu}-option-${value}`))
}

beforeEach(() => i18n.changeLanguage('es'))
afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

describe('the icon', () => {
  // The only trace in the window that the next recording will not be as usual.
  it.each([
    ['as it comes', {}, 'false', 'Opciones avanzadas'],
    ['on sound', { onSound: true }, 'true', 'Opciones avanzadas, con cambios'],
    ['a rate', { rate: 96_000 }, 'true', 'Opciones avanzadas, con cambios'],
    ['a folder', { folder: '/Takes' }, 'true', 'Opciones avanzadas, con cambios'],
  ])('says whether anything was changed, with %s', (_, options, changed, name) => {
    draw({ options: { ...RECORDER_DEFAULTS, ...options } })
    expect(trigger()).toHaveAttribute('data-changed', changed)
    expect(trigger()).toHaveAccessibleName(name)
  })

  it.each(['waiting', 'recording', 'paused', 'done'] as const)('is off while %s', (phase) => {
    draw({ phase })
    expect(trigger()).toBeDisabled()
  })

  // The vinyl label can start one with this window open.
  it('closes its options when a recording starts', () => {
    open()
    redraw({ phase: 'recording' })
    redraw({ phase: 'listening' })
    expect(panel()).toBeNull()
  })
})

describe('closing', () => {
  it('takes only the options away with Escape, and gives the focus back', () => {
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    open()
    expect(screen.getByTestId('recorder-start')).toHaveFocus()
    fireEvent.keyDown(panel() as HTMLElement, { key: 'Escape' })
    expect(panel()).toBeNull()
    expect(trigger()).toHaveFocus()
    expect(behind).not.toHaveBeenCalled()
    window.removeEventListener('keydown', behind)
  })

  it('takes only the menu of a row away with the first Escape', () => {
    open()
    fireEvent.click(screen.getByTestId('recorder-rate'))
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
    expect(screen.queryByTestId('recorder-rate-listbox')).toBeNull()
    expect(panel()).toBeInTheDocument()
  })

  it('goes with a press anywhere else', () => {
    open()
    const outside = screen.getByTestId('recorder-options-backdrop')
    // The press takes the focus there before the click comes. Gone by then, the click would land
    // on what closes the window.
    act(() => outside.focus())
    expect(outside).toBeInTheDocument()
    fireEvent.click(outside)
    expect(panel()).toBeNull()
    expect(trigger()).toHaveFocus()
  })

  it('goes when the keyboard moves on, and stays while it is in the menu of a row', () => {
    open()
    const elsewhere = document.body.appendChild(document.createElement('button'))
    act(() => screen.getByTestId('recorder-folder').focus())
    fireEvent.click(screen.getByTestId('recorder-folder'))
    expect(panel()).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
    act(() => elsewhere.focus())
    expect(panel()).toBeNull()
    elsewhere.remove()
  })
})

describe('when it starts', () => {
  it('chooses between the press and the sound', () => {
    open()
    expect(screen.getByTestId('recorder-start')).toHaveTextContent('Al pulsar')
    pick('recorder-start', 'sound')
    expect(fake.api.setOptions).toHaveBeenLastCalledWith({ onSound: true })
    redraw({ options: { ...RECORDER_DEFAULTS, onSound: true } })
    expect(screen.getByTestId('recorder-start')).toHaveTextContent('Al sonar')
    pick('recorder-start', 'press')
    expect(fake.api.setOptions).toHaveBeenLastCalledWith({ onSound: false })
  })
})

describe('the rate', () => {
  it('offers the one of the device first, with its value, and then those it admits', () => {
    open({ inputs: [{ ...MIXER, rate: 48_000, rates: [44_100, 48_000, 176_400] }] })
    expect(screen.getByTestId('recorder-rate')).toHaveTextContent('La del aparato · 48 kHz')
    expect(labels('recorder-rate')).toEqual([
      'La del aparato · 48 kHz',
      '44,1 kHz',
      '48 kHz',
      '176,4 kHz',
    ])
    fireEvent.click(screen.getByTestId('recorder-rate-option-176400'))
    expect(fake.api.setOptions).toHaveBeenLastCalledWith({ rate: 176_400 })
  })

  it('goes back to the one of the device', () => {
    open({ options: { ...RECORDER_DEFAULTS, rate: 96_000 } })
    expect(screen.getByTestId('recorder-rate')).toHaveTextContent('96 kHz')
    pick('recorder-rate', 'own')
    expect(fake.api.setOptions).toHaveBeenLastCalledWith({ rate: null })
  })

  // Windows admits only the one of its own settings.
  it('stays in sight, off, when there is nothing to choose', () => {
    open({ inputs: [{ ...MIXER, rates: [44_100] }] })
    expect(screen.getByTestId('recorder-rate')).toBeDisabled()
    expect(screen.getByTestId('recorder-rate')).toHaveTextContent('La del aparato · 44,1 kHz')
  })

  // Off, a rate chosen for another input could not be undone with this one.
  it('can be taken back with an input of a single one', () => {
    open({
      inputs: [{ ...MIXER, rates: [44_100] }],
      options: { ...RECORDER_DEFAULTS, rate: 96_000 },
    })
    pick('recorder-rate', 'own')
    expect(fake.api.setOptions).toHaveBeenLastCalledWith({ rate: null })
  })

  it('can be chosen when the only one for music is not the one it has', () => {
    open({ inputs: [{ ...MIXER, rate: 16_000, rates: [44_100] }] })
    expect(screen.getByTestId('recorder-rate')).toBeEnabled()
  })

  // It was chosen for the mixer that is not here today.
  it('keeps in sight the one chosen that this input does not admit, without offering it', () => {
    open({
      inputs: [{ ...MIXER, rates: [44_100, 48_000] }],
      options: { ...RECORDER_DEFAULTS, rate: 96_000 },
    })
    expect(screen.getByTestId('recorder-rate')).toHaveTextContent('96 kHz')
    pick('recorder-rate', '96000')
    expect(fake.api.setOptions).not.toHaveBeenCalled()
  })
})

describe('the folder', () => {
  it('shows the name of the usual one and asks for another', () => {
    open({ usualFolder: '/Users/dj/Music/Surco Recordings' })
    expect(screen.getByTestId('recorder-folder-label')).toHaveTextContent(/^Surco Recordings$/)
    expect(labels('recorder-folder')).toEqual(['Surco Recordings', 'Elegir carpeta…'])
    fireEvent.click(screen.getByTestId('recorder-folder-option-pick'))
    expect(fake.api.pickFolder).toHaveBeenCalledTimes(1)
    expect(fake.api.setOptions).not.toHaveBeenCalled()
  })

  it.each([
    ['/Volumes/Crates/Takes', 'Takes'],
    ['D:\\Music\\Takes', 'Takes'],
    ['D:\\', 'D:'],
  ])('shows only the name of %s, and goes back to the usual one', (folder, name) => {
    open({ options: { ...RECORDER_DEFAULTS, folder } })
    expect(screen.getByTestId('recorder-folder-label')).toHaveTextContent(name)
    pick('recorder-folder', 'usual')
    expect(fake.api.setOptions).toHaveBeenLastCalledWith({ folder: null })
  })

  it('tells the whole path to who points at it', () => {
    vi.useFakeTimers()
    open({ options: { ...RECORDER_DEFAULTS, folder: '/Volumes/Crates/Takes' } })
    fireEvent.pointerEnter(
      screen.getByTestId('recorder-folder').parentElement?.parentElement as Element,
    )
    act(() => vi.advanceTimersByTime(500))
    vi.useRealTimers()
    expect(screen.getByRole('tooltip')).toHaveTextContent('/Volumes/Crates/Takes')
  })
})
