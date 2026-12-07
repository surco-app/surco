// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CollectionTrack } from '../../../shared/types'
import { createQueryClient } from '../lib/queryClient'
import { installApi } from '../test/api'
import { useSimilarTracks } from './useSimilarTracks'

const COLLECTION: CollectionTrack[] = [
  { contentId: '1', path: '/m/seed.wav', title: 'Seed', artist: 'A' },
  { contentId: '2', path: '/m/near.wav', title: 'Near', artist: 'B' },
  { contentId: '3', path: null, title: 'Streamed', artist: 'C' },
  { contentId: '4', path: '/m/far.wav', title: 'Far', artist: 'D' },
]

function wrapper(): ({ children }: { children: React.ReactNode }) => React.JSX.Element {
  const client = createQueryClient()
  return ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

afterEach(() => vi.restoreAllMocks())

type Rank = (
  seed: string,
  paths: string[],
  limit: number,
) => Promise<{ path: string; score: number }[]>

function withRank(rank: Rank): void {
  installApi({
    similar: {
      status: async () => ({ state: 'ready' }),
      onStatus: () => () => {},
      enable: async () => ({ state: 'off' as const }),
      disable: async () => {},
      compute: async () => false,
      missing: async () => [],
      heard: async () => 0,
      rank,
      fit: async () => ({ seedVocal: null, rows: [] }),
    },
  })
}

describe('useSimilarTracks', () => {
  it('ranks only tracks that have a file and hands back the collection rows in rank order', async () => {
    const rank = vi.fn<Rank>(async () => [
      { path: '/m/far.wav', score: 0.9 },
      { path: '/m/near.wav', score: 0.5 },
    ])
    withRank(rank)
    const { result } = renderHook(() => useSimilarTracks('/m/seed.wav', COLLECTION, 6), {
      wrapper: wrapper(),
    })
    await waitFor(() => expect(result.current?.map((t) => t.title)).toEqual(['Far', 'Near']))
    expect(rank).toHaveBeenCalledWith(
      '/m/seed.wav',
      ['/m/seed.wav', '/m/near.wav', '/m/far.wav'],
      6,
    )
  })

  // A list waiting on a ranking that never comes stays in its skeleton for good: a failed one
  // answers with no tracks, and the rest of the view shows.
  it('answers with no tracks when the ranking fails', async () => {
    withRank(vi.fn<Rank>(async () => Promise.reject(new Error('engine'))))
    const { result } = renderHook(() => useSimilarTracks('/m/seed.wav', COLLECTION, 6), {
      wrapper: wrapper(),
    })
    await waitFor(() => expect(result.current).toEqual([]), { timeout: 5000 })
  })

  it('stays idle without a seed or a collection, so a closed or off feature costs no ranking', () => {
    const rank = vi.fn<Rank>(async () => [])
    withRank(rank)
    const none = renderHook(() => useSimilarTracks(undefined, COLLECTION, 6), {
      wrapper: wrapper(),
    })
    const empty = renderHook(() => useSimilarTracks('/m/seed.wav', undefined, 6), {
      wrapper: wrapper(),
    })
    expect(none.result.current).toBeUndefined()
    expect(empty.result.current).toBeUndefined()
    expect(rank).not.toHaveBeenCalled()
  })

  // Every read of the collection reaches this hook while the feature is off or no track is
  // open; walking ten thousand rows then is wasted work.
  it('does not walk the collection without a seed', () => {
    withRank(vi.fn<Rank>(async () => []))
    let reads = 0
    const watched = new Proxy(COLLECTION, {
      get(target, key, receiver) {
        reads++
        return Reflect.get(target, key, receiver)
      },
    })
    renderHook(() => useSimilarTracks(undefined, watched, 6), { wrapper: wrapper() })
    expect(reads).toBe(0)
  })

  it('drops ranked paths the collection no longer holds', async () => {
    withRank(vi.fn<Rank>(async () => [{ path: '/m/gone.wav', score: 1 }]))
    const { result } = renderHook(() => useSimilarTracks('/m/seed.wav', COLLECTION, 6), {
      wrapper: wrapper(),
    })
    await waitFor(() => expect(result.current).toEqual([]))
  })

  // «Hacer matching» pairs the row's contentId: a row kept from a collection read before a
  // retitle, or from another tab's collection of the same size, pairs the wrong entry.
  it('hands back the rows of the collection now open, not those of an earlier read', async () => {
    withRank(vi.fn<Rank>(async () => [{ path: '/m/near.wav', score: 0.5 }]))
    const { result, rerender } = renderHook(
      ({ rows }) => useSimilarTracks('/m/seed.wav', rows, 6),
      { wrapper: wrapper(), initialProps: { rows: COLLECTION } },
    )
    await waitFor(() => expect(result.current?.map((t) => t.title)).toEqual(['Near']))

    const reread = COLLECTION.map((t) => ({
      ...t,
      contentId: `rb:${t.contentId}`,
      title: `${t.title}!`,
    }))
    rerender({ rows: reread })

    await waitFor(() => expect(result.current?.map((t) => t.contentId)).toEqual(['rb:2']))
    expect(result.current?.[0]?.title).toBe('Near!')
  })

  it('ranks again when a collection of the same size holds other files', async () => {
    const rank = vi.fn<Rank>(async () => [])
    withRank(rank)
    const { rerender } = renderHook(({ rows }) => useSimilarTracks('/m/seed.wav', rows, 6), {
      wrapper: wrapper(),
      initialProps: { rows: COLLECTION },
    })
    await waitFor(() => expect(rank).toHaveBeenCalledTimes(1))

    rerender({ rows: COLLECTION.map((t) => ({ ...t, path: t.path && `/other${t.path}` })) })

    await waitFor(() => expect(rank).toHaveBeenCalledTimes(2))
    expect(rank).toHaveBeenLastCalledWith(
      '/m/seed.wav',
      expect.arrayContaining(['/other/m/far.wav']),
      6,
    )
  })

  // Asking for one more per partner keeps the rows on screen until the answer lands; a track
  // opened after another never shows the first one's sound-alikes as its own.
  it('keeps the rows while a longer ranking of the same seed loads, never across seeds', async () => {
    withRank(vi.fn<Rank>(async () => [{ path: '/m/near.wav', score: 0.9 }]))
    const { result, rerender } = renderHook(
      ({ seed, limit }) => useSimilarTracks(seed, COLLECTION, limit),
      { wrapper: wrapper(), initialProps: { seed: '/m/seed.wav', limit: 6 } },
    )
    await waitFor(() => expect(result.current?.map((t) => t.title)).toEqual(['Near']))
    withRank(vi.fn<Rank>(() => new Promise(() => {})))

    rerender({ seed: '/m/seed.wav', limit: 7 })
    expect(result.current?.map((t) => t.title)).toEqual(['Near'])

    rerender({ seed: '/m/far.wav', limit: 7 })
    expect(result.current).toBeUndefined()
  })

  // A shorter ranking asked for (a partner unpaired frees one place fewer) never shows more
  // rows than it asked for while it loads.
  it('trims the rows it keeps to a shorter ranking while that one loads', async () => {
    withRank(
      vi.fn<Rank>(async () => [
        { path: '/m/near.wav', score: 0.9 },
        { path: '/m/far.wav', score: 0.5 },
      ]),
    )
    const { result, rerender } = renderHook(
      ({ limit }) => useSimilarTracks('/m/seed.wav', COLLECTION, limit),
      { wrapper: wrapper(), initialProps: { limit: 2 } },
    )
    await waitFor(() => expect(result.current?.map((t) => t.title)).toEqual(['Near', 'Far']))
    withRank(vi.fn<Rank>(() => new Promise(() => {})))

    rerender({ limit: 1 })
    expect(result.current?.map((t) => t.title)).toEqual(['Near'])
  })
})
