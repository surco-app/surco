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
      rank,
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

  it('drops ranked paths the collection no longer holds', async () => {
    withRank(vi.fn<Rank>(async () => [{ path: '/m/gone.wav', score: 1 }]))
    const { result } = renderHook(() => useSimilarTracks('/m/seed.wav', COLLECTION, 6), {
      wrapper: wrapper(),
    })
    await waitFor(() => expect(result.current).toEqual([]))
  })
})
