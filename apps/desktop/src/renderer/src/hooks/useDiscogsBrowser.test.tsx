// @vitest-environment jsdom
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { SearchProviderId, SearchResult, TrackMetadata } from '../../../shared/types'
import { createQueryClient } from '../lib/queryClient'
import type { TrackItem } from '../types'
import { RATE_LIMIT_WAITS_MS, SEARCH_HOLD_MS, useDiscogsBrowser } from './useDiscogsBrowser'

const searchResult = {
  provider: 'discogs' as const,
  id: 1,
  title: 'Some Album',
  cover_image: 'cover.jpg',
}
const release = {
  provider: 'discogs' as const,
  id: 1,
  title: 'Some Album',
  artists: [{ name: 'The Artist' }],
  tracklist: [
    { position: 'A1', title: 'Track One', duration: '3:21' },
    { position: 'A2', title: 'Track Two', duration: '7:45' },
  ],
}

function setApi(over: Record<string, unknown> = {}): void {
  ;(window as unknown as { api: unknown }).api = {
    platform: 'win32',
    search: vi.fn().mockResolvedValue([searchResult]),
    getRelease: vi.fn<Api['getRelease']>().mockResolvedValue(release),
    ...over,
  }
}

function item(
  over: {
    query?: string
    title?: string
    artist?: string
    discogsReleaseId?: string
    loadingMeta?: boolean
    queryTyped?: boolean
  } = {},
): TrackItem {
  const meta = {
    title: over.title ?? '',
    artist: over.artist,
    discogsReleaseId: over.discogsReleaseId,
  } as TrackMetadata
  return {
    id: 'a',
    inputPath: '/m/a.wav',
    fileName: 'a.wav',
    listLabel: over.title ?? 'a.wav',
    query: over.query ?? '',
    meta,
    status: 'idle',
    loadingMeta: over.loadingMeta,
    queryTyped: over.queryTyped,
  }
}

const tr = (k: string): string => k

