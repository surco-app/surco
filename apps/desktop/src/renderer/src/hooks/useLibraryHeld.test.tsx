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

function setApi(
  libraryHolds: Api['libraryHolds'],
  libraryStamp: Api['libraryStamp'] = vi.fn(async () => 'stamp-1'),
): void {
  ;(window as unknown as { api: unknown }).api = {
    libraryHolds,
    libraryStamp,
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

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)))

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
        askMusic: false,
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
    renderHook(() => useLibraryHeld({ tracks, askMusic: false, onHolds }))
    await waitFor(() => expect(onHolds).toHaveBeenCalledTimes(3))
    const asked = libraryHolds.mock.calls.flatMap(([paths]) => paths)
    expect(asked).toHaveLength(450)
    expect(new Set(asked).size).toBe(450)
  })

  // The libraries are stamped once, before the first batch: a program that changed while
  // later batches were answered would otherwise move the stamp under rows answered earlier,
  // and the next focus would find it unchanged and never ask those rows again.
  it('stamps the libraries once for a sweep and asks again when they moved since', async () => {
    const libraryHolds = answering(false)
    const libraryStamp = vi
      .fn<Api['libraryStamp']>()
      .mockResolvedValueOnce('stamp-1')
      .mockResolvedValue('stamp-2')
    setApi(libraryHolds, libraryStamp)
    const tracks = Array.from({ length: 450 }, (_, i) => track(`t${i}`))
    const onHolds = vi.fn()
    renderHook(() => useLibraryHeld({ tracks, askMusic: false, onHolds }))
    await waitFor(() => expect(onHolds).toHaveBeenCalledTimes(3))
    expect(libraryStamp).toHaveBeenCalledTimes(1)
    act(() => focus?.(true))
    await waitFor(() => expect(libraryHolds).toHaveBeenCalledTimes(6))
  })

  // The open row is the one the DJ may press next: its answer comes first, wherever it sits.
  it('asks the open row in the first batch, wherever it sits in the list', async () => {
    const libraryHolds = answering(false)
    setApi(libraryHolds)
    const tracks = Array.from({ length: 450 }, (_, i) => track(`t${i}`))
    renderHook(() =>
      useLibraryHeld({ tracks, askMusic: false, first: '/m/t420.wav', onHolds: vi.fn() }),
    )
    await waitFor(() => expect(libraryHolds).toHaveBeenCalled())
    expect(libraryHolds.mock.calls[0][0][0]).toBe('/m/t420.wav')
  })

  // Rows already answered are not asked again as the list changes around them.
  it('asks only the rows added since', async () => {
    const libraryHolds = answering(false)
    setApi(libraryHolds)
    const onHolds = vi.fn()
    const { rerender } = renderHook(
      ({ tracks }) => useLibraryHeld({ tracks, askMusic: false, onHolds }),
      { initialProps: { tracks: [track('a')] } },
    )
    await waitFor(() => expect(onHolds).toHaveBeenCalledTimes(1))
    rerender({ tracks: [track('a', { held: false }), track('b')] })
    await waitFor(() => expect(onHolds).toHaveBeenCalledTimes(2))
    expect(libraryHolds.mock.calls[1][0]).toEqual(['/m/b.wav'])
  })

  // A row removed and dropped in again may have joined a program meanwhile: remembered as
  // asked, it kept the loose button for good.
  it('asks again for a row removed and added back', async () => {
    const libraryHolds = answering(false)
    setApi(libraryHolds)
    const onHolds = vi.fn()
    const { rerender } = renderHook(
      ({ tracks }) => useLibraryHeld({ tracks, askMusic: false, onHolds }),
      { initialProps: { tracks: [track('a'), track('b')] } },
    )
    await waitFor(() => expect(libraryHolds).toHaveBeenCalledTimes(1))
    rerender({ tracks: [track('b', { held: false })] })
    await settle()
    rerender({ tracks: [track('b', { held: false }), track('a')] })
    await waitFor(() => expect(libraryHolds).toHaveBeenCalledTimes(2))
    expect(libraryHolds.mock.calls[1][0]).toEqual(['/m/a.wav'])
  })

  // A sweep started by new rows takes a fresh stamp. Kept as the answered stamp while it asked
  // only the new rows, a library changed meanwhile was never asked about for the older ones.
  it('asks every row when a sweep finds the libraries changed since the last one', async () => {
    const libraryHolds = answering(false)
    const libraryStamp = vi
      .fn<Api['libraryStamp']>()
      .mockResolvedValueOnce('stamp-1')
      .mockResolvedValue('stamp-2')
    setApi(libraryHolds, libraryStamp)
    const { rerender } = renderHook(
      ({ tracks }) => useLibraryHeld({ tracks, askMusic: false, onHolds: vi.fn() }),
      { initialProps: { tracks: [track('a')] } },
    )
    await waitFor(() => expect(libraryHolds).toHaveBeenCalledTimes(1))
    rerender({ tracks: [track('a', { held: false }), track('b')] })
    await waitFor(() =>
      expect(libraryHolds.mock.calls.flatMap(([paths]) => paths)).toEqual(
        expect.arrayContaining(['/m/a.wav', '/m/b.wav']),
      ),
    )
    await settle()
    const asked = libraryHolds.mock.calls.slice(1).flatMap(([paths]) => paths)
    expect(asked.sort()).toEqual(['/m/a.wav', '/m/b.wav'])
  })

  // A conversion ticks its row's stage many times a second; none of that is a new row.
  it('asks nothing while only the state of the rows changes', async () => {
    const libraryHolds = answering(false)
    const libraryStamp = vi.fn<Api['libraryStamp']>(async () => 'stamp-1')
    setApi(libraryHolds, libraryStamp)
    const { rerender } = renderHook(
      ({ tracks }) => useLibraryHeld({ tracks, askMusic: false, onHolds: vi.fn() }),
      { initialProps: { tracks: [track('a')] } },
    )
    await waitFor(() => expect(libraryHolds).toHaveBeenCalledTimes(1))
    const stamps = libraryStamp.mock.calls.length
    for (const stage of ['converting', 'tags', 'cover'] as const)
      rerender({ tracks: [track('a', { status: 'processing', stage })] })
    await settle()
    expect(libraryHolds).toHaveBeenCalledTimes(1)
    expect(libraryStamp).toHaveBeenCalledTimes(stamps)
  })

  // Back in the window, the rows are asked again only when a library changed meanwhile:
  // asking a whole crate on every focus read every library for nothing.
  it('asks nothing again on a focus while the libraries are unchanged', async () => {
    const libraryHolds = answering(false)
    setApi(libraryHolds)
    renderHook(() => useLibraryHeld({ tracks: [track('a')], askMusic: false, onHolds: vi.fn() }))
    await waitFor(() => expect(libraryHolds).toHaveBeenCalledTimes(1))
    act(() => focus?.(true))
    await settle()
    expect(libraryHolds).toHaveBeenCalledTimes(1)
  })

  // The DJ may have added the file to a program while away.
  it('asks every row again on a focus once a library changed', async () => {
    const libraryHolds = answering(false)
    const libraryStamp = vi
      .fn<Api['libraryStamp']>()
      .mockResolvedValueOnce('stamp-1')
      .mockResolvedValue('stamp-2')
    setApi(libraryHolds, libraryStamp)
    const onHolds = vi.fn()
    renderHook(() =>
      useLibraryHeld({ tracks: [track('a', { held: false })], askMusic: true, onHolds }),
    )
    await waitFor(() => expect(onHolds).toHaveBeenCalledTimes(1))
    act(() => focus?.(false))
    expect(libraryHolds).toHaveBeenCalledTimes(1)
    act(() => focus?.(true))
    await waitFor(() => expect(onHolds).toHaveBeenCalledTimes(2))
    expect(libraryHolds).toHaveBeenLastCalledWith(['/m/a.wav'], true)
  })

  // Music joins the question once it is turned on in Settings, so every row is asked again.
  it('asks every row again when Music joins or leaves the question', async () => {
    const libraryHolds = answering(false)
    setApi(libraryHolds)
    const { rerender } = renderHook(
      ({ askMusic }) => useLibraryHeld({ tracks: [track('a')], askMusic, onHolds: vi.fn() }),
      { initialProps: { askMusic: false } },
    )
    await waitFor(() => expect(libraryHolds).toHaveBeenCalledTimes(1))
    rerender({ askMusic: true })
    await waitFor(() => expect(libraryHolds).toHaveBeenCalledTimes(2))
    expect(libraryHolds).toHaveBeenLastCalledWith(['/m/a.wav'], true)
  })

  // Surco's own export may have put the files in a program the DJ then imports from.
  it('asks again for the paths it is told to', async () => {
    const libraryHolds = answering(false)
    setApi(libraryHolds)
    const { result } = renderHook(() =>
      useLibraryHeld({ tracks: [track('a'), track('b')], askMusic: false, onHolds: vi.fn() }),
    )
    await waitFor(() => expect(libraryHolds).toHaveBeenCalledTimes(1))
    act(() => result.current.reask(['/m/b.wav']))
    await waitFor(() => expect(libraryHolds).toHaveBeenCalledTimes(2))
    expect(libraryHolds).toHaveBeenLastCalledWith(['/m/b.wav'], false)
  })

  // A failed read leaves the rows loose (main still checks at conversion) and is not retried
  // in a loop: the next focus asks again.
  it('leaves the rows unanswered when main fails, until the next focus', async () => {
    const libraryHolds = vi.fn<Api['libraryHolds']>().mockRejectedValueOnce(new Error('gone'))
    libraryHolds.mockImplementation(async (paths) => paths.map(() => 'listed' as const))
    setApi(libraryHolds)
    const onHolds = vi.fn()
    renderHook(() => useLibraryHeld({ tracks: [track('a')], askMusic: false, onHolds }))
    await waitFor(() => expect(libraryHolds).toHaveBeenCalledTimes(1))
    await settle()
    expect(libraryHolds).toHaveBeenCalledTimes(1)
    expect(onHolds).not.toHaveBeenCalled()
    act(() => focus?.(true))
    await waitFor(() => expect(onHolds).toHaveBeenCalledTimes(1))
  })
})
