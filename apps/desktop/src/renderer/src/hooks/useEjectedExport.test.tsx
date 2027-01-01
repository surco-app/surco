// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { UsbExportEvent, UsbVolume } from '../../../shared/types'
import { createUsbExportStore } from '../lib/usbExportStore'
import { useEjectedExport } from './useEjectedExport'

afterEach(cleanup)

const stick = (uuid: string) => ({ uuid, name: 'DJ' }) as UsbVolume
const DONE: UsbExportEvent = {
  type: 'finished',
  outcome: 'done',
  tracks: 12,
  failed: 0,
  ms: 64000,
  syncFiles: true,
}

function setup(ended: UsbExportEvent, target: string | null = 'A') {
  const store = createUsbExportStore()
  const hook = renderHook(
    ({ mounted }: { mounted: UsbVolume[] }) =>
      useEjectedExport({ volumes: mounted, lastKey: null }, { current: target }, false, store),
    { initialProps: { mounted: [stick('A'), stick('B')] } },
  )
  act(() => {
    store.dispatch({ type: 'started', tracks: [], targetName: 'DJ', startedAt: 0 })
    store.dispatch(ended)
  })
  return {
    phase: () => store.getState().phase,
    plugged: (...mounted: UsbVolume[]) => hook.rerender({ mounted }),
  }
}

describe('useEjectedExport', () => {
  // «You can eject the USB now» is no longer true of a stick in the pocket.
  it('forgets an export that ended well once its stick is out, and not another of its name', () => {
    const { phase, plugged } = setup(DONE)
    plugged(stick('A'))
    expect(phase()).toBe('done')
    plugged(stick('B'))
    expect(phase()).toBe('idle')
  })

  // The DJ who pulls the stick out still has to know what it lacks.
  it.each<[string, UsbExportEvent]>([
    ['tracks were left out', { ...DONE, failed: 2 }],
    ['rekordbox may not know its playlists', { ...DONE, syncFiles: false }],
    ['it failed', { type: 'finished', outcome: 'error', reason: 'volume-gone' }],
  ])('keeps the result when %s', (_why, ended) => {
    const { phase, plugged } = setup(ended)
    const was = phase()
    plugged()
    expect(phase()).toBe(was)
  })

  it('keeps the result of an export to a folder, which nobody pulls out', () => {
    const { phase, plugged } = setup(DONE, null)
    plugged()
    expect(phase()).toBe('done')
  })
})
