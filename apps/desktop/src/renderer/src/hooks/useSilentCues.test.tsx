// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installApi } from '../test/api'
import { resetSilentCues, useSilentCues } from './useSilentCues'
import { queuedCuesQuery, trackCuesQuery } from './useTrackCues'

const IDS = ['1', '2', '3']
const SEVEN = ['7']
const wrap = (client: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }

afterEach(resetSilentCues)

// The list knows which tracks load the deck on silence without the DJ opening each one, and
// without the list waiting for it: asked in pieces, once per track.
describe('useSilentCues', () => {
  it('tells how long before its music a track holds a cue, and nothing of the others', async () => {
    const silentCues = vi.fn(async (ids: string[]) =>
      Object.fromEntries(ids.filter((id) => id === '2').map((id) => [id, 1500])),
    )
    installApi({ cues: { silentCues } })
    const { result } = renderHook(() => useSilentCues(IDS, 'c'), {
      wrapper: wrap(new QueryClient()),
    })
    expect(result.current('2')).toBeUndefined()
    await waitFor(() => expect(result.current('2')).toBe(1500))
    expect(result.current('1')).toBeUndefined()
    expect(silentCues).toHaveBeenCalledWith(['1', '2', '3'])
  })

  it('asks in pieces and never twice for the same track', async () => {
    const silentCues = vi.fn(async () => ({}))
    installApi({ cues: { silentCues } })
    const ids = Array.from({ length: 450 }, (_, i) => String(i))
    const client = new QueryClient()
    const { rerender } = renderHook(({ list }) => useSilentCues(list, 'c'), {
      wrapper: wrap(client),
      initialProps: { list: ids },
    })
    await waitFor(() => expect(silentCues).toHaveBeenCalledTimes(3))
    rerender({ list: [...ids, 'new'] })
    await waitFor(() => expect(silentCues).toHaveBeenCalledTimes(4))
    expect(silentCues).toHaveBeenLastCalledWith(['new'])
  })

  // A cue moved out of the silence, in Surco or by a save that landed: the row must stop
  // saying so without a restart.
  it('asks again for a track whose cues were read again', async () => {
    let gap: number | undefined = 1500
    const silentCues = vi.fn(
      async (ids: string[]): Promise<Record<string, number>> =>
        gap === undefined ? {} : Object.fromEntries(ids.map((id) => [id, gap as number])),
    )
    installApi({ cues: { silentCues } })
    const client = new QueryClient()
    const { result } = renderHook(() => useSilentCues(SEVEN, 'c'), { wrapper: wrap(client) })
    await waitFor(() => expect(result.current('7')).toBe(1500))
    gap = undefined
    client.setQueryData(trackCuesQuery('7').queryKey, null)
    await client.invalidateQueries({ queryKey: trackCuesQuery('7').queryKey })
    await waitFor(() => expect(result.current('7')).toBeUndefined())
  })

  it('asks again for a track whose queued save changed', async () => {
    let gap: number | undefined = 1500
    installApi({
      cues: {
        silentCues: async (ids): Promise<Record<string, number>> =>
          gap === undefined ? {} : Object.fromEntries(ids.map((id) => [id, gap as number])),
      },
    })
    const client = new QueryClient()
    const { result } = renderHook(() => useSilentCues(SEVEN, 'c'), { wrapper: wrap(client) })
    await waitFor(() => expect(result.current('7')).toBe(1500))
    gap = undefined
    client.setQueryData(queuedCuesQuery('7').queryKey, null)
    await client.invalidateQueries({ queryKey: queuedCuesQuery('7').queryKey })
    await waitFor(() => expect(result.current('7')).toBeUndefined())
  })

  // The same id names another track in another collection.
  it('forgets what it read when the collection changes', async () => {
    const silentCues = vi.fn(async (): Promise<Record<string, number>> => ({ '7': 1500 }))
    installApi({ cues: { silentCues } })
    const client = new QueryClient()
    const { rerender } = renderHook(({ c }) => useSilentCues(SEVEN, c), {
      wrapper: wrap(client),
      initialProps: { c: 'a' },
    })
    await waitFor(() => expect(silentCues).toHaveBeenCalledTimes(1))
    rerender({ c: 'b' })
    await waitFor(() => expect(silentCues).toHaveBeenCalledTimes(2))
  })
})
