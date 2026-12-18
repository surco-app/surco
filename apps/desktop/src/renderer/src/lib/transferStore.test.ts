// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { TransferEvent } from '../../../shared/transferApi'
import { stubApi } from '../test/api'
import { connectTransferFeed, createTransferStore, useTransferState } from './transferStore'

const DONE: TransferEvent = {
  phase: 'done',
  to: 'rekordbox',
  tracks: 3,
  playlists: 1,
  notFound: [],
  unreadable: [],
  refused: [],
  refusedPlaylists: [],
  cannotAdd: {},
  failed: [],
  failedPlaylists: [],
  incompletePlaylists: [],
  warnings: {
    missing: [],
    unreadable: [],
    ambiguous: [],
    noGrid: [],
    unanalysed: [],
    unknownDisk: [],
    networkPath: [],
    readOnlyDisk: [],
    formatRefused: [],
    silentDisk: [],
    unmeasuredFrom: [],
    unmeasuredTo: [],
    calls: 0,
    slots: 0,
    callsIn: [],
    slotsIn: [],
    repeats: 0,
    repeatsIn: [],
  },
}

describe('transferStore', () => {
  // The transfer outlives the modal: En segundo plano closes it and main keeps reporting.
  it('folds the main process events in', () => {
    let emit: (e: TransferEvent) => void = () => {}
    ;(window as unknown as { api: Api }).api = stubApi({
      transfer: {
        ...stubApi().transfer,
        onEvent: (cb) => {
          emit = cb
          return () => {}
        },
      },
    })
    const store = createTransferStore()
    const off = connectTransferFeed(store)
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 3 })
    emit({ phase: 'waiting', to: 'rekordbox', tracks: 3, copied: false })
    expect(store.getState()).toMatchObject({ phase: 'waiting', from: 'traktor', tracks: 3 })
    emit(DONE)
    expect(store.getState()).toMatchObject({ phase: 'done', from: 'traktor', done: DONE })
    off()
  })

  // After a relaunch main carries on a transfer the window never started.
  it('takes the counts from main when the window did not start the transfer', () => {
    const store = createTransferStore()
    store.dispatch({
      phase: 'waiting',
      to: 'rekordbox',
      from: 'traktor',
      tracks: 8012,
      copied: false,
    })
    expect(store.getState()).toMatchObject({
      phase: 'waiting',
      from: 'traktor',
      to: 'rekordbox',
      tracks: 8012,
    })
  })

  // Only the phase matters to the modal's frame; an event that keeps it must not re-render it.
  it('re-renders a subscriber only when its slice changes', () => {
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 3 })
    const renders = vi.fn()
    renderHook(() => {
      renders()
      return useTransferState((s) => s.phase, store)
    })
    const before = renders.mock.calls.length
    act(() => store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 4 }))
    expect(renders.mock.calls.length).toBe(before)
    act(() => store.dispatch({ phase: 'waiting', to: 'rekordbox', tracks: 4, copied: false }))
    expect(renders.mock.calls.length).toBe(before + 1)
  })
})
