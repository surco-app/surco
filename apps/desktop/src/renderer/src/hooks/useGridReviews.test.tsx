// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { type GridReviewEntry, gridReviewKey } from '../../../shared/gridReview'
import type { CollectionSettings } from '../lib/gridCollection'
import { installApi } from '../test/api'
import { useGridReviews } from './useGridReviews'

afterEach(cleanup)

const DB = '/db/master.db'

const ASIDE: GridReviewEntry = {
  collection: DB,
  contentId: '201',
  path: '/m/club.wav',
  label: 'Club Robbers',
  at: 5,
  state: { kind: 'aside', reason: { kind: 'unsaved' } },
}

const storeApi = (over: Partial<Api['gridReviews']>): Api['gridReviews'] => ({
  list: async () => ({ entries: [], accepted: {} }),
  add: async () => true,
  remove: async () => true,
  accept: async () => true,
  replace: async () => true,
  reviewAudio: async () => true,
  onChanged: () => () => {},
  ...over,
})

const hook = (settings: CollectionSettings | undefined) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const hooked = renderHook(({ at }) => useGridReviews(at), {
    wrapper,
    initialProps: { at: settings },
  })
  const read = () => waitFor(() => expect(client.getQueryData(['grid-reviews'])).toBeDefined())
  return { ...hooked, read }
}

describe('useGridReviews', () => {
  // The To review list is memoized on this; a fresh empty value on each render while the
  // store is still being read would rebuild it on every render.
  it('hands back the same empty reviews on every render until the store is read', () => {
    installApi({ gridReviews: storeApi({ list: () => new Promise(() => {}) }) })
    const { result, rerender } = hook({ rekordboxDbPath: DB })
    const first = result.current
    rerender({ at: { rekordboxDbPath: DB } })
    expect(first).toEqual({ entries: [], accepted: new Map() })
    expect(result.current).toBe(first)
  })

  it('reads the store again when the main process changes it, so a grid put back leaves To review', async () => {
    let changed = () => {}
    const list = vi
      .fn<Api['gridReviews']['list']>()
      .mockResolvedValueOnce({ entries: [ASIDE], accepted: {} })
      .mockResolvedValueOnce({
        entries: [],
        accepted: { [gridReviewKey({ collection: DB, contentId: '201' })]: 'g1' },
      })
    installApi({
      gridReviews: storeApi({
        list,
        onChanged: (cb) => {
          changed = cb
          return () => {}
        },
      }),
    })
    const { result } = hook({ rekordboxDbPath: DB })
    await waitFor(() => expect(result.current.entries).toEqual([ASIDE]))
    act(() => changed())
    await waitFor(() =>
      expect(result.current).toEqual({ entries: [], accepted: new Map([['201', 'g1']]) }),
    )
  })

  // Another rekordbox database gives the same ids to other tracks: what Surco did to a
  // track of the one open before must not be told of the one that has its id now.
  it('hands back only the reviews of the collection open now, and follows a change of it', async () => {
    installApi({
      gridReviews: storeApi({
        list: async () => ({
          entries: [ASIDE],
          accepted: { [gridReviewKey({ collection: DB, contentId: '9' })]: 'g9' },
        }),
      }),
    })
    const { result, rerender } = hook({ rekordboxDbPath: DB })
    await waitFor(() =>
      expect(result.current).toEqual({ entries: [ASIDE], accepted: new Map([['9', 'g9']]) }),
    )
    rerender({ at: { rekordboxDbPath: '/db/other/master.db' } })
    expect(result.current).toEqual({ entries: [], accepted: new Map() })
  })

  // Until the settings are read nobody knows which collection is open: a track of the
  // default database would show for a moment under a database chosen in Settings.
  it('hands back nothing while the settings are not known', async () => {
    const inDefault = { ...ASIDE, collection: '' }
    installApi({
      gridReviews: storeApi({ list: async () => ({ entries: [inDefault], accepted: {} }) }),
    })
    const { result, rerender, read } = hook(undefined)
    await read()
    expect(result.current.entries).toEqual([])
    rerender({ at: {} })
    expect(result.current.entries).toEqual([inDefault])
  })

  // The main process hands each entry under the name Settings gives its collection now, and
  // the found rekordbox collection has two: read once and never again, everything reviewed
  // there vanished when the DJ chose that very file in Settings.
  it('reads the store again when the place of a collection changes in Settings', async () => {
    let named = ''
    installApi({
      gridReviews: storeApi({
        list: async () => ({ entries: [{ ...ASIDE, collection: named }], accepted: {} }),
      }),
    })
    const { result, rerender } = hook({})
    await waitFor(() => expect(result.current.entries).toHaveLength(1))
    named = DB
    rerender({ at: { rekordboxDbPath: DB } })
    await waitFor(() => expect(result.current.entries.map((e) => e.collection)).toEqual([DB]))
  })
})
