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
  const on = { onOpen: vi.fn(), onExport: vi.fn(), onDismissOffers: vi.fn() }
  const pill = (isHidden: boolean) => (
    <ActionLineContext value={line}>
      <UsbExportPill hidden={isHidden} offers={offers} store={store} {...on} />
    </ActionLineContext>
  )
  const { rerender } = render(pill(hidden))
  const send = (e: UsbExportEvent): void => act(() => store.dispatch(e))
  return {
    ...on,
    show: (isHidden: boolean) => rerender(pill(isHidden)),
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
    const { onExport, onDismissOffers, heard } = setup({ offers: [STICK] })
    expect(screen.getByTestId('usb-connected-face')).toHaveAccessibleName('USB Stick B connected')
    expect(heard()).toEqual(['USB Stick B connected'])
    fireEvent.click(screen.getByTestId('usb-connected-face'))
    fireEvent.click(screen.getByTestId('usb-connected-export'))
    expect(onExport.mock.calls).toEqual([['B'], ['B']])
    fireEvent.click(screen.getByTestId('usb-connected-close'))
    expect(onDismissOffers).toHaveBeenCalledOnce()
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
