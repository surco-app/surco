// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UsbExportEvent, UsbVolume } from '../../../shared/types'
import '../i18n'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { createUsbExportStore } from '../lib/usbExportStore'
import { UsbExportPill } from './UsbExportPill'

afterEach(cleanup)

const STICK = { uuid: 'B', name: 'Stick B' } as UsbVolume
const DONE: UsbExportEvent = {
  type: 'finished',
  outcome: 'done',
  tracks: 12,
  failed: 0,
  ms: 64000,
  syncFiles: true,
}
const FAILED: UsbExportEvent = { type: 'finished', outcome: 'error', reason: 'no-space' }

function setup({ offers = [] as UsbVolume[], hidden = false } = {}) {
  const line = createActionLineStore()
  const store = createUsbExportStore()
  const on = { onOpen: vi.fn(), onExport: vi.fn(), onDismissOffer: vi.fn() }
  const pill = (isHidden: boolean, sticks = offers) => (
    <ActionLineContext value={line}>
      <UsbExportPill hidden={isHidden} offers={sticks} store={store} {...on} />
    </ActionLineContext>
  )
  const { rerender } = render(pill(hidden))
  const send = (e: UsbExportEvent): void => act(() => store.dispatch(e))
  return {
    ...on,
    show: (isHidden: boolean) => rerender(pill(isHidden)),
    plug: (...sticks: UsbVolume[]) => rerender(pill(hidden, sticks)),
    start: () => send({ type: 'started', tracks: [], targetName: 'Stick A', startedAt: 0 }),
    send,
    heard: () => line.getState().announcements.map((a) => a.text),
  }
}

