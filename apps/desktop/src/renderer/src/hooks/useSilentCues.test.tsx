// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installApi } from '../test/api'
import { resetSilentCues, useSilentCues } from './useSilentCues'
import { trackCuesQuery } from './useTrackCues'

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
    const { result } = renderHook(() => useSilentCues(['1', '2', '3']), {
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
    const { rerender } = renderHook(({ list }) => useSilentCues(list), {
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
    const { result } = renderHook(() => useSilentCues(['7']), { wrapper: wrap(client) })
    await waitFor(() => expect(result.current('7')).toBe(1500))
    gap = undefined
    client.setQueryData(trackCuesQuery('7').queryKey, null)
    await client.invalidateQueries({ queryKey: trackCuesQuery('7').queryKey })
    await waitFor(() => expect(result.current('7')).toBeUndefined())
  })
})