function wrapper(): ({ children }: { children: React.ReactNode }) => React.JSX.Element {
  const client = createQueryClient()
  return ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

// Unmount the hooks too: a mounted browser keeps a 500ms debounce timer armed, and
// one left over from the file's last test fires after the environment is torn down.
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('useDiscogsBrowser', () => {
  // With more than one source enabled the list must show hits from all of them, so the
  // user sees Bandcamp-only releases alongside Discogs ones in a single ranked list.
  it('merges results from every enabled provider', async () => {
    const bcResult = {
      provider: 'bandcamp' as const,
      id: 9,
      title: 'BC Album',
      releaseUrl: 'https://x.bc/a',
    }
    setApi({
      search: vi.fn(async (_q: string, provider?: string) =>
        provider === 'bandcamp' ? [bcResult] : [searchResult],
      ),
    })
    const { result } = renderHook(
      () =>
        useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, ['discogs', 'bandcamp']),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(2))
    expect(result.current.results.map((r) => r.provider).sort()).toEqual(['bandcamp', 'discogs'])
  })

  // A broad query can return dozens of rows — a wall of noise. The displayed list is capped,
  // and the source filter counts what the list shows: "MusicBrainz (51)" over five rows
  // promised results the user could never reach (reported 28/09 with a cap of 5).
  it('caps the displayed list and counts only the rows it shows', async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      provider: 'discogs' as const,
      id: i + 1,
      title: `Some Album ${i}`,
    }))
    setApi({ search: vi.fn().mockResolvedValue(many) })
    const { result } = renderHook(() => useDiscogsBrowser(item({ query: 'some album' }), tr), {
      wrapper: wrapper(),
    })
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results.length).toBeGreaterThan(0))
    expect(result.current.results).toHaveLength(25)
    expect(result.current.providerCounts).toEqual([{ provider: 'discogs', count: 25 }])
  })

  // The cap must apply per provider, not to the merged list: Discogs is ranked ahead of
  // Bandcamp, so a single slice over the merge would let a wall of Discogs hits push every
  // Bandcamp row past the cap — and the source chip would advertise "Bandcamp (n)" for rows
  // the "all" view never shows. Each provider keeps up to the cap, so Bandcamp stays visible.
  it('caps each provider so a Discogs-heavy result set never buries Bandcamp', async () => {
    const discogsMany = Array.from({ length: 40 }, (_, i) => ({
      provider: 'discogs' as const,
      id: i + 1,
      title: `Some Album ${i}`,
    }))
    const bcResult = {
      provider: 'bandcamp' as const,
      id: 999,
      title: 'Some Album BC',
      releaseUrl: 'https://x.bc/a',
    }
    setApi({
      search: vi.fn(async (_q: string, provider?: string) =>
        provider === 'bandcamp' ? [bcResult] : discogsMany,
      ),
    })
    const { result } = renderHook(
      () =>
        useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, ['discogs', 'bandcamp']),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results.length).toBeGreaterThan(0))
    // Discogs capped to 25, Bandcamp's lone row still present — not slid off the end.
    expect(result.current.results.filter((r) => r.provider === 'discogs')).toHaveLength(25)
    expect(result.current.results.some((r) => r.provider === 'bandcamp')).toBe(true)
  })

  // The cap is the user's Settings → Sources "Maximum results" choice, threaded in so a DJ
  // who wants a tighter list (less compilation/reissue noise) gets exactly that.
  it('caps the displayed list to the configured maximum', async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      provider: 'discogs' as const,
      id: i + 1,
      title: `Some Album ${i}`,
    }))
    setApi({ search: vi.fn().mockResolvedValue(many) })
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, ['discogs'], 10),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results.length).toBeGreaterThan(0))
    expect(result.current.results).toHaveLength(10)
    expect(result.current.providerCounts).toEqual([{ provider: 'discogs', count: 10 }])
  })

  // The catalog menu counts what each source brought back, so the user sees where the rows
  // came from before narrowing the search to one of them.
  it('counts the merged results per provider', async () => {
    const bcResult = {
      provider: 'bandcamp' as const,
      id: 9,
      title: 'BC Album',
      releaseUrl: 'https://x.bc/a',
    }
    setApi({
      search: vi.fn(async (_q: string, provider?: string) =>
        provider === 'bandcamp' ? [bcResult] : [searchResult],
      ),
    })
    const { result } = renderHook(
      () =>
        useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, ['discogs', 'bandcamp']),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(2))
    expect(result.current.providerCounts).toEqual([
      { provider: 'discogs', count: 1 },
      { provider: 'bandcamp', count: 1 },
    ])
  })

  // Turning a catalog off in the column's menu takes its rows away at once. The others
  // already answered: asking them again would only make the user wait for the same rows.
  it('drops a catalog turned off without searching the others again', async () => {
    const bcResult = {
      provider: 'bandcamp' as const,
      id: 9,
      title: 'BC Album',
      releaseUrl: 'https://x.bc/a',
    }
    const search = vi.fn(async (_q: string, provider?: string) =>
      provider === 'bandcamp' ? [bcResult] : [searchResult],
    )
    setApi({ search })
    const both: SearchProviderId[] = ['discogs', 'bandcamp']
    const discogsOnly: SearchProviderId[] = ['discogs']
    const { result, rerender } = renderHook(
      ({ providers }) => useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, providers),
      { wrapper: wrapper(), initialProps: { providers: both } },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(2))
    const asked = search.mock.calls.length

    rerender({ providers: discogsOnly })
    expect(result.current.results.map((r) => r.provider)).toEqual(['discogs'])
    expect(result.current.providerCounts).toEqual([{ provider: 'discogs', count: 1 }])
    expect(search).toHaveBeenCalledTimes(asked)
  })

  // Turning a catalog off is turning its rows away, the best match included: left pinned
  // and open, it could still be applied from a catalog the user just excluded.
  it('lets go of the best match and the open row of a catalog turned off', async () => {
    const bcResult = {
      provider: 'bandcamp' as const,
      id: 9,
      title: 'BC Album',
      releaseUrl: 'https://x.bc/a',
    }
    setApi({
      search: vi.fn(async (_q: string, provider?: string) =>
        provider === 'bandcamp' ? [bcResult] : [searchResult],
      ),
    })
    const both: SearchProviderId[] = ['discogs', 'bandcamp']
    const bandcampOnly: SearchProviderId[] = ['bandcamp']
    const { result, rerender } = renderHook(
      ({ providers }) =>
        useDiscogsBrowser(
          item({ query: 'some album', title: 'Track One' }),
          tr,
          undefined,
          providers,
        ),
      { wrapper: wrapper(), initialProps: { providers: both } },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:1'))
    expect(result.current.openKey).toBe('discogs:1')

    rerender({ providers: bandcampOnly })
    expect(result.current.suggestedKey).toBeNull()
    expect(result.current.openKey).toBeNull()
    expect(result.current.results.map((r) => r.provider)).toEqual(['bandcamp'])
  })

  // Ticking a catalog back on is asking for its rows. Held behind the "more" button like a
  // slow answer, the tick looked like it had done nothing.
  it('brings the rows of a catalog ticked on straight into the list', async () => {
    const bcResult = {
      provider: 'bandcamp' as const,
      id: 9,
      title: 'BC Album',
      releaseUrl: 'https://x.bc/a',
    }
    setApi({
      search: vi.fn(async (_q: string, provider?: string) =>
        provider === 'bandcamp' ? [bcResult] : [searchResult],
      ),
    })
    const both: SearchProviderId[] = ['discogs', 'bandcamp']
    const discogsOnly: SearchProviderId[] = ['discogs']
    const { result, rerender } = renderHook(
      ({ providers }) => useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, providers),
      { wrapper: wrapper(), initialProps: { providers: discogsOnly } },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(1))

    rerender({ providers: both })
    await waitFor(() =>
      expect(result.current.results.map((r) => r.provider).sort()).toEqual(['bandcamp', 'discogs']),
    )
    expect(result.current.held.count).toBe(0)
  })

  // The search box's whole job: commit the query and surface the matching releases.
  it('returns the search results once a search is run', async () => {
    setApi()
    const { result } = renderHook(() => useDiscogsBrowser(item({ query: 'some album' }), tr), {
      wrapper: wrapper(),
    })
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(1))
    expect(result.current.results[0].id).toBe(1)
  })

  // A DJ who folds the results column away is browsing a crate for cues and waveforms, not
  // tagging: every track switch would otherwise spend a catalog request (and rate-limit
  // budget) on a list nobody sees. Unfolding has to search the track on screen right away.
  it('searches nothing while the results column is folded and catches up when it unfolds', async () => {
    setApi()
    const { result, rerender } = renderHook(
      ({ active }) =>
        useDiscogsBrowser(
          item({ query: 'some album' }),
          tr,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          active,
        ),
      { wrapper: wrapper(), initialProps: { active: false } },
    )
    act(() => result.current.doSearch())
    await new Promise((r) => setTimeout(r, 20))
    expect(window.api.search).not.toHaveBeenCalled()

    rerender({ active: true })
    await waitFor(() => expect(result.current.results).toHaveLength(1))
    expect(window.api.search).toHaveBeenCalledWith(
      'some album',
      'discogs',
      'high',
      expect.anything(),
      false,
    )
  })

  // A track already matched opens its release by id; folded, even that request waits.
  it('leaves a stored release id unloaded while the results column is folded', async () => {
    setApi()
    renderHook(
      () =>
        useDiscogsBrowser(
          item({ discogsReleaseId: '1' }),
          tr,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          false,
        ),
      { wrapper: wrapper() },
    )
    await new Promise((r) => setTimeout(r, 20))
    expect(window.api.getRelease).not.toHaveBeenCalled()
  })

  // A click expands a result; clicking the open one collapses it. This is the toggle
  // the results list relies on, and browsing must never apply anything on its own.
  it('opens a release on preview and closes it when previewed again', async () => {
    setApi()
    const { result } = renderHook(() => useDiscogsBrowser(item({ query: 'some album' }), tr), {
      wrapper: wrapper(),
    })
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(1))
    act(() => result.current.previewRelease(searchResult))
    await waitFor(() => expect(result.current.release?.id).toBe(1))
    act(() => result.current.previewRelease(searchResult))
    await waitFor(() => expect(result.current.release).toBeNull())
  })

  // The open release feeds both the tracklist the panel shows and what a click writes, so
  // reading a label page against the file's artist here keeps the two saying the same:
  // the bare title, the file's act, and the label in the label field.
  it('opens a label page release read against the file artist', async () => {
    const labelResult = { provider: 'bandcamp' as const, id: 7, title: 'Song (Original mix)' }
    setApi({
      search: vi.fn().mockResolvedValue([labelResult]),
      getRelease: vi.fn<Api['getRelease']>().mockResolvedValue({
        provider: 'bandcamp',
        id: 7,
        title: 'Da Crew - Song (Original mix)',
        artists: [{ name: 'Label Traxx' }],
        tracklist: [{ position: '1', title: 'Da Crew - Song (Original mix)' }],
      }),
    })
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: 'da crew song', artist: 'Da Crew' }), tr),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(1))
    act(() => result.current.previewRelease(labelResult))
    await waitFor(() => expect(result.current.release?.id).toBe(7))
    expect(result.current.release).toMatchObject({
      title: 'Song (Original mix)',
      artists: [{ name: 'Da Crew' }],
      labels: [{ name: 'Label Traxx', catno: '' }],
      tracklist: [{ title: 'Song (Original mix)', artists: [{ name: 'Da Crew' }] }],
    })
  })

  // The open release's identity is what the album grid keys its hand corrections on, so an
  // Artist edit that does not change the reading must hand back the very same release.
  it('keeps the read release while an Artist edit leaves the reading unchanged', async () => {
    const labelResult = { provider: 'bandcamp' as const, id: 7, title: 'Song (Original mix)' }
    setApi({
      search: vi.fn().mockResolvedValue([labelResult]),
      getRelease: vi.fn<Api['getRelease']>().mockResolvedValue({
        provider: 'bandcamp',
        id: 7,
        title: 'Da Crew - Song (Original mix)',
        artists: [{ name: 'Label Traxx' }],
        tracklist: [{ position: '1', title: 'Da Crew - Song (Original mix)' }],
      }),
    })
    const { result, rerender } = renderHook(
      ({ artist }) => useDiscogsBrowser(item({ query: 'da crew song', artist }), tr),
      { wrapper: wrapper(), initialProps: { artist: 'Da Crew' } },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(1))
    act(() => result.current.previewRelease(labelResult))
    await waitFor(() => expect(result.current.release?.id).toBe(7))
    const read = result.current.release
    rerender({ artist: 'Da Crew ' })
    expect(result.current.release).toBe(read)
  })

  // After a search the result that confidently holds the file's track opens on its
  // own, so the user lands on the right album without opening each result by hand.
  it('auto-opens the result whose tracklist matches the file title', async () => {
    setApi()
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: 'some album', title: 'Track One' }), tr),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.release?.id).toBe(1))
  })

  // The probe walks results in order, so the one holding the file's track can sit second.
  // Reordering it to the top would make the list jump when the (async) probe lands, so the
  // result stays put and is flagged instead: the hook reports which result the probe matched
  // so the panel can badge that row "Suggested". The badge must track the probe's pick, not
  // whatever the user later clicks open, so it survives a manual preview of another result.
  it('flags the probe-matched result as suggested even when it is not the first', async () => {
    const first = { ...searchResult, id: 1 }
    const second = { ...searchResult, id: 2 }
    setApi({
      search: vi.fn().mockResolvedValue([first, second]),
      // Only the second release holds the file's track, so the probe must land on id 2.
      getRelease: vi.fn((id: number) =>
        id === 2
          ? Promise.resolve({ ...release, id: 2 })
          : Promise.resolve({
              id: 1,
              title: 'Other',
              tracklist: [{ position: 'A1', title: 'Nope' }],
            }),
      ),
    })
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: 'some album', title: 'Track One' }), tr),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:2'))
    // Clicking another result open must not move the suggestion off the probe's pick.
    act(() => result.current.previewRelease(first))
    expect(result.current.suggestedKey).toBe('discogs:2')
  })

  // A pasted release id loads a release directly with no probe, so nothing is "suggested" —
  // the badge would be a lie about a match Surco never scored.
  it('does not vouch for a suggestion that only shares a title with the file', async () => {
    setApi({
      getRelease: vi.fn().mockResolvedValue({ ...release, artists: [{ name: 'Local Artist' }] }),
    })
    const { result } = renderHook(
      () =>
        useDiscogsBrowser(
          item({ query: 'garbage noise', title: 'Track One', artist: 'Garbage' }),
          tr,
        ),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:1'))
    expect(result.current.suggestedConfident).toBe(false)
  })

  it('vouches for a suggestion whose artist corroborates the title', async () => {
    setApi()
    const { result } = renderHook(
      () =>
        useDiscogsBrowser(
          item({ query: 'some album', title: 'Track One', artist: 'The Artist' }),
          tr,
        ),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:1'))
    expect(result.current.suggestedConfident).toBe(true)
  })

  it('marks no result as suggested when none was probe-matched', async () => {
    setApi()
    const { result } = renderHook(() => useDiscogsBrowser(item({ query: 'some album' }), tr), {
      wrapper: wrapper(),
    })
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(1))
    expect(result.current.suggestedKey).toBeNull()
  })

  // The probe walks the results in order; one structurally broken release (no
  // tracklist) must be skipped like a failed load, not thrown out of the probe —
  // which would leave busy latched and surface an unhandled rejection.
  it('skips a malformed release in the probe and opens the next match', async () => {
    const getRelease = vi.fn((id: number) => {
      if (id === 1) return Promise.resolve({ id: 1, title: 'Broken' })
      return Promise.resolve({ ...release, id })
    })
    setApi({
      search: vi.fn().mockResolvedValue([searchResult, { ...searchResult, id: 2 }]),
      getRelease,
    })
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: 'some album', title: 'Track One' }), tr),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.release?.id).toBe(2))
    expect(result.current.busy).toBe(false)
  })

  // The auto-open probe is a guess that must not run with nothing to match against:
  // with no title it never loads a release, so it can never open or mutate anything.
  it('does not probe or auto-open when the file has no title', async () => {
    const getRelease = vi.fn().mockResolvedValue(release)
    setApi({ getRelease })
    const { result } = renderHook(() => useDiscogsBrowser(item({ query: 'some album' }), tr), {
      wrapper: wrapper(),
    })
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(1))
    expect(result.current.release).toBeNull()
    expect(getRelease).not.toHaveBeenCalled()
  })

  // A pasted release id loads that release directly instead of running a text search,
  // so the user can jump straight to a known release.
  it('loads a release directly from a pasted id without searching', async () => {
    const search = vi.fn().mockResolvedValue([])
    setApi({ search })
    const { result } = renderHook(() => useDiscogsBrowser(item(), tr), {
      wrapper: wrapper(),
    })
    act(() => result.current.setQuery('1'))
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.release?.id).toBe(1))
    expect(search).not.toHaveBeenCalled()
  })

  // A matched track with nothing to search for, no artist or title to build a term from,
  // still opens straight to its stored release, exactly like pasting the id.
  it('loads a release directly from the file’s stored Discogs id when the box is empty', async () => {
    const search = vi.fn().mockResolvedValue([])
    setApi({ search })
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: '', discogsReleaseId: '1' }), tr),
      { wrapper: wrapper() },
    )
    await waitFor(() => expect(result.current.release?.id).toBe(1))
    expect(search).not.toHaveBeenCalled()
  })

  // A file named "1999.mp3" with no tags leaves "1999" in the box. That is a guess built
  // from the name, not an id the user handed over: loading release #1999 would show a
  // search box claiming a text search that never ran, and the editor could auto-apply
  // that random release. Only a number the user typed counts as an id.
  it('runs a text search for an automatic query made only of digits', async () => {
    const search = vi.fn().mockResolvedValue([])
    const getRelease = vi.fn().mockResolvedValue(release)
    setApi({ search, getRelease })
    renderHook(() => useDiscogsBrowser(item({ query: '1999' }), tr), { wrapper: wrapper() })
    await waitFor(() => expect(search).toHaveBeenCalled())
    expect(search.mock.calls[0][0]).toBe('1999')
    expect(getRelease).not.toHaveBeenCalled()
  })

  // The number the user typed in the box is theirs: it still jumps straight to that release.
  it('loads a release directly from an id the user typed', async () => {
    const search = vi.fn().mockResolvedValue([])
    setApi({ search })
    const { result } = renderHook(() => useDiscogsBrowser(item({ query: 'some album' }), tr), {
      wrapper: wrapper(),
    })
    act(() => result.current.setQuery('1'))
    await waitFor(() => expect(result.current.release?.id).toBe(1))
    expect(search).not.toHaveBeenCalled()
  })

  // A typed id comes back on a remount as the track's query with queryTyped set: it is
  // still the user's id, not a guess, so it loads directly again.
  it('loads a release directly from a typed id restored after a remount', async () => {
    const search = vi.fn().mockResolvedValue([])
    setApi({ search })
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: '1', queryTyped: true }), tr),
      { wrapper: wrapper() },
    )
    await waitFor(() => expect(result.current.release?.id).toBe(1))
    expect(search).not.toHaveBeenCalled()
  })

  // The auto-match sweep can land while the panel is open: it writes the found release
  // id onto the track. Switching the panel's search to that id swapped every candidate on
  // screen for that one release, the results that "appear and then disappear" (12/10).
  // The release takes the top, open, and the candidates stay where they were below it.
  it('puts the release the sweep matched at the top and keeps the candidates', async () => {
    setApi({ getRelease: vi.fn((id: number) => Promise.resolve({ ...release, id })) })
    const { result, rerender } = renderHook(
      ({ discogsReleaseId }: { discogsReleaseId?: string }) =>
        useDiscogsBrowser(item({ query: 'some album', discogsReleaseId }), tr),
      { wrapper: wrapper(), initialProps: {} as { discogsReleaseId?: string } },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(1))
    expect(result.current.release).toBeNull()

    rerender({ discogsReleaseId: '55' })
    await waitFor(() => expect(result.current.release?.id).toBe(55))
    expect(result.current.openKey).toBe('discogs:55')
    expect(result.current.suggestedKey).toBe('discogs:55')
    expect(result.current.results.map((r) => r.id)).toEqual([55, 1])
  })

  // A search the user typed survives a track flip in the box, so its results must come back
  // with it: opening the stored release alone left the box saying one thing and the list
  // holding a single other release (21/11). The stored release still leads, open.
  it('brings back a typed search with the stored release on top when the track reopens', async () => {
    const second = { ...searchResult, id: 2, title: 'Other Album' }
    const search = vi.fn().mockResolvedValue([searchResult, second])
    setApi({ search, getRelease: vi.fn((id: number) => Promise.resolve({ ...release, id })) })
    const { result } = renderHook(
      () =>
        useDiscogsBrowser(
          item({ query: 'refined term', queryTyped: true, discogsReleaseId: '55' }),
          tr,
        ),
      { wrapper: wrapper() },
    )
    await waitFor(() => expect(result.current.results.map((r) => r.id)).toEqual([55, 1, 2]))
    expect(result.current.openKey).toBe('discogs:55')
    expect(search).toHaveBeenCalledWith('refined term', 'discogs', 'high', expect.anything(), false)
  })

  // Applying a match stamps its id on the track, so flipping away and back reopened the panel
  // on that one release: the box still said "artist title" while the list had lost the other
  // editions it had shown a moment before, until Enter brought them back (22/11).
  it('brings back the automatic search with the stored release on top when the track reopens', async () => {
    const second = { ...searchResult, id: 2, title: 'Other Album' }
    const search = vi.fn().mockResolvedValue([searchResult, second])
    setApi({ search, getRelease: vi.fn((id: number) => Promise.resolve({ ...release, id })) })
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: 'artist title', discogsReleaseId: '55' }), tr),
      { wrapper: wrapper() },
    )
    await waitFor(() => expect(result.current.results.map((r) => r.id)).toEqual([55, 1, 2]))
    expect(result.current.openKey).toBe('discogs:55')
    expect(search).toHaveBeenCalledWith('artist title', 'discogs', 'high', expect.anything(), false)
  })

  // The probe would otherwise pin whichever result it finds holding the title, pushing the
  // release the user already applied down the list they came back to.
  it('keeps the stored release on top of a typed search even when the probe finds another', async () => {
    const second = { ...searchResult, id: 2, title: 'Other Album' }
    setApi({
      search: vi.fn().mockResolvedValue([searchResult, second]),
      getRelease: vi.fn((id: number) =>
        Promise.resolve(id === 1 ? release : { ...release, id, tracklist: [] }),
      ),
    })
    const { result } = renderHook(
      () =>
        useDiscogsBrowser(
          item({
            query: 'refined term',
            queryTyped: true,
            discogsReleaseId: '55',
            title: 'Track One',
          }),
          tr,
        ),
      { wrapper: wrapper() },
    )
    await waitFor(() => expect(result.current.results.map((r) => r.id)).toEqual([55, 1, 2]))
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(result.current.results.map((r) => r.id)).toEqual([55, 1, 2])
    expect(result.current.suggestedKey).toBe('discogs:55')
  })

  // Not among the results, it is added above them: its place is held from the start. Among them
  // it only trades places, so an extra row on top would be the one thing that moved.
  it.each([
    ['holds the top slot for a stored release the search did not find', 55, true, 25],
    ['holds the top slot for one found past the rows shown', 2, true, 1],
    ['holds no slot for a stored release already in the list', 2, false, 25],
  ])('%s', async (_name, id, held, cap) => {
    const second = { ...searchResult, id: 2, title: 'Other Album' }
    setApi({
      search: vi.fn().mockResolvedValue([searchResult, second]),
      getRelease: vi.fn(() => new Promise(() => {})),
    })
    const { result } = renderHook(
      () =>
        useDiscogsBrowser(
          item({ query: 'refined term', queryTyped: true, discogsReleaseId: String(id) }),
          tr,
          undefined,
          ['discogs'],
          cap,
        ),
      { wrapper: wrapper() },
    )
    await waitFor(() =>
      expect(result.current.results.map((r) => r.id)).toEqual([1, 2].slice(0, cap)),
    )
    expect(result.current.pinComing).toBe(held)
  })

  // A stored release that fails to load must not leave the best-match slot waiting forever.
  it('stops holding the best-match slot when the stored release fails to load', async () => {
    setApi({ getRelease: vi.fn().mockRejectedValue(new Error('gone')) })
    const { result } = renderHook(
      () =>
        useDiscogsBrowser(
          item({
            query: 'refined term',
            queryTyped: true,
            discogsReleaseId: '55',
            title: 'Track One',
          }),
          tr,
        ),
      { wrapper: wrapper() },
    )
    await waitFor(() => expect(result.current.results.map((r) => r.id)).toEqual([1]))
    await waitFor(() => expect(result.current.pinComing).toBe(false))
  })

  // But a search the user typed themselves is theirs: if the sweep's id lands while
  // they are refining the query by hand, yanking the panel to the sweep's release
  // would throw away what they were doing. Their committed term stays in charge.
  it('keeps a user-typed search when the stored id lands after they typed', async () => {
    const getRelease = vi.fn((id: number) => Promise.resolve({ ...release, id }))
    setApi({ getRelease })
    const { result, rerender } = renderHook(
      ({ discogsReleaseId }: { discogsReleaseId?: string }) =>
        useDiscogsBrowser(item({ query: 'some album', discogsReleaseId }), tr),
      { wrapper: wrapper(), initialProps: {} as { discogsReleaseId?: string } },
    )
    act(() => result.current.setQuery('refined term'))
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(1))

    rerender({ discogsReleaseId: '55' })
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(result.current.release).toBeNull()
    expect(getRelease).not.toHaveBeenCalled()
  })

  // Applying a track from the open release also stamps the id onto the file (see
  // Editor.tsx selectTrack) — the one flow where the id landing is the panel's own
  // doing. Jumping then would collapse the candidate list right after the user picked
  // from it, losing the other results they may still want to try. The panel already
  // shows that release open, so there is nothing to jump to: stay put.
  it('keeps the candidate list when the landed id is the release already open', async () => {
    const second = { ...searchResult, id: 2, title: 'Other Album' }
    setApi({
      search: vi.fn().mockResolvedValue([searchResult, second]),
      getRelease: vi.fn((id: number) => Promise.resolve({ ...release, id })),
    })
    const { result, rerender } = renderHook(
      ({ discogsReleaseId }: { discogsReleaseId?: string }) =>
        useDiscogsBrowser(item({ query: 'some album', discogsReleaseId }), tr),
      { wrapper: wrapper(), initialProps: {} as { discogsReleaseId?: string } },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(2))
    act(() => result.current.previewRelease(searchResult))
    await waitFor(() => expect(result.current.release?.id).toBe(1))

    rerender({ discogsReleaseId: '1' })
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(result.current.results).toHaveLength(2)
    expect(result.current.release?.id).toBe(1)
  })

  // While the tag read is in flight the box holds the file-name guess the read is about
  // to replace; committing it would fire the very homonym search the re-seed then has to
  // redo — a noise flash plus a wasted provider call. Hold the mount search until the
  // read lands, then search once with the corrected query.
  it('holds the mount search until the tag read lands, then searches the corrected query once', async () => {
    const search = vi.fn().mockResolvedValue([searchResult])
    setApi({ search })
    const { rerender } = renderHook(
      ({ query, loadingMeta }: { query: string; loadingMeta: boolean }) =>
        useDiscogsBrowser(item({ query, loadingMeta }), tr),
      { wrapper: wrapper(), initialProps: { query: "I'm Ready", loadingMeta: true } },
    )
    await act(() => new Promise((r) => setTimeout(r, 600)))
    expect(search).not.toHaveBeenCalled()

    rerender({ query: "DJ Miguel Serna, Alex Cervera I'm Ready", loadingMeta: false })
    await act(() => new Promise((r) => setTimeout(r, 600)))
    expect(search.mock.calls.map((c) => c[0])).toEqual(["DJ Miguel Serna, Alex Cervera I'm Ready"])
  })

  // The held search is still a search on its way: the panel shows its skeleton for it
  // instead of the idle hint, and stops once the term is committed.
  it('says a search is pending while the tag read holds it and through the typing pause', async () => {
    setApi()
    const { result, rerender } = renderHook(
      ({ loadingMeta }: { loadingMeta: boolean }) =>
        useDiscogsBrowser(item({ query: "I'm Ready", loadingMeta }), tr),
      { wrapper: wrapper(), initialProps: { loadingMeta: true } },
    )
    expect(result.current.searchPending).toBe(true)
    rerender({ loadingMeta: false })
    expect(result.current.searchPending).toBe(true)
    await act(() => new Promise((r) => setTimeout(r, 600)))
    expect(result.current.searchPending).toBe(false)
  })

  // A file with no usable tags keeps its file-name query — the read landing must still
  // release the held search, or the panel would sit idle forever.
  it('searches the file-name query when the tag read lands without changing it', async () => {
    const search = vi.fn().mockResolvedValue([searchResult])
    setApi({ search })
    const { rerender } = renderHook(
      ({ loadingMeta }: { loadingMeta: boolean }) =>
        useDiscogsBrowser(item({ query: "I'm Ready", loadingMeta }), tr),
      { wrapper: wrapper(), initialProps: { loadingMeta: true } },
    )
    rerender({ loadingMeta: false })
    await act(() => new Promise((r) => setTimeout(r, 600)))
    expect(search.mock.calls.map((c) => c[0])).toEqual(["I'm Ready"])
  })

  // The box belongs to the user the moment they type: a term typed while the read is
  // still in flight runs at once, not after the file finishes loading.
  it('lets a user-typed search run while the tag read is still in flight', async () => {
    const search = vi.fn().mockResolvedValue([searchResult])
    setApi({ search })
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: "I'm Ready", loadingMeta: true }), tr),
      { wrapper: wrapper() },
    )
    act(() => result.current.setQuery('typed term'))
    await act(() => new Promise((r) => setTimeout(r, 600)))
    expect(search.mock.calls.map((c) => c[0])).toEqual(['typed term'])
  })

  // A restored track carries its stored id through the read: the box holds a file-name guess
  // until then, so the id opens alone; once the read lands the box's search runs and the
  // stored release keeps the top slot, open, instead of being buried under it.
  it('keeps the stored-id release on top when the tag read lands on a restored track', async () => {
    const search = vi.fn().mockResolvedValue([{ ...searchResult, id: 2, title: 'Other Album' }])
    setApi({ search })
    const { result, rerender } = renderHook(
      ({ loadingMeta }: { loadingMeta: boolean }) =>
        useDiscogsBrowser(item({ query: "I'm Ready", discogsReleaseId: '1', loadingMeta }), tr),
      { wrapper: wrapper(), initialProps: { loadingMeta: true } },
    )
    await waitFor(() => expect(result.current.release?.id).toBe(1))
    expect(search).not.toHaveBeenCalled()
    rerender({ loadingMeta: false })
    await waitFor(() => expect(result.current.results.map((r) => r.id)).toEqual([1, 2]))
    expect(result.current.release?.id).toBe(1)
  })

  // The track's query firms up after mount: import seeds it from the file NAME ("I'm
  // Ready") and the tag read rebuilds it as "artist title" — on a slow volume that lands
  // seconds after the editor opened, when the box has already committed the stale guess
  // and is showing its homonym noise. Re-seed and re-search exactly as a remount would.
  it('re-seeds the box and re-runs the search when the track query firms up after mount', async () => {
    const search = vi.fn().mockResolvedValue([searchResult])
    setApi({ search })
    const { result, rerender } = renderHook(
      ({ query }: { query: string }) => useDiscogsBrowser(item({ query }), tr),
      { wrapper: wrapper(), initialProps: { query: "I'm Ready" } },
    )
    await act(() => new Promise((r) => setTimeout(r, 600)))
    expect(search.mock.calls.map((c) => c[0])).toContain("I'm Ready")

    rerender({ query: "DJ Miguel Serna, Alex Cervera I'm Ready" })
    await act(() => new Promise((r) => setTimeout(r, 600)))
    expect(result.current.query).toBe("DJ Miguel Serna, Alex Cervera I'm Ready")
    expect(search.mock.calls.map((c) => c[0])).toContain("DJ Miguel Serna, Alex Cervera I'm Ready")
  })

  // But once the user has taken over the box, the firmed-up query must not yank their
  // refinement away mid-typing — same ownership rule as the stored-id landing.
  it('keeps a user-typed query when the track query firms up after they typed', async () => {
    setApi()
    const { result, rerender } = renderHook(
      ({ query }: { query: string }) => useDiscogsBrowser(item({ query }), tr),
      { wrapper: wrapper(), initialProps: { query: "I'm Ready" } },
    )
    act(() => result.current.setQuery('refined term'))
    rerender({ query: "DJ Miguel Serna, Alex Cervera I'm Ready" })
    await act(() => new Promise((r) => setTimeout(r, 600)))
    expect(result.current.query).toBe('refined term')
  })

  // Over a stored release the firmed-up query re-runs like anywhere else, so the list holds
  // what the box says, and the stored release keeps the top slot, open.
  it('re-runs the search with the stored release on top when the query firms up over it', async () => {
    const search = vi.fn().mockResolvedValue([{ ...searchResult, id: 2, title: 'Other Album' }])
    setApi({ search })
    const { result, rerender } = renderHook(
      ({ query }: { query: string }) =>
        useDiscogsBrowser(item({ query, discogsReleaseId: '1' }), tr),
      { wrapper: wrapper(), initialProps: { query: "I'm Ready" } },
    )
    await waitFor(() => expect(result.current.release?.id).toBe(1))
    rerender({ query: "DJ Miguel Serna, Alex Cervera I'm Ready" })
    await act(() => new Promise((r) => setTimeout(r, 600)))
    expect(result.current.query).toBe("DJ Miguel Serna, Alex Cervera I'm Ready")
    expect(search.mock.calls.map((c) => c[0])).toContain("DJ Miguel Serna, Alex Cervera I'm Ready")
    await waitFor(() => expect(result.current.results.map((r) => r.id)).toEqual([1, 2]))
    expect(result.current.release?.id).toBe(1)
  })

  // The typing debounce arms on mount too: 500ms after opening it must neither re-run the
  // search nor knock the stored release off the top, where it flashed and then got buried
  // in candidates once before. Only real typing may override it.
  it('keeps the stored-id release on top once the mount debounce window has passed', async () => {
    const search = vi.fn().mockResolvedValue([{ ...searchResult, id: 2, title: 'Other Album' }])
    setApi({ search })
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: 'artist title', discogsReleaseId: '1' }), tr),
      { wrapper: wrapper() },
    )
    await waitFor(() => expect(result.current.results.map((r) => r.id)).toEqual([1, 2]))
    await act(() => new Promise((r) => setTimeout(r, 600)))
    expect(result.current.results.map((r) => r.id)).toEqual([1, 2])
    expect(result.current.release?.id).toBe(1)
    expect(search).toHaveBeenCalledTimes(1)
  })

  // A refined search is navigation state the user expects to survive a track flip;
  // the hook reports the committed term upward so the editor can store it on the
  // track, and the per-track remount then re-seeds the box (and the cached results).
  it('reports a committed term that differs from the track’s stored query', async () => {
    setApi()
    const onQueryCommitted = vi.fn()
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: 'parsed guess' }), tr, onQueryCommitted),
      { wrapper: wrapper() },
    )
    act(() => result.current.setQuery('refined term'))
    act(() => result.current.doSearch())
    expect(onQueryCommitted).toHaveBeenCalledWith('refined term')
  })

  // What the user types is what gets searched: with a Jewel track selected, typing
  // "Kings Of Tomorrow - Finally" sent Jewel's tags along, and the providers answered
  // with Jewel's La Morta! (28/09). The tags ride along only while the term is about them.
  it('searches a typed song without the selected track’s tags', async () => {
    const search = vi.fn().mockResolvedValue([searchResult])
    setApi({ search })
    const jewel = item({ query: 'Jewel Blacque Moon', title: 'Blacque Moon' })
    jewel.meta.artist = 'Jewel'
    const { result } = renderHook(() => useDiscogsBrowser(jewel, tr), { wrapper: wrapper() })
    await waitFor(() => expect(search).toHaveBeenCalled())
    expect(search.mock.calls[0][3]).toMatchObject({ artist: 'Jewel', title: 'Blacque Moon' })
    act(() => result.current.setQuery('Kings Of Tomorrow - Finally'))
    act(() => result.current.doSearch())
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2))
    expect(search.mock.calls[1][0]).toBe('Kings Of Tomorrow - Finally')
    expect(search.mock.calls[1][3]).toEqual({})
  })

  // The panel ranks a typed search by the typed words, not the selected track's tags: with
  // a Planet Earth track selected, "Duran Duran Duran Duran (Deluxe Edition)" tied every
  // Duran Duran deluxe on the artist and the most owned one led.
  it('ranks the rows of a typed search by the words the user typed', async () => {
    const search = vi.fn().mockResolvedValue([
      {
        provider: 'discogs',
        id: 1,
        title: 'Duran Duran - Paper Gods (Deluxe Edition)',
        community: { have: 5000 },
      },
      { provider: 'discogs', id: 2, title: 'Duran Duran - Duran Duran (Deluxe Edition)' },
    ])
    setApi({ search })
    const track = item({ query: 'Duran Duran Planet Earth', title: 'Planet Earth' })
    track.meta.artist = 'Duran Duran'
    const { result } = renderHook(() => useDiscogsBrowser(track, tr), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.results).toHaveLength(2))
    expect(result.current.results.map((r) => r.id)).toEqual([1, 2])
    act(() => result.current.setQuery('Duran Duran Duran Duran (Deluxe Edition)'))
    act(() => result.current.doSearch())
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current.results.map((r) => r.id)).toEqual([2, 1]))
  })

  // Every edition of an album ties on the artist and title, and the most owned one led:
  // the tagged year names the edition the file came from (artexjay's 2010 Duran Duran).
  it('ranks the edition from the tagged year above a more owned one', async () => {
    setApi({
      search: vi.fn().mockResolvedValue([
        {
          provider: 'discogs',
          id: 1,
          title: 'Duran Duran - Duran Duran',
          year: '1981',
          community: { have: 5000 },
        },
        { provider: 'discogs', id: 2, title: 'Duran Duran - Duran Duran', year: '2010' },
      ]),
    })
    const track = item({ query: 'Duran Duran Planet Earth', title: 'Planet Earth' })
    track.meta.artist = 'Duran Duran'
    track.meta.year = '2010'
    const { result } = renderHook(() => useDiscogsBrowser(track, tr), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.results.map((r) => r.id)).toEqual([2, 1]))
  })

  // artexjay's tags date the deluxe 1981; typing 2010 asks for the 2010 set, so the typed
  // year breaks the tie, not the tag's.
  it('ranks the edition from a typed year above the tagged one', async () => {
    const search = vi.fn().mockResolvedValue([
      { provider: 'discogs', id: 1, title: 'Duran Duran - Duran Duran', year: '1981' },
      { provider: 'discogs', id: 2, title: 'Duran Duran - Duran Duran', year: '2010' },
    ])
    setApi({ search })
    const track = item({ query: 'Duran Duran Planet Earth', title: 'Planet Earth' })
    track.meta.artist = 'Duran Duran'
    track.meta.year = '1981'
    const { result } = renderHook(() => useDiscogsBrowser(track, tr), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.results.map((r) => r.id)).toEqual([1, 2]))
    act(() => result.current.setQuery('Duran Duran Duran Duran 2010'))
    act(() => result.current.doSearch())
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current.results.map((r) => r.id)).toEqual([2, 1]))
  })

  // Flipping away and back remounts the panel on the typed query the track stored; it is
  // still the user's search and must not pick the tags back up.
  it('keeps searching a typed song without tags after a flip back to the track', async () => {
    const search = vi.fn().mockResolvedValue([searchResult])
    setApi({ search })
    const jewel = item({ query: 'Kings Of Tomorrow - Finally', title: 'Blacque Moon' })
    jewel.meta.artist = 'Jewel'
    jewel.queryTyped = true
    renderHook(() => useDiscogsBrowser(jewel, tr), { wrapper: wrapper() })
    await waitFor(() => expect(search).toHaveBeenCalled())
    expect(search.mock.calls[0][3]).toEqual({})
  })

  // The query the app built is set when the file is read and lags behind tags the user
  // corrects in the form; the corrected tags must still reach the search.
  it('sends the corrected tags when the app-built query is stale', async () => {
    const search = vi.fn().mockResolvedValue([searchResult])
    setApi({ search })
    const fixed = item({ query: 'Jewel Autumn Tactics', title: 'Autumn Tactics' })
    fixed.meta.artist = "Sola Brothers, Head Horny's"
    renderHook(() => useDiscogsBrowser(fixed, tr), { wrapper: wrapper() })
    await waitFor(() => expect(search).toHaveBeenCalled())
    expect(search.mock.calls[0][3]).toMatchObject({ artist: "Sola Brothers, Head Horny's" })
  })

  it('does not report the track’s own query committing on mount', async () => {
    setApi()
    const onQueryCommitted = vi.fn()
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: 'parsed guess' }), tr, onQueryCommitted),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(1))
    expect(onQueryCommitted).not.toHaveBeenCalled()
  })

  // The ignore words are stripped in the main process, invisibly to this hook — so they
  // must participate in the search's cache identity. Without that, the flow that motivates
  // the setting silently breaks: search fails → user adds the offending word in Settings →
  // comes back → the same term serves the pre-setting cached miss forever (the app's
  // staleTime is Infinity), and the setting looks like it does nothing.
  it('re-runs the search when the ignore words change instead of serving the stale miss', async () => {
    const search = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([searchResult])
    setApi({ search })
    const { result, rerender } = renderHook(
      ({ ignoreWords }: { ignoreWords: string[] }) =>
        useDiscogsBrowser(item({ query: 'chumi dj presenta' }), tr, undefined, ['discogs'], 25, {
          ignoreWords,
        }),
      { wrapper: wrapper(), initialProps: { ignoreWords: [] as string[] } },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1))
    expect(result.current.results).toHaveLength(0)

    rerender({ ignoreWords: ['presenta'] })
    await waitFor(() => expect(result.current.results).toHaveLength(1))
  })

  // Album-first search is applied in the main process, so the term the panel keys on does
  // not change when the setting flips. Without the setting in the key, turning it on would
  // keep serving the track search cached before it, and the setting would look dead.
  it('re-runs the search when album-first search is toggled instead of serving the old answer', async () => {
    const search = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([searchResult])
    setApi({ search })
    const { result, rerender } = renderHook(
      ({ albumFirst }: { albumFirst: boolean }) =>
        useDiscogsBrowser(
          { ...item({ query: 'moby porcelain' }), meta: { ...item().meta, album: 'Play' } },
          tr,
          undefined,
          ['discogs'],
          25,
          {},
          albumFirst,
        ),
      { wrapper: wrapper(), initialProps: { albumFirst: false } },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1))
    expect(result.current.results).toHaveLength(0)

    rerender({ albumFirst: true })
    await waitFor(() => expect(result.current.results).toHaveLength(1))
    expect(search.mock.calls[1][3]).toEqual(expect.objectContaining({ album: 'Play' }))
  })

  it("searches another track with the same term with its own tags instead of reusing the first track's answer", async () => {
    const search = vi.fn().mockResolvedValue([searchResult])
    setApi({ search })
    const Wrapper = wrapper()
    const first = renderHook(
      () =>
        useDiscogsBrowser(
          { ...item({ query: 'moby porcelain' }), meta: { ...item().meta, album: 'Play' } },
          tr,
          undefined,
          ['discogs'],
        ),
      { wrapper: Wrapper },
    )
    act(() => first.result.current.doSearch())
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1))
    first.unmount()

    const other: TrackItem = {
      ...item({ query: 'moby porcelain' }),
      id: 'b',
      inputPath: '/m/b.wav',
      meta: { ...item().meta, album: 'Porcelain (Remixes)' },
    }
    const second = renderHook(() => useDiscogsBrowser(other, tr, undefined, ['discogs']), {
      wrapper: Wrapper,
    })
    act(() => second.result.current.doSearch())
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2))
    expect(search.mock.calls[1][3]).toEqual(
      expect.objectContaining({ album: 'Porcelain (Remixes)' }),
    )
  })

  // With "Search by album first" on, every edition of the artist's albums ties on the
  // artist, and Discogs' most-owned LP led while the edition the file is tagged with sat
  // 40 rows down. The tagged album decides the order; with the setting off, nothing moves.
  it.each([
    [true, [2, 1]],
    [false, [1, 2]],
  ])('ranks the tagged album first only while album-first is on (%s)', async (albumFirst, ids) => {
    setApi({
      search: vi.fn().mockResolvedValue([
        {
          provider: 'discogs',
          id: 1,
          title: 'Duran Duran - Duran Duran',
          community: { have: 5000 },
        },
        { provider: 'discogs', id: 2, title: 'Duran Duran - Duran Duran (Deluxe Edition)' },
      ]),
    })
    const tagged: TrackItem = {
      ...item({ query: 'duran duran planet earth', title: 'Planet Earth' }),
      meta: {
        title: 'Planet Earth',
        artist: 'Duran Duran',
        album: 'Duran Duran (Deluxe Edition)',
      } as TrackMetadata,
    }
    const { result } = renderHook(
      () => useDiscogsBrowser(tagged, tr, undefined, ['discogs'], 25, {}, albumFirst),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(2))
    expect(result.current.results.map((r) => r.id)).toEqual(ids)
  })

  // The format filter is applied in the main process too, so ticking Vinyl in Settings
  // leaves the term unchanged. Without the formats in the key, the track the user goes
  // back to keeps its unfiltered rows and the filter looks like it does nothing.
  it('re-runs the search when the format filter changes instead of serving the old rows', async () => {
    const search = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([searchResult])
    setApi({ search })
    const { result, rerender } = renderHook(
      ({ formats }: { formats: string[] }) =>
        useDiscogsBrowser(
          item({ query: 'kings of tomorrow finally' }),
          tr,
          undefined,
          ['musicbrainz'],
          25,
          {},
          false,
          formats,
        ),
      { wrapper: wrapper(), initialProps: { formats: [] as string[] } },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1))
    expect(result.current.results).toHaveLength(0)

    rerender({ formats: ['Vinyl'] })
    await waitFor(() => expect(result.current.results).toHaveLength(1))
  })

  // A failed search (Discogs 429, a network blip) must be retryable from the button:
  // the term doesn't change, so the query key doesn't either, and without an explicit
  // refetch the error would stay on screen until the user edits the text.
  it('retries a failed search when run again with the same term', async () => {
    setApi({
      search: vi
        .fn()
        .mockRejectedValueOnce(new Error('rate limited'))
        .mockResolvedValue([searchResult]),
    })
    const { result } = renderHook(() => useDiscogsBrowser(item({ query: 'some album' }), tr), {
      wrapper: wrapper(),
    })
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.error).not.toBe(''))

    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(1))
    expect(result.current.error).toBe('')
  })

  // Pasting a release URL while a free-text auto-probe is still in flight takes the
  // direct-id path, which never touches the probing flag; the superseded run must not
  // leave `busy` latched true, or the Search button stays disabled until a remount.
  it('clears busy when a direct release load supersedes an in-flight probe', async () => {
    const getRelease = vi.fn((id: number) => {
      if (id === 123) return Promise.resolve({ ...release, id: 123 })
      return new Promise(() => {})
    })
    setApi({ getRelease })
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: 'some album', title: 'Track One' }), tr),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.busy).toBe(true))

    act(() => result.current.setQuery('https://www.discogs.com/release/123'))
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.release?.id).toBe(123))
    expect(result.current.busy).toBe(false)
  })

  // DiscogsPanel is memoized on the whole `browser` object (see DiscogsPanel.tsx):
  // a re-render that touches none of this hook's own state — a keystroke in an
  // unrelated metadata field re-renders the Editor that owns both — must hand back
  // the exact same object, or that memo re-reconciles the results/tracklist subtree
  // on every keystroke regardless.
  it('returns the same object across a re-render that changes none of its state', async () => {
    setApi()
    const { result, rerender } = renderHook(
      ({ tr: t }: { tr: (k: string) => string }) => useDiscogsBrowser(item(), t),
      { wrapper: wrapper(), initialProps: { tr } },
    )
    const before = result.current
    rerender({ tr })
    expect(result.current).toBe(before)
  })
})