describe('UsbExportPill', () => {
  it('is not there with no export and no stick to offer', () => {
    setup()
    expect(screen.queryByTestId(/^usb-/)).toBeNull()
  })

  it('offers the stick just plugged in, and can be put away', () => {
    const { onExport, onDismissOffer, heard } = setup({ offers: [STICK] })
    expect(screen.getByTestId('usb-connected-face')).toHaveAccessibleName('USB Stick B connected')
    expect(heard()).toEqual(['USB Stick B connected'])
    fireEvent.click(screen.getByTestId('usb-connected-export'))
    expect(onExport).toHaveBeenCalledExactlyOnceWith('B')
    fireEvent.click(screen.getByTestId('usb-connected-close'))
    expect(onDismissOffer).toHaveBeenCalledExactlyOnceWith('B')
  })

  // In the narrow bar, or with another pill at its right, only its icon is left: without this the
  // one way to put it away was to pull the stick out.
  it('exports and is put away from its menu too, each stick on its own', () => {
    const { onExport, onDismissOffer } = setup({
      offers: [STICK, { uuid: 'C', name: 'Stick C' } as UsbVolume],
    })
    fireEvent.click(screen.getByTestId('usb-connected-face'))
    expect(onExport).not.toHaveBeenCalled()
    expect(screen.getByTestId('usb-connected-menu')).toHaveTextContent('USB Stick B connected')
    for (const button of screen.getAllByTestId('usb-menu-export')) fireEvent.click(button)
    expect(onExport.mock.calls).toEqual([['B'], ['C']])
    for (const button of screen.getAllByTestId('usb-menu-dismiss')) fireEvent.click(button)
    expect(onDismissOffer.mock.calls).toEqual([['B'], ['C']])
  })

  // The stick of before is out or about to be. Kept, its result would hide the one to fill now.
  it('offers the next stick in place of an export that ended well', () => {
    const { start, send, plug, heard } = setup()
    start()
    send(DONE)
    plug(STICK)
    expect(screen.queryByTestId('usb-ended')).toBeNull()
    expect(screen.getByTestId('usb-connected')).toBeInTheDocument()
    expect(heard().at(-1)).toBe('USB Stick B connected')
    plug()
    expect(screen.queryByTestId('usb-ended')).toBeNull()
  })

  // What went wrong is not lost for it, and the stick is not taken for one nobody saw.
  it.each([
    ['bad', FAILED],
    ['warn', { ...DONE, failed: 2 } as UsbExportEvent],
  ])('offers the next stick in the menu of an export that ended %s', (tone, event) => {
    const { start, send, plug, heard, onOpen, onExport } = setup()
    start()
    send(event)
    const before = heard()
    plug(STICK)
    expect(screen.getByTestId('usb-ended')).toHaveAttribute('data-tone', tone)
    expect(screen.getByTestId('usb-ended-face')).toHaveAccessibleName(
      `${before[0]} · USB Stick B connected`,
    )
    expect(heard()).toEqual([...before, 'USB Stick B connected'])
    fireEvent.click(screen.getByTestId('usb-ended-face'))
    expect(onOpen).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('usb-menu-export'))
    expect(onExport).toHaveBeenCalledExactlyOnceWith('B')
    fireEvent.click(screen.getByTestId('usb-menu-result'))
    expect(onOpen).toHaveBeenCalledOnce()
  })

  // Left open with nothing in it, it took the next Escape and opened by itself with the next stick.
  it('closes its menu when the stick beside a failed export is pulled out', () => {
    const { start, send, plug } = setup()
    start()
    send(FAILED)
    plug(STICK)
    fireEvent.click(screen.getByTestId('usb-ended-face'))
    expect(screen.getByTestId('usb-ended-menu')).toBeInTheDocument()
    plug()
    plug(STICK)
    expect(screen.queryByTestId('usb-ended-menu')).toBeNull()
  })

  // Two sticks in: which one is ready to go is the news, so it is named and not replaced.
  it('says which stick can be ejected beside the one that was waiting', () => {
    const { start, send, plug, heard } = setup()
    start()
    plug(STICK)
    send(DONE)
    expect(screen.getByTestId('usb-ended')).not.toHaveAttribute('data-tone')
    expect(heard()).toEqual([
      'Done · 12 tracks in 1 min 4 s. You can eject the USB now.',
      'USB Stick B connected',
    ])
    fireEvent.click(screen.getByTestId('usb-ended-face'))
    const menu = screen.getByTestId('usb-ended-menu')
    expect(menu).toHaveTextContent('You can eject Stick A')
    expect(menu).toHaveTextContent('USB Stick B connected')
    plug(STICK, { uuid: 'C', name: 'Stick C' } as UsbVolume)
    expect(screen.queryByTestId('usb-ended')).toBeNull()
  })

  // Beside another stick there is one line for each fact: that most of it went in was cut short,
  // and hid the reason of the amber under it.
  it('says beside another stick only what was left out', () => {
    const { start, send } = setup({ offers: [STICK] })
    start()
    send({ ...DONE, failed: 2 })
    fireEvent.click(screen.getByTestId('usb-ended-face'))
    const menu = screen.getByTestId('usb-ended-menu')
    expect(menu).toHaveTextContent('2 could not be exported')
    expect(menu).not.toHaveTextContent('You can eject the USB now')
  })

  it('says it can be ejected once it is done, and opens the result', () => {
    const { start, send, onOpen, heard } = setup()
    start()
    expect(screen.getByTestId('usb-export-progress')).toBeInTheDocument()
    send(DONE)
    const said = 'Done · 12 tracks in 1 min 4 s. You can eject the USB now.'
    expect(screen.getByTestId('usb-ended-face')).toHaveAccessibleName(said)
    expect(screen.getByTestId('usb-ended')).not.toHaveAttribute('data-tone')
    expect(heard()).toEqual([said])
    fireEvent.click(screen.getByTestId('usb-ended-face'))
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('keeps the keyboard in the pill when the export it was on ends', () => {
    const { start, send } = setup()
    start()
    act(() => screen.getByTestId('usb-export-progress-face').focus())
    send(DONE)
    expect(screen.getByTestId('usb-ended-face')).toHaveFocus()
  })

  // Green for a stick with tracks missing is a surprise at the gig.
  it.each([
    [{ ...DONE, failed: 2 }, '2 could not be exported'],
    [{ ...DONE, syncFiles: false }, 'rekordbox may not recognise its playlists'],
  ])('turns amber when something was left out', (event, said) => {
    const { start, send } = setup()
    start()
    send(event)
    expect(screen.getByTestId('usb-ended')).toHaveAttribute('data-tone', 'warn')
    expect(screen.getByTestId('usb-ended-face')).toHaveAccessibleName(expect.stringContaining(said))
  })

  it('keeps a failure in red until it is closed, or another export starts', () => {
    const { start, send } = setup({ offers: [STICK] })
    start()
    send(FAILED)
    expect(screen.getByTestId('usb-ended')).toHaveAttribute('data-tone', 'bad')
    expect(screen.queryByTestId('usb-connected')).toBeNull()
    fireEvent.click(screen.getByTestId('usb-ended-close'))
    expect(screen.queryByTestId('usb-ended')).toBeNull()
    send(FAILED)
    start()
    expect(screen.queryByTestId('usb-ended')).toBeNull()
  })

  it('says nothing that the open window already says', () => {
    const { start, send, heard } = setup({ hidden: true })
    start()
    send(DONE)
    expect(screen.queryByTestId('usb-ended')).toBeNull()
    expect(heard()).toEqual([])
  })
})
