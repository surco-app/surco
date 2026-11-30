// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { emptyMetadata } from '../../../shared/metadata'
import type { LibraryHold } from '../../../shared/types'
import type { TrackItem } from '../types'
import { useLibraryHeld } from './useLibraryHeld'

function track(id: string, over: Partial<TrackItem> = {}): TrackItem {
  return {
    id,
    inputPath: `/m/${id}.wav`,
    fileName: `${id}.wav`,
    listLabel: id,
    query: '',
    status: 'idle',
    meta: emptyMetadata(),
    ...over,
  }
}

let focus: ((focused: boolean) => void) | undefined

function setApi(libraryHolds: Api['libraryHolds']): void {
  ;(window as unknown as { api: unknown }).api = {
    libraryHolds,
    onWindowFocus: vi.fn((cb: (focused: boolean) => void) => {
      focus = cb
      return () => {}
    }),
  }
}

afterEach(() => {
  focus = undefined
  vi.restoreAllMocks()
})

const answering = (hold: LibraryHold) =>
  vi.fn<Api['libraryHolds']>(async (paths) => paths.map(() => hold))

describe('useLibraryHeld', () => {
  // Rows that came from a program or Music already say where they belong; only the others
  // need main to read the libraries, and a file with no format of its own never gets the
  // library button anyway.
  it('asks main once for the loaded rows with no provenance', async () => {
    const libraryHolds = answering('listed')
    setApi(libraryHolds)
    const onHolds = vi.fn()
    renderHook(() =>
      useLibraryHeld({
        tracks: [
          track('a'),
          track('b'),
          track('r', { programs: ['rekordbox'] }),
          track('m', { fromAppleMusic: true }),
          track('o', { inputPath: '/m/o.opus' }),
        ],
        askMusic: () => false,
        onHolds,
      }),
    )
    await waitFor(() => expect(onHolds).toHaveBeenCalled())
    expect(libraryHolds).toHaveBeenCalledTimes(1)
    expect(libraryHolds).toHaveBeenCalledWith(['/m/a.wav', '/m/b.wav'], false)
    expect(onHolds.mock.calls[0][0]).toEqual(
      new Map([
        ['/m/a.wav', 'listed'],
        ['/m/b.wav', 'listed'],
      ]),
    )
  })

  // A crate of thousands goes in batches, each its own call, so no one call holds main up.
  it('asks a big crate in batches, every row once', async () => {
    const libraryHolds = answering(false)
    setApi(libraryHolds)
    const tracks = Array.from({ length: 450 }, (_, i) => track(`t${i}`))
    const onHolds = vi.fn()
    renderHook(() => useLibraryHeld({ tracks, askMusic: () => false, onHolds }))
    await waitFor(() => expect(onHolds).toHaveBeenCalledTimes(3))
    const asked = libraryHolds.mock.calls.flatMap(([paths]) => paths)
    expect(asked).toHaveLength(450)
    expect(new Set(asked).size).toBe(450)
  })

  // Rows already answered are not asked again as the list changes around them.
  it('asks only the rows added since', async () => {
    const libraryHolds = answering(false)
    setApi(libraryHolds)
    const onHolds = vi.fn()
    const { rerender } = renderHook(
      ({ tracks }) => useLibraryHeld({ tracks, askMusic: () => false, onHolds }),
      { initialProps: { tracks: [track('a')] } },
    )
    await waitFor(() => expect(onHolds).toHaveBeenCalledTimes(1))
    rerender({ tracks: [track('a', { held: false }), track('b')] })
    await waitFor(() => expect(onHolds).toHaveBeenCalledTimes(2))
    expect(libraryHolds.mock.calls[1][0]).toEqual(['/m/b.wav'])
  })

  // The DJ may have added the file to a program while away: back in Surco, every row is
  // asked again.
  it('asks every row again when the window regains focus', async () => {
    const libraryHolds = answering(false)
    setApi(libraryHolds)
    const onHolds = vi.fn()
    renderHook(() =>
      useLibraryHeld({ tracks: [track('a', { held: false })], askMusic: () => true, onHolds }),
    )
    await waitFor(() => expect(onHolds).toHaveBeenCalledTimes(1))
    act(() => focus?.(false))
    expect(libraryHolds).toHaveBeenCalledTimes(1)
    act(() => focus?.(true))
    await waitFor(() => expect(onHolds).toHaveBeenCalledTimes(2))
    expect(libraryHolds).toHaveBeenLastCalledWith(['/m/a.wav'], true)
  })

  // A failed read leaves the rows loose (main still checks at conversion) and is not retried
  // in a loop: the next focus asks again.
  it('leaves the rows unanswered when main fails, until the next focus', async () => {
    const libraryHolds = vi.fn<Api['libraryHolds']>().mockRejectedValueOnce(new Error('gone'))
    libraryHolds.mockImplementation(async (paths) => paths.map(() => 'listed' as const))
    setApi(libraryHolds)
    const onHolds = vi.fn()
    renderHook(() => useLibraryHeld({ tracks: [track('a')], askMusic: () => false, onHolds }))
    await waitFor(() => expect(libraryHolds).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(libraryHolds).toHaveBeenCalledTimes(1)
    expect(onHolds).not.toHaveBeenCalled()
    act(() => focus?.(true))
    await waitFor(() => expect(onHolds).toHaveBeenCalledTimes(1))
  })
})