// Each catalog answers at its own pace: cold, Bandcamp and Deezer in under a second,
// MusicBrainz in two and Discogs in nearly seven (measured on "More - 4 Ever With Me",
// 12/10). Showing each answer as it landed slid rows in under the ones being read, and the
// best ones came last. The list now waits for every source, up to a hold, and then shows
// once, in order; what answers later waits behind a button instead of moving the rows.
describe('stable search', () => {
  const bcResult: SearchResult = {
    provider: 'bandcamp',
    id: 9,
    title: 'BC Album',
    releaseUrl: 'https://x.bc/a',
  }

  function slowDiscogs(): { resolve: (r: SearchResult[]) => void } {
    let resolve: (r: SearchResult[]) => void = () => {}
    const pending = new Promise<SearchResult[]>((r) => {
      resolve = r
    })
    setApi({
      search: vi.fn((_q: string, provider?: string) =>
        provider === 'discogs' ? pending : Promise.resolve([bcResult]),
      ),
      getRelease: vi.fn((_ref: unknown, provider?: string) =>
        provider === 'bandcamp'
          ? Promise.resolve({
              provider: 'bandcamp',
              id: 9,
              title: 'BC Album',
              tracklist: [{ position: '1', title: 'Other' }],
            })
          : Promise.resolve(release),
      ),
    })
    return { resolve: (r) => resolve(r) }
  }

  function render(title = ''): { current: ReturnType<typeof useDiscogsBrowser> } {
    return renderHook(
      () =>
        useDiscogsBrowser(item({ query: 'some album', title }), tr, undefined, [
          'discogs',
          'bandcamp',
        ]),
      { wrapper: wrapper() },
    ).result
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  async function passHold(): Promise<void> {
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_HOLD_MS)
    })
  }

  it('shows no row while a source is still answering within the hold', async () => {
    slowDiscogs()
    const result = render()
    act(() => result.current.doSearch())

    await waitFor(() => expect(result.current.searchProgress).toEqual({ answered: 1, total: 2 }))
    expect(result.current.results).toEqual([])
    expect(result.current.busy).toBe(true)
  })

  it('shows the whole list at once, ranked, when every source answers within the hold', async () => {
    const discogs = slowDiscogs()
    const result = render('Some Album')
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.searchProgress?.answered).toBe(1))

    await act(async () => discogs.resolve([searchResult]))

    await waitFor(() =>
      expect(result.current.results.map((r) => r.provider)).toEqual(['discogs', 'bandcamp']),
    )
  })

  it('shows what answered once the hold passes and names the source still searching', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    slowDiscogs()
    const result = render()
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.searchProgress?.answered).toBe(1))

    await passHold()

    await waitFor(() => expect(result.current.results.map((r) => r.provider)).toEqual(['bandcamp']))
    expect(result.current.pendingProviders).toEqual(['discogs'])
  })

  // The rows on screen are what the user is reading; a late source no longer slides its
  // rows in above them. It says how many it brought, and they join when asked.
  it('holds a late answer back until the user asks for it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const discogs = slowDiscogs()
    const result = render()
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.searchProgress?.answered).toBe(1))
    await passHold()
    await waitFor(() => expect(result.current.results).toHaveLength(1))

    await act(async () => discogs.resolve([{ ...searchResult, title: 'Other Record' }]))

    await waitFor(() => expect(result.current.held).toEqual({ count: 1, providers: ['discogs'] }))
    expect(result.current.results.map((r) => r.provider)).toEqual(['bandcamp'])
    act(() => result.current.showHeld())
    expect(result.current.results.map((r) => r.provider).sort()).toEqual(['bandcamp', 'discogs'])
    expect(result.current.held).toEqual({ count: 0, providers: [] })
  })

  // The button promises rows the list will show: a source past its cap had shown "9 more
  // from Discogs" with a cap of 5, four of which the click could never bring.
  it('counts only the held rows the cap lets the list show', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const discogs = slowDiscogs()
    const result = renderHook(
      () =>
        useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, ['discogs', 'bandcamp'], 2),
      { wrapper: wrapper() },
    ).result
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.searchProgress?.answered).toBe(1))
    await passHold()
    await waitFor(() => expect(result.current.results).toHaveLength(1))

    await act(async () =>
      discogs.resolve([1, 2, 3, 4].map((id) => ({ ...searchResult, id, title: `Other ${id}` }))),
    )

    await waitFor(() => expect(result.current.held.count).toBe(2))
    act(() => result.current.showHeld())
    expect(result.current.results.filter((r) => r.provider === 'discogs')).toHaveLength(2)
  })

  // The release the probe opens is the one the user came for: it takes the top of the list
  // even when its source answered late, so nobody has to scroll to find it.
  it('puts the best match at the top even when it answers after the hold', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const discogs = slowDiscogs()
    const result = render('Track One')
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.searchProgress?.answered).toBe(1))
    await passHold()
    await waitFor(() => expect(result.current.results).toHaveLength(1))

    await act(async () => discogs.resolve([searchResult]))

    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:1'))
    expect(result.current.results.map((r) => r.provider)).toEqual(['discogs', 'bandcamp'])
    expect(result.current.openKey).toBe('discogs:1')
    expect(result.current.held.count).toBe(0)
  })

  // The probe picks seconds after the list shows. A slot kept on top for it gave its height back
  // when it picked nothing, and a pick moved up pushed every row over it down: either way the
  // row about to be clicked was another one.
  it.each([
    ['trades the pick for the first row and leaves the others where they were', 25, [3, 2, 1, 4]],
    ['adds a pick past the shown rows on top, so the best ranked row never leaves', 2, [3, 1]],
  ])('%s', async (_name, cap, picked) => {
    const rows = [1, 2, 3, 4].map((id) => ({ ...searchResult, id, title: `Album ${id}` }))
    let load: (id: number) => void = () => {}
    const gate = new Promise<void>((done) => {
      load = () => done()
    })
    setApi({
      search: vi.fn().mockResolvedValue(rows),
      getRelease: vi.fn(async (id: number) => {
        await gate
        return id === 3 ? { ...release, id } : { ...release, id, tracklist: [] }
      }),
    })
    const { result } = renderHook(
      () =>
        useDiscogsBrowser(
          item({ query: 'some album', title: 'Track One' }),
          tr,
          undefined,
          ['discogs'],
          cap,
        ),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() =>
      expect(result.current.results.map((r) => r.id)).toEqual([1, 2, 3, 4].slice(0, cap)),
    )
    expect(result.current.pinComing).toBe(false)
    await act(async () => load(3))
    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:3'))
    expect(result.current.results.map((r) => r.id)).toEqual(picked)
  })

  // The row being read must not leave from under the user for a pick made meanwhile.
  it('moves nothing when the user already opened the first row', async () => {
    const rows = [1, 2, 3].map((id) => ({ ...searchResult, id, title: `Album ${id}` }))
    let open: () => void = () => {}
    const gate = new Promise<void>((done) => {
      open = done
    })
    setApi({
      search: vi.fn().mockResolvedValue(rows),
      getRelease: vi.fn(async (id: number) => {
        await gate
        return id === 3 ? { ...release, id } : { ...release, id, tracklist: [] }
      }),
    })
    const { result } = renderHook(
      () => useDiscogsBrowser(item({ query: 'some album', title: 'Track One' }), tr),
      { wrapper: wrapper() },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(3))
    act(() => result.current.previewRelease(result.current.results[0]))
    await act(async () => open())
    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:3'))
    expect(result.current.results.map((r) => r.id)).toEqual([1, 2, 3])
    expect(result.current.openKey).toBe('discogs:1')
  })

  // Left in place for the row the user opened, the next pick is another one and is placed anew:
  // a stored release the list does not hold would otherwise not show at all.
  it('places a stored release that lands after a pick that moved nothing', async () => {
    const rows = [1, 2, 3].map((id) => ({ ...searchResult, id, title: `Album ${id}` }))
    let open: () => void = () => {}
    const gate = new Promise<void>((done) => {
      open = done
    })
    setApi({
      search: vi.fn().mockResolvedValue(rows),
      getRelease: vi.fn(async (id: number) => {
        await gate
        return id === 3 || id === 55 ? { ...release, id } : { ...release, id, tracklist: [] }
      }),
    })
    const { result, rerender } = renderHook(
      ({ discogsReleaseId }: { discogsReleaseId?: string }) =>
        useDiscogsBrowser(item({ query: 'some album', title: 'Track One', discogsReleaseId }), tr),
      { wrapper: wrapper(), initialProps: {} as { discogsReleaseId?: string } },
    )
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.results).toHaveLength(3))
    act(() => result.current.previewRelease(result.current.results[0]))
    await act(async () => open())
    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:3'))
    rerender({ discogsReleaseId: '55' })
    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:55'))
    expect(result.current.results.map((r) => r.id)).toEqual([55, 1, 2, 3])
  })

  // Known before the list is drawn, there are no settled rows to keep: the ranked order goes
  // on under it, instead of the best of the others showing up where the pick was ranked.
  it('leads the ranked order with a stored release already known when the list first shows', async () => {
    const rows = [1, 2, 3, 4].map((id) => ({ ...searchResult, id, title: `Album ${id}` }))
    let answer: () => void = () => {}
    setApi({
      search: vi.fn(
        () =>
          new Promise((done) => {
            answer = () => done(rows)
          }),
      ),
      getRelease: vi.fn(async (id: number) => ({ ...release, id })),
    })
    const { result } = renderHook(
      () =>
        useDiscogsBrowser(
          item({ query: 'refined term', queryTyped: true, discogsReleaseId: '3' }),
          tr,
        ),
      { wrapper: wrapper() },
    )
    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:3'))
    await act(async () => answer())
    await waitFor(() => expect(result.current.results.map((r) => r.id)).toEqual([3, 1, 2, 4]))
  })

  // Added on top, a late pick stays there: asking for the held rows only adds rows.
  it('keeps the first row under a late pick when the held rows join', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const discogs = slowDiscogs()
    window.api.getRelease = vi.fn(async (id: number) =>
      id === 1 ? release : { ...release, id, tracklist: [] },
    ) as never
    const result = render('Track One')
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.searchProgress?.answered).toBe(1))
    await passHold()
    await waitFor(() => expect(result.current.results).toHaveLength(1))
    await act(async () =>
      discogs.resolve([{ ...searchResult, id: 2 }, { ...searchResult, id: 3 }, searchResult]),
    )
    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:1'))
    const ids = () => result.current.results.map((r) => r.id)
    expect(ids()).toEqual([1, 9])
    act(() => result.current.showHeld())
    expect(ids()).toEqual([1, 2, 3, 9])
  })

  // The probe still weighs every source before suggesting, but by then the user may have
  // opened a row themselves; yanking it shut for the suggestion would undo their click.
  it('suggests only once every provider answered and keeps the row the user opened', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const discogs = slowDiscogs()
    const result = render('Track One')
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.searchProgress?.answered).toBe(1))
    await passHold()
    await waitFor(() => expect(result.current.results).toHaveLength(1))
    act(() => result.current.previewRelease(bcResult))
    expect(result.current.suggestedKey).toBeNull()

    await act(async () => discogs.resolve([searchResult]))

    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:1'))
    expect(result.current.openKey).toBe('bandcamp:9')
  })

  // Going back to a term already searched answers from cache, so the list is settled from
  // the first render; the best-match pick still has to run for it.
  it('picks the best match again when a cached search is repeated', async () => {
    const discogs = slowDiscogs()
    const result = render('Track One')
    act(() => result.current.doSearch())
    await act(async () => discogs.resolve([searchResult]))
    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:1'))
    act(() => result.current.setQuery('something else'))
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.busy).toBe(false))
    act(() => result.current.setQuery('some album'))
    act(() => result.current.doSearch())
    await waitFor(() => expect(result.current.suggestedKey).toBe('discogs:1'))
  })

  it('suggests nothing and leaves the order as it was when the probe finds no match', async () => {
    const discogs = slowDiscogs()
    const result = render('Nothing Like It')
    act(() => result.current.doSearch())
    await act(async () => discogs.resolve([searchResult]))
    await waitFor(() => expect(result.current.results).toHaveLength(2))
    const order = result.current.results.map((r) => r.id)
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.suggestedKey).toBeNull()
    expect(result.current.results.map((r) => r.id)).toEqual(order)
  })

  describe('a source that fails while others answer', () => {
    const bandcampHit = { provider: 'bandcamp' as const, id: 7, title: 'Some Album' }
    const rateLimited = new Error(
      "Error invoking remote method 'search': Error: SURCO_ERR:discogsRateLimit",
    )

    function searchWhere(discogs: () => Promise<unknown>) {
      return vi.fn((_term: string, source: string) =>
        source === 'discogs' ? discogs() : Promise.resolve([bandcampHit]),
      )
    }

    const unavailable = new Error(
      "Error invoking remote method 'search': Error: SURCO_ERR:discogsUnavailable: 502",
    )

    it('names the failed source and keeps the results of the others', async () => {
      setApi({ search: searchWhere(() => Promise.reject(unavailable)) })
      const { result } = renderHook(
        () =>
          useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, ['discogs', 'bandcamp']),
        { wrapper: wrapper() },
      )
      act(() => result.current.doSearch())
      await waitFor(() => expect(result.current.results).toHaveLength(1))
      expect(result.current.results[0].provider).toBe('bandcamp')
      expect(result.current.failedSources).toEqual(['discogs'])
      expect(result.current.error).toBe('')
    })

    it('retries only the failed source, and the notice goes once it answers', async () => {
      let attempts = 0
      const search = searchWhere(() =>
        ++attempts === 1 ? Promise.reject(unavailable) : Promise.resolve([searchResult]),
      )
      setApi({ search })
      const { result } = renderHook(
        () =>
          useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, ['discogs', 'bandcamp']),
        { wrapper: wrapper() },
      )
      act(() => result.current.doSearch())
      await waitFor(() => expect(result.current.failedSources).toEqual(['discogs']))
      act(() => result.current.retrySearch())
      await waitFor(() => expect(result.current.failedSources).toEqual([]))
      expect(search.mock.calls.filter(([, source]) => source === 'bandcamp')).toHaveLength(1)
      expect(search.mock.calls.filter(([, source]) => source === 'discogs')).toHaveLength(2)
    })

    it('flags a Discogs rate limit, the one failure a personal token cures, while others answer', async () => {
      setApi({ search: searchWhere(() => Promise.reject(rateLimited)) })
      const { result } = renderHook(
        () =>
          useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, ['discogs', 'bandcamp']),
        { wrapper: wrapper() },
      )
      act(() => result.current.doSearch())
      await waitFor(() => expect(result.current.discogsRateLimited).toBe(true))
    })

    it('flags a Discogs rate limit when it was the only source', async () => {
      setApi({ search: vi.fn(() => Promise.reject(rateLimited)) })
      const { result } = renderHook(
        () => useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, ['discogs']),
        { wrapper: wrapper() },
      )
      act(() => result.current.doSearch())
      await waitFor(() => expect(result.current.discogsRateLimited).toBe(true))
    })

    describe('waits out a Discogs rate limit instead of failing', () => {
      afterEach(() => vi.useRealTimers())

      // The other catalogs already answered: holding them back behind a source that only
      // needs a moment made the panel look frozen, and calling it failed or empty was a lie.
      it('shows what the others found and counts down to an automatic retry', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        setApi({ search: searchWhere(() => Promise.reject(rateLimited)) })
        const { result } = renderHook(
          () =>
            useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, [
              'discogs',
              'bandcamp',
            ]),
          { wrapper: wrapper() },
        )
        act(() => result.current.doSearch())
        await waitFor(() => expect(result.current.discogsRetryAt).not.toBeNull())
        expect(result.current.results.map((r) => r.provider)).toEqual(['bandcamp'])
        expect(result.current.failedSources).toEqual([])
        const left = (result.current.discogsRetryAt ?? 0) - Date.now()
        expect(left).toBeGreaterThan(RATE_LIMIT_WAITS_MS[0] - 1000)
        expect(left).toBeLessThanOrEqual(RATE_LIMIT_WAITS_MS[0])
      })

      // With nothing from the others, "no matches" would claim Discogs had nothing either.
      it('does not call the search empty or failed while Discogs is still to retry', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        setApi({
          search: vi.fn((_t: string, source: string) =>
            source === 'discogs' ? Promise.reject(rateLimited) : Promise.resolve([]),
          ),
        })
        const { result } = renderHook(
          () =>
            useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, [
              'discogs',
              'bandcamp',
            ]),
          { wrapper: wrapper() },
        )
        act(() => result.current.doSearch())
        await waitFor(() => expect(result.current.discogsRetryAt).not.toBeNull())
        expect(result.current.noResults).toBe(false)
        expect(result.current.error).toBe('')
      })

      it('retries on its own when the wait is over and lists what Discogs then finds', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        let attempts = 0
        const search = searchWhere(() =>
          ++attempts === 1 ? Promise.reject(rateLimited) : Promise.resolve([searchResult]),
        )
        setApi({ search })
        const { result } = renderHook(
          () => useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, ['discogs']),
          { wrapper: wrapper() },
        )
        act(() => result.current.doSearch())
        await waitFor(() => expect(result.current.discogsRetryAt).not.toBeNull())
        expect(result.current.error).toBe('')
        await act(async () => vi.advanceTimersByTime(RATE_LIMIT_WAITS_MS[0]))
        await waitFor(() => expect(result.current.results).toHaveLength(1))
        expect(result.current.discogsRetryAt).toBeNull()
      })

      // An endless loop of retries would hide a limit that is not lifting: after the last
      // wait it is a failure again, with the manual Retry.
      it('gives up after the last automatic retry and names Discogs as failed', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        const search = searchWhere(() => Promise.reject(rateLimited))
        setApi({ search })
        const { result } = renderHook(
          () =>
            useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, [
              'discogs',
              'bandcamp',
            ]),
          { wrapper: wrapper() },
        )
        act(() => result.current.doSearch())
        for (const wait of RATE_LIMIT_WAITS_MS) {
          await waitFor(() => expect(result.current.discogsRetryAt).not.toBeNull())
          await act(async () => vi.advanceTimersByTime(wait))
        }
        await waitFor(() => expect(result.current.failedSources).toEqual(['discogs']))
        expect(result.current.discogsRetryAt).toBeNull()
        expect(search.mock.calls.filter(([, source]) => source === 'discogs')).toHaveLength(
          RATE_LIMIT_WAITS_MS.length + 1,
        )
      })
    })

    it('does not blame the rate limit for a Discogs failure a token would not fix', async () => {
      setApi({ search: searchWhere(() => Promise.reject(new Error('network down'))) })
      const { result } = renderHook(
        () =>
          useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, ['discogs', 'bandcamp']),
        { wrapper: wrapper() },
      )
      act(() => result.current.doSearch())
      await waitFor(() => expect(result.current.failedSources).toEqual(['discogs']))
      expect(result.current.discogsRateLimited).toBe(false)
    })

    it('stays quiet about a source that is not connected', async () => {
      const notConnected = new Error('SURCO_ERR:beatportNotConnected')
      setApi({
        search: vi.fn((_term: string, source: string) =>
          source === 'beatport' ? Promise.reject(notConnected) : Promise.resolve([bandcampHit]),
        ),
      })
      const { result } = renderHook(
        () =>
          useDiscogsBrowser(item({ query: 'some album' }), tr, undefined, ['beatport', 'bandcamp']),
        { wrapper: wrapper() },
      )
      act(() => result.current.doSearch())
      await waitFor(() => expect(result.current.results).toHaveLength(1))
      expect(result.current.failedSources).toEqual([])
    })
  })
})

describe('useDiscogsBrowser releases left in the cache', () => {
  const gc = (): void => {
    setFlagsFromString('--expose-gc')
    ;(runInNewContext('gc') as () => void)()
  }

  it('lets go of the render a finished search was last shown in once another track is open', async () => {
    setApi({
      getRelease: () => Promise.resolve(release),
      search: () => Promise.resolve([searchResult]),
    })
    const Wrapper = wrapper()
    const { result, rerender } = renderHook(
      ({ holder, track }) => {
        const crate = holder.crate ?? []
        return useDiscogsBrowser(track, tr, () => crate.length)
      },
      {
        initialProps: {
          holder: { crate: [] as number[] | null },
          track: item({ query: 'some album' }),
        },
        wrapper: Wrapper,
      },
    )
    const box: { crate: number[] | null } = { crate: new Array(200_000).fill(1) }
    const searchedWith = new WeakRef(box.crate as number[])
    const searched = item({ query: 'some album' })
    rerender({ holder: box, track: searched })
    await waitFor(() => expect(result.current.results.length).toBeGreaterThan(0))
    box.crate = null
    const next = { ...item({ query: 'another record' }), id: 'b', inputPath: '/m/b.wav' }
    for (let i = 0; i < 4; i++) rerender({ holder: { crate: new Array(10).fill(i) }, track: next })
    await new Promise((r) => setTimeout(r, 0))
    gc()

    expect(searchedWith.deref()).toBeUndefined()
  })

  it('lets go of the render a closed release was last shown in', async () => {
    setApi({ getRelease: () => Promise.resolve(release), search: () => Promise.resolve([]) })
    const track = item({ query: 'some album' })
    const Wrapper = wrapper()
    const { result, rerender } = renderHook(
      ({ holder }) => {
        const crate = holder.crate ?? []
        return useDiscogsBrowser(track, tr, () => crate.length)
      },
      { initialProps: { holder: { crate: [] as number[] | null } }, wrapper: Wrapper },
    )
    const box: { crate: number[] | null } = { crate: new Array(200_000).fill(1) }
    const shownWith = new WeakRef(box.crate as number[])
    rerender({ holder: box })
    act(() => result.current.previewRelease(searchResult))
    await waitFor(() => expect(result.current.release).not.toBeNull())
    act(() => result.current.previewRelease(searchResult))
    box.crate = null
    for (let i = 0; i < 4; i++) rerender({ holder: { crate: new Array(10).fill(i) } })
    await new Promise((r) => setTimeout(r, 0))
    gc()

    expect(result.current.release).toBeNull()
    expect(shownWith.deref()).toBeUndefined()
  })
})
