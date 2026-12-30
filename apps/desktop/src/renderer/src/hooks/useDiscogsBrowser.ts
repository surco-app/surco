import {
  type QueryClient,
  skipToken,
  type UseQueryResult,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Release, SearchProviderId, SearchResult } from '../../../shared/types'
import { type MatchCleanup, matchTargetOf, probeReleases, searchHintsFor } from '../lib/autoMatch'
import { releaseQueryOptions } from '../lib/fetchRelease'
import { cleanIpcError, errorKeyOf, mainErrorMessage } from '../lib/ipcError'
import { readLabelPage } from '../lib/labelPage'
import { preRankResults, providerCountsOf, releaseKey, resultFromRelease } from '../lib/release'
import { parseReleaseId } from '../lib/search'
import type { TrackItem } from '../types'

// Search fires this long after typing stops; Enter and the button fire at once.
const DEBOUNCE_MS = 500
// How long the list waits for every source before showing what has answered. Cached, every
// source answers well inside it and the list appears once, whole; cold, Discogs can take
// seven seconds, and the faster sources should not wait on it that long.
export const SEARCH_HOLD_MS = 3000
// How long the panel waits before asking Discogs again after a 429, one entry per automatic
// retry. Discogs counts its limit over a moving minute, so a retry a second later only earns
// another 429; past the last one the limit is not lifting and it reads as a failure again.
export const RATE_LIMIT_WAITS_MS = [10_000, 20_000, 40_000]

// A stable empty array for when no search has answered yet (no search run yet, or
// the query key changed and React Query hasn't refetched). `?? []` would allocate a
// fresh array every render, which the results/providerCounts memos below depend on —
// churning their identity even with no search in flight, and defeating DiscogsPanel's
// memo on every unrelated Editor render (see DiscogsPanel.tsx).
const EMPTY_RESULTS: SearchResult[] = []
// Default for callers that don't pass `providers` (only tests today — Editor.tsx
// always passes settings.searchProviders). A default *parameter* value like
// `providers = ['discogs']` in the signature below would re-allocate on every call
// that omits the argument, same failure mode as EMPTY_RESULTS above.
const DEFAULT_PROVIDERS: SearchProviderId[] = ['discogs']
const EMPTY_PROVIDERS: SearchProviderId[] = []

const resultKey = (r: SearchResult): string => `${r.provider}:${r.id}`

// Folds the per-provider search queries into what the panel reads. Module-level so its
// reference is stable and React Query only re-runs it when a query's state changes.
function searchFn(
  queryClient: QueryClient,
  source: SearchProviderId | 'direct',
  directId: number | null,
  searchTerm: string,
  item: TrackItem,
  cleanup: MatchCleanup,
  userDroveSearch: { readonly current: boolean },
) {
  return async (): Promise<SearchResult[]> => {
    if (source === 'direct') {
      const rel = await queryClient.fetchQuery<Release>(
        releaseQueryOptions({ provider: 'discogs', id: directId as number, title: '' }, 'high'),
      )
      return [resultFromRelease(rel)]
    }
    // A term the user typed (this visit, or committed on an earlier one) is theirs to
    // aim, and drops the file's tags when it names another song; the query the app
    // built always carries them.
    const typed = userDroveSearch.current || item.queryTyped === true
    const hints = searchHintsFor(item, cleanup, typed ? searchTerm : undefined)
    // The panel waits out a Discogs rate limit itself, in sight, so the 429 comes back at once.
    return window.api.search(searchTerm, source, 'high', hints, false)
  }
}

function combineSearches(queries: UseQueryResult<SearchResult[]>[]) {
  const settled =
    queries.length > 0 && queries.every((q) => !q.isFetching && (q.isSuccess || q.isError))
  return {
    arrived: queries.flatMap((q) => (q.data ? [q.data] : [])),
    answeredWith: queries.map((q) => q.data !== undefined),
    fetching: queries.map((q) => q.isFetching),
    answered: queries.filter((q) => !q.isFetching && (q.isSuccess || q.isError)).length,
    settled,
    // One source failing (e.g. Bandcamp's unofficial endpoint) must not sink the search;
    // only every source failing is an error.
    allFailed: settled && queries.every((q) => q.isError),
    firstError: queries.find((q) => q.isError)?.error ?? null,
    errors: queries.map((q) => (q.isError ? q.error : null)),
    retryFailed: () => {
      for (const q of queries) if (q.isError) void q.refetch()
    },
    refetchAll: () => {
      for (const q of queries) void q.refetch()
    },
  }
}

// Cap per provider, not over the merged list: Discogs is ranked ahead of Bandcamp, so a
// single slice would let a wall of Discogs hits push every Bandcamp row past the cap while
// the catalog menu still advertised "Bandcamp n". Keep each provider's first ones in place,
// leaving the global ranked order untouched: a provider just stops contributing once it has
// filled its quota.
function cappedPerProvider(rows: SearchResult[], cap: number): SearchResult[] {
  const perProvider = new Map<SearchProviderId, number>()
  return rows.filter((r) => {
    const seen = perProvider.get(r.provider) ?? 0
    if (seen >= cap) return false
    perProvider.set(r.provider, seen + 1)
    return true
  })
}

export interface DiscogsBrowser {
  query: string
  setQuery: (q: string) => void
  doSearch: () => void
  // Results ready to render.
  results: SearchResult[]
  // One entry per searched catalog (in `providers` order) with its hit count, 0 included,
  // so the catalog menu counts each one whatever this search returned.
  providerCounts: { provider: SearchProviderId; count: number }[]
  // The release whose tracklist is open, or null when none is expanded (or still loading).
  release: Release | null
  // The expanded row's key (`provider:id`), or null when none is expanded. Rows are keyed
  // by provider+id because ids can collide across providers and a Bandcamp release is tied
  // to its result row (its page URL), not to a numeric id.
  openKey: string | null
  // The key (`provider:id`) of the result the probe confirmed holds the file's track, or
  // null when no probe matched. The panel badges that row "Suggested" in place — kept apart
  // from openKey so the badge stays on the probe's pick after the user opens another row.
  suggestedKey: string | null
  suggestedConfident: boolean
  // The enabled catalogs whose answer is still out while others already filled the list, so
  // the panel can say what is still coming instead of the list looking final.
  pendingProviders: SearchProviderId[]
  // How many sources have answered while the list still waits for them, or null once it
  // shows: the skeleton says how far along the search is.
  searchProgress: { answered: number; total: number } | null
  // What answered after the list was shown. It waits here instead of moving the rows being
  // read, and joins them on showHeld. The best match never waits: it takes the top.
  held: { count: number; providers: SearchProviderId[] }
  showHeld: () => void
  // The release stored on the track is loading and the shown list does not hold it, so the
  // panel keeps the top slot for it.
  pinComing: boolean
  // Whether the expanded row's tracklist is still loading, so its row shows a skeleton.
  loading: boolean
  busy: boolean
  // The box holds a term the search has not run yet: the tag read or the typing pause is
  // holding its commit, so the list is about to fill rather than idle.
  searchPending: boolean
  // Changes whenever a new search starts, a retry or a filter change included, so a view
  // frozen under the pointer knows when it belongs to an older search.
  run: string
  // A search that ran and settled with zero rows to show — distinct from the idle,
  // never-searched state so the panel can offer a "no matches" placeholder instead of the
  // "choose an album" hint.
  noResults: boolean
  error: string
  failedSources: SearchProviderId[]
  discogsRateLimited: boolean
  // When the panel asks Discogs again on its own after a rate limit, or null when it is not
  // waiting. While set, Discogs is neither failed nor empty: its answer is still to come.
  discogsRetryAt: number | null
  retrySearch: () => void
  previewRelease: (result: SearchResult) => void
}

// Drives the Editor's Discogs column: the search box, its results, and which release
// is expanded. Search and release loads go through React Query, so a superseded
// search is dropped by its key, releases are cached by id (an auto-open probe, a
// manual preview and a reopen all share one fetch), and a pasted id/URL loads that
// release directly. The Editor remounts per track, so state seeds from item.query;
// a committed term that differs from it is reported through onQueryCommitted so the
// editor can persist the refinement on the track and a switch-back restores it.
export function useDiscogsBrowser(
  item: TrackItem,
  tr: (key: string) => string,
  onQueryCommitted?: (query: string) => void,
  // The catalog sources to search: Settings' less what the column's menu leaves out. Results
  // are merged and re-ranked, so order is irrelevant. Defaults to Discogs so callers that
  // don't pass it (tests) behave as before.
  providers: SearchProviderId[] = DEFAULT_PROVIDERS,
  // How many ranked results to show, from Settings. The auto-match probe scans the full
  // set independently, so trimming the displayed list never costs a suggestion. Defaults
  // high so callers that don't pass it (tests) keep their old behaviour.
  maxResults = 25,
  // Title-cleanup settings (the Naming pattern), so the panel's ranking, hints and
  // auto-probe score against the undressed title exactly like the sweep does.
  cleanup: MatchCleanup = {},
  // "Search by album first", from Settings. The main process applies it to the album hint
  // every search already carries; here it keys the search and ranks the tagged album first.
  searchByAlbumFirst = false,
  // The release-format filter, from Settings. Like album-first, the main process applies
  // it; only its place in the search key lives here.
  formats: string[] = [],
  active = true,
): DiscogsBrowser {
  const queryClient = useQueryClient()
  const onQueryCommittedRef = useRef(onQueryCommitted)
  onQueryCommittedRef.current = onQueryCommitted
  const [query, setQuery] = useState(item.query)
  // The committed search term — set by the debounce while typing, or at once on
  // Enter/the button. Drives the search query key. Seeded from the file's own stored
  // release id (if any) so the panel opens straight to it, exactly like a pasted id —
  // typing afterwards commits a new term and overrides it.
  // The text in the box outranks the id: the panel searches it, so the list always holds what
  // the box says, and the stored release is pinned on top of those results below. Only an empty
  // box, or a file-name guess the tag read is about to replace, opens the id alone.
  const [searchOverStored] = useState(
    () =>
      !!item.meta.discogsReleaseId &&
      item.query.trim() !== '' &&
      (item.queryTyped === true || !item.loadingMeta),
  )
  const [searchTerm, setSearchTerm] = useState(
    searchOverStored ? item.query : (item.meta.discogsReleaseId ?? ''),
  )
  // Which result is expanded. Reading the release itself from the cache (below) keeps
  // a single source of truth that auto-open, preview and reopen all set.
  const [openResult, setOpenResult] = useState<SearchResult | null>(null)
  const [autoProbing, setAutoProbing] = useState(false)
  // The result the probe confirmed holds the file's track, kept apart from openResult: the
  // panel badges this row "Suggested", and that flag must stay on the probe's pick even after
  // the user clicks a different result open. Null until a probe matches, reset per search.
  const [suggested, setSuggested] = useState<SearchResult | null>(null)
  const [suggestedConfident, setSuggestedConfident] = useState(false)

  const loadRelease = useCallback(
    (result: SearchResult) =>
      // The track the user is looking at: high priority so it jumps ahead of the
      // background auto-match sweep at the main process's rate limiter.
      queryClient.fetchQuery<Release>(releaseQueryOptions(result, 'high')),
    [queryClient],
  )

  // Whether the user has taken over the search box this mount (typed in it). Read by
  // the stored-id effect below: a match the sweep writes onto the track must not yank
  // the panel away from a search the user is refining by hand. Hitting Search without
  // editing doesn't count — that re-runs the same query the panel committed itself.
  const userDroveSearch = useRef(false)
  const setQueryTracked = useCallback((q: string) => {
    userDroveSearch.current = true
    setQuery(q)
  }, [])

  // The auto-match sweep can land while the panel is open: it writes the found release
  // id onto the track, but searchTerm seeds from that id only on mount — so the panel
  // kept showing the broad text-search candidates until the user flipped to another
  // track and back. When the id appears mid-mount over a search, its release takes the
  // top of the list, open; with nothing searched yet it seeds the panel like a remount.
  const storedId = item.meta.discogsReleaseId ?? ''
  const seenStoredId = useRef(storedId)
  useEffect(() => {
    const appeared = storedId !== '' && seenStoredId.current === ''
    seenStoredId.current = storedId
    if (!appeared || userDroveSearch.current) return
    // An id matching the release already open is the panel's own doing — the user just
    // applied a track from it (Editor's selectTrack stamps the id). Re-seeding then
    // would collapse the candidate list right after they picked from it; the release
    // is already on screen, so there is nothing to jump to.
    if (openResult?.provider === 'discogs' && String(openResult.id) === storedId) return
    if (!searchTerm.trim()) {
      setSearchTerm(storedId)
      return
    }
    // Switching the search to the id swapped every candidate on screen for that one release:
    // the results appeared and then disappeared. The release takes the top slot instead.
    loadRelease({ provider: 'discogs', id: Number(storedId), title: '' })
      .then((rel) => {
        if (seenStoredId.current !== storedId) return
        const pinned = resultFromRelease(rel)
        setSuggested(pinned)
        setSuggestedConfident(true)
        if (!userOpened.current) setOpenResult(pinned)
      })
      .catch(() => {})
  }, [storedId, openResult, searchTerm, loadRelease])

  // Typing commits the query 500ms after it stops; Enter and the button commit at once
  // through doSearch. Until the user takes over the box, a tag read still in flight holds
  // the commit back: the box holds the file-name guess the read is about to replace, so
  // committing it would fire the very homonym search the re-seed below then has to redo,
  // a noise flash plus a wasted provider call. The read landing re-arms the effect, which
  // then commits the query the panel holds at that point.
  // biome-ignore lint/correctness/useExhaustiveDependencies: query and the tag-read hold are the triggers; the id/item/persist callback are read fresh at commit time, and depending on them would re-arm the debounce on every track edit.
  useEffect(() => {
    if (!userDroveSearch.current && item.loadingMeta) return
    if (!query.trim()) return
    const id = setTimeout(() => {
      setSearchTerm(query)
      if (query !== item.query) onQueryCommittedRef.current?.(query)
    }, DEBOUNCE_MS)
    return () => clearTimeout(id)
  }, [query, item.loadingMeta])

  // The track's own query firms up after mount: import seeds it from the file NAME and
  // the tag read then rebuilds it as "artist title" — on a slow volume that read lands
  // seconds after the editor opened. When the stored query changes under the panel and
  // the user hasn't taken over the box, re-seed exactly as a remount would.
  const seenItemQuery = useRef(item.query)
  useEffect(() => {
    const changed = item.query !== seenItemQuery.current
    seenItemQuery.current = item.query
    if (!changed || userDroveSearch.current) return
    setQuery(item.query)
  }, [item.query])

  // A pasted release id/URL loads that release directly instead of searching (Discogs only,
  // the one source with id-addressable releases). Otherwise each enabled provider is its own
  // query, so a fast source fills the list while a slow one is still walking its ladder.
  // The ignore words belong in every key even though the stripping happens in the main
  // process: the term the user sees doesn't change when they add a word in Settings, and
  // with staleTime Infinity the same key would keep serving the pre-setting miss. The
  // album-first setting and the format filter join them for the same reason. The album itself stays out, like
  // the artist and title: typing in the Album field would fire a search per keystroke.
  // A bare number is an id only when the user typed it or it is the track's stored id; one
  // the app built from a file named "1999.mp3" is a text search like any other query.
  const bareNumber = /^\d+$/.test(searchTerm.trim())
  const numberIsId =
    userDroveSearch.current || item.queryTyped === true || searchTerm.trim() === storedId
  const directId = bareNumber && !numberIsId ? null : parseReleaseId(searchTerm)
  const sources: (SearchProviderId | 'direct')[] = directId !== null ? ['direct'] : providers
  const searchQueries = useQueries({
    queries: sources.map((source) => ({
      queryKey: [
        'search',
        searchTerm,
        source,
        item.id,
        cleanup.ignoreWords ?? [],
        searchByAlbumFirst,
        formats,
      ],
      queryFn: searchFn(queryClient, source, directId, searchTerm, item, cleanup, userDroveSearch),
      enabled: active && searchTerm.trim() !== '',
    })),
    combine: combineSearches,
  })
  const {
    arrived,
    answeredWith,
    fetching,
    answered,
    settled,
    allFailed,
    firstError,
    errors,
    refetchAll,
  } = searchQueries

  // One run of the search: the term with everything else that keys it, plus a bump when the
  // same term is run again. The hold, the frozen order and the top slot reset per run.
  const [rerun, setRerun] = useState(0)
  const runKey = JSON.stringify([
    searchTerm,
    cleanup.ignoreWords ?? [],
    searchByAlbumFirst,
    formats,
    rerun,
  ])
  const userOpened = useRef(false)
  const [heldOutFor, setHeldOutFor] = useState<string | null>(null)
  useEffect(() => {
    if (!searchTerm.trim()) return
    const id = setTimeout(() => setHeldOutFor(runKey), SEARCH_HOLD_MS)
    return () => clearTimeout(id)
  }, [runKey, searchTerm])
  // The list shows once every source has answered, or once the hold has passed with
  // something to show; until then the panel keeps its skeleton.
  const revealed = settled || (heldOutFor === runKey && arrived.length > 0)

  // The rows are ranked once, when the list shows, and keep that order. What answers later
  // is held apart rather than slid in among rows already being read; showHeld places it in
  // its ranked spot, after the best-ranked row above it, when the user asks for it.
  const [mergeAsked, setMergeAsked] = useState(0)
  // `waitedFor` names the catalogs that had brought nothing yet when the list showed: only
  // their rows are late. A catalog ticked on in the menu afterwards was asked for, so its
  // rows go straight in.
  const shownOrder = useRef<{
    run: string
    keys: string[] | null
    merged: number
    waitedFor: SearchProviderId[]
  }>({
    run: '',
    keys: null,
    merged: 0,
    waitedFor: [],
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: the arrived answers, the run, the reveal and the merge request are the triggers; the file's title/artist/album, the album-first setting, whether the user typed the term and which catalogs had answered are read at rank time, like the probe, so editing a tag doesn't reshuffle the list.
  const { shown, late } = useMemo(() => {
    if (!revealed || arrived.length === 0) return { shown: EMPTY_RESULTS, late: EMPTY_RESULTS }
    const target = matchTargetOf(item, cleanup)
    const typed = userDroveSearch.current || item.queryTyped === true
    const ranked = preRankResults(arrived.flat(), {
      title: target.title,
      artist: item.meta.artist,
      album: searchByAlbumFirst ? item.meta.album : undefined,
      year: typed ? searchHintsFor(item, cleanup, searchTerm).year : target.year,
      typed: typed ? searchTerm : undefined,
    })
    const rankedKeys = ranked.map(resultKey)
    const sameRun = shownOrder.current.run === runKey
    const before = sameRun ? shownOrder.current.keys : null
    let keys = before?.filter((k) => rankedKeys.includes(k)) ?? []
    let waitedFor = sameRun ? shownOrder.current.waitedFor : []
    // Nothing on screen yet (the reveal, or a reveal that showed no rows) has nothing to
    // disturb: everything that answered goes in, in ranked order.
    if (keys.length === 0) {
      keys = [...rankedKeys]
      waitedFor = sources.filter(
        (p, i): p is SearchProviderId => p !== 'direct' && !answeredWith[i],
      )
    } else {
      const mergeAll = mergeAsked !== shownOrder.current.merged
      for (const [i, k] of rankedKeys.entries()) {
        if (keys.includes(k)) continue
        if (!mergeAll && waitedFor.includes(ranked[i].provider)) continue
        const above = rankedKeys.slice(0, i).findLast((x) => keys.includes(x))
        keys.splice(above === undefined ? 0 : keys.indexOf(above) + 1, 0, k)
      }
    }
    shownOrder.current = { run: runKey, keys, merged: mergeAsked, waitedFor }
    const byKey = new Map(ranked.map((r) => [resultKey(r), r]))
    const shownSet = new Set(keys)
    return {
      shown: keys.map((k) => byKey.get(k) as SearchResult),
      late: ranked.filter((r) => !shownSet.has(resultKey(r))),
    }
  }, [arrived, runKey, revealed, mergeAsked])
  const showHeld = useCallback(() => setMergeAsked((n) => n + 1), [])

  // A catalog turned off in the menu takes its best match and its open row with it: left
  // pinned and open, the user could apply a release from a catalog they just excluded.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the catalogs change; the open row and the pick are read as they stand then.
  useEffect(() => {
    if (directId !== null) return
    if (openResult && !providers.includes(openResult.provider)) setOpenResult(null)
    if (suggested && !providers.includes(suggested.provider)) {
      setSuggested(null)
      setSuggestedConfident(false)
    }
  }, [providers])

  // The release the probe or the sweep picked leads the list, open, wherever its source
  // ranked it and whenever it answered: it is the one the user came for.
  const suggestedKeyOf = suggested ? resultKey(suggested) : null
  const pickPlace = useRef<{ of: string; place: 'top' | 'trade' | 'stay' } | null>(null)
  const onScreenRun = useRef<string | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the open row and the run are read as they stand when the pick lands.
  const allResults = useMemo(() => {
    if (!suggested || !suggestedKeyOf) {
      pickPlace.current = null
      return shown
    }
    if (shown.length === 0 && late.length === 0) return shown
    const pinned =
      shown.find((r) => resultKey(r) === suggestedKeyOf) ??
      late.find((r) => resultKey(r) === suggestedKeyOf) ??
      suggested
    // Settled once for each pick as it lands: rows merged later never change it. In a
    // list already on screen the pick trades places with the first row: moved up past the
    // others, it pushed each of them down a row. One of the two open by the user's hand, both
    // stay where they are. A list not shown yet has nothing to disturb, and a pick it does not
    // show can only be added, so there it goes on top of the ranked order.
    const visible = cappedPerProvider(shown, maxResults)
    const at = visible.findIndex((r) => resultKey(r) === suggestedKeyOf)
    const of = `${runKey} ${suggestedKeyOf}`
    if (pickPlace.current?.of !== of) {
      const openedByHand = userOpened.current && openResult ? resultKey(openResult) : null
      const place =
        onScreenRun.current !== runKey || at < 0
          ? 'top'
          : openedByHand === suggestedKeyOf || openedByHand === resultKey(visible[0])
            ? 'stay'
            : 'trade'
      pickPlace.current = { of, place }
    }
    const { place } = pickPlace.current
    if (place === 'stay') return shown
    if (place === 'top' || at < 0)
      return [pinned, ...shown.filter((r) => resultKey(r) !== suggestedKeyOf)]
    const past = shown.filter((r) => !visible.includes(r))
    visible[at] = visible[0]
    visible[0] = pinned
    return [...visible, ...past]
  }, [shown, late, suggested, suggestedKeyOf, maxResults])
  useEffect(() => {
    if (shown.length > 0) onScreenRun.current = runKey
  }, [shown, runKey])
  // Counted against each source's cap, so the button never promises rows the list won't show.
  const held = useMemo(() => {
    const room = new Map<SearchProviderId, number>()
    for (const r of allResults) room.set(r.provider, (room.get(r.provider) ?? maxResults) - 1)
    const waiting = late.filter((r) => {
      if (resultKey(r) === suggestedKeyOf) return false
      const left = room.get(r.provider) ?? maxResults
      room.set(r.provider, left - 1)
      return left > 0
    })
    return {
      count: waiting.length,
      providers: providers.filter((p) => waiting.some((r) => r.provider === p)),
    }
  }, [allResults, late, suggestedKeyOf, providers, maxResults])
  const direct = directId !== null && settled ? (allResults[0] ?? null) : null
  const pendingProviders = useMemo(
    () =>
      directId === null && arrived.length > 0
        ? providers.filter((_, i) => fetching[i])
        : EMPTY_PROVIDERS,
    [directId, arrived, providers, fetching],
  )
  const searchProgress = useMemo(
    () =>
      directId === null && searchTerm.trim() !== '' && !revealed
        ? { answered, total: providers.length }
        : null,
    [directId, searchTerm, revealed, answered, providers.length],
  )
  // Each source counts the rows the list can show it, never more than the cap: a count
  // past it names results the user has no way to reach.
  const providerCounts = useMemo(
    () =>
      providerCountsOf(allResults, providers).map((p) => ({
        ...p,
        count: Math.min(p.count, maxResults),
      })),
    [allResults, providers, maxResults],
  )
  const results = useMemo(() => cappedPerProvider(allResults, maxResults), [allResults, maxResults])

  const doSearch = useCallback(() => {
    if (!query.trim()) return
    // Re-running the search with the same term must refetch explicitly: the term (and
    // so the query key) doesn't change, and a failed search — a 429 from the limiter,
    // a network blip — would otherwise be stuck in error until the text is edited.
    if (query === searchTerm) {
      refetchAll()
      setRerun((n) => n + 1)
    } else setSearchTerm(query)
    if (query !== item.query) onQueryCommittedRef.current?.(query)
  }, [query, searchTerm, refetchAll, item.query])

  // A new search closes whatever was open before its results land, so the panel never
  // shows a release left over from the previous query.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the run is the deliberate trigger — resetting the open release on each new search is the point.
  useEffect(() => {
    setOpenResult(null)
    setSuggested(null)
    setSuggestedConfident(false)
    userOpened.current = false
  }, [runKey])
  const [pinFailedFor, setPinFailedFor] = useState<string | null>(null)
  const latestRun = useRef(runKey)
  latestRun.current = runKey
  // A run the user didn't type this mount keeps the stored release on top, decided when the
  // run starts: an id stamped mid-run is the stored-id effect's to handle.
  const pinFor = useRef({ run: '', pin: false })
  if (pinFor.current.run !== runKey)
    pinFor.current = {
      run: runKey,
      pin: storedId !== '' && directId === null && !userDroveSearch.current,
    }
  const storedPinRun = pinFor.current.pin && searchTerm.trim() !== '' ? runKey : null
  // biome-ignore lint/correctness/useExhaustiveDependencies: per run, for the run it pins; the id is read as it stood when the run started.
  useEffect(() => {
    if (storedPinRun === null || !active) return
    loadRelease({ provider: 'discogs', id: Number(storedId), title: '' })
      .then((rel) => {
        if (latestRun.current !== storedPinRun) return
        const pinned = resultFromRelease(rel)
        setSuggested(pinned)
        setSuggestedConfident(true)
        if (!userOpened.current) setOpenResult(pinned)
      })
      .catch(() => setPinFailedFor(storedPinRun))
  }, [storedPinRun, active])

  // Once every source has answered, open the first result that confidently holds the
  // file's track (or the directly-loaded release), so the user lands on the right album.
  // It waits for all of them so the pick weighs every catalog, and a row the user already
  // opened by hand stays open: the pick is then only flagged. A newer search supersedes an
  // in-flight probe via the cleanup flag; editing the file's tags does not re-run it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the settled result list and the run (a repeated search answers from cache, already settled); item.meta/duration are read at probe time, not triggers — depending on them would re-probe on every keystroke.
  useEffect(() => {
    if (!settled || allFailed) return
    if (direct !== null) {
      setOpenResult(direct)
      return
    }
    if (!item.meta.title.trim() || runKey === storedPinRun) return
    let cancelled = false
    setAutoProbing(true)
    ;(async () => {
      const m = await probeReleases(
        [...allResults, ...late],
        matchTargetOf(item, cleanup),
        // 'review' is enough here: the probe only opens (highlights) the release for
        // the user's own click, it never writes anything.
        { loadRelease, accepts: (tier) => tier !== 'low', cancelled: () => cancelled },
      )
      if (!cancelled && m) {
        setOpenResult((current) => current ?? m.result)
        setSuggested(m.result)
        setSuggestedConfident(m.tier === 'high')
      }
    })().finally(() => {
      if (!cancelled) setAutoProbing(false)
    })
    return () => {
      cancelled = true
      // The superseding run may take an early-return path that never touches the flag
      // (a pasted release id, an empty title) while this run's finally is skipped as
      // cancelled — without this reset `busy` latches true and disables the Search
      // button until the editor remounts.
      setAutoProbing(false)
    }
  }, [settled, allFailed, direct, loadRelease, runKey])

  const releaseQuery = useQuery({
    queryKey: releaseKey(openResult),
    queryFn: openResult ? releaseQueryOptions(openResult, 'high').queryFn : skipToken,
    enabled: openResult !== null,
  })
  const loaded = openResult !== null ? releaseQuery.data : undefined
  // Keyed on the trimmed artist: the album grid keys its hand corrections on this identity,
  // so an Artist edit that leaves the reading as it was must not hand back a new release.
  const fileArtist = item.meta.artist?.trim()
  const release = useMemo(
    () => (loaded ? readLabelPage(loaded, fileArtist) : null),
    [loaded, fileArtist],
  )

  // A click previews (expands) a result; clicking the open one collapses it again.
  const previewRelease = useCallback((result: SearchResult) => {
    userOpened.current = true
    setOpenResult((current) =>
      current && current.provider === result.provider && current.id === result.id ? null : result,
    )
  }, [])

  // A 429 from Discogs is a wait, not a failure: the list shows what the others found and the
  // panel asks Discogs again on its own, a little later each time, before giving up. The
  // count is per run, so a new search starts with every retry again.
  const discogsFailure = errors[sources.indexOf('discogs')]
  const discogsRateLimited =
    settled &&
    discogsFailure instanceof Error &&
    errorKeyOf(cleanIpcError(discogsFailure.message)) === 'discogsRateLimit'
  const [limitRetries, setLimitRetries] = useState({ run: '', used: 0 })
  const retriesUsed = limitRetries.run === runKey ? limitRetries.used : 0
  const discogsWait =
    discogsRateLimited && retriesUsed < RATE_LIMIT_WAITS_MS.length
      ? RATE_LIMIT_WAITS_MS[retriesUsed]
      : null
  const [discogsRetryAt, setDiscogsRetryAt] = useState<number | null>(null)
  const { retryFailed } = searchQueries
  const retryFailedRef = useRef(retryFailed)
  retryFailedRef.current = retryFailed
  useEffect(() => {
    if (discogsWait === null) {
      setDiscogsRetryAt(null)
      return
    }
    setDiscogsRetryAt(Date.now() + discogsWait)
    const id = setTimeout(() => {
      setLimitRetries({ run: runKey, used: retriesUsed + 1 })
      retryFailedRef.current()
    }, discogsWait)
    return () => clearTimeout(id)
  }, [discogsWait, runKey, retriesUsed])
  const failed = allFailed && discogsWait === null

  const openKey = openResult ? `${openResult.provider}:${openResult.id}` : null
  const suggestedKey = suggestedKeyOf
  const pinComing =
    revealed &&
    !failed &&
    suggested === null &&
    storedPinRun !== null &&
    pinFailedFor !== runKey &&
    !cappedPerProvider(shown, maxResults).some(
      (r) => r.provider === 'discogs' && String(r.id) === storedId,
    )
  const loading = releaseQuery.isFetching
  const searching = fetching.some(Boolean)
  const busy = searching || autoProbing || releaseQuery.isFetching
  const searchPending = query.trim() !== '' && query !== searchTerm
  // A search that ran and settled with nothing to show — the searched-but-empty case, kept
  // distinct from the never-searched-yet idle state so the panel can say "no matches" instead
  // of the "choose an album" hint.
  const noResults =
    settled && !failed && discogsWait === null && results.length === 0 && held.count === 0
  // A refused token or a rate limit is thrown by the main process, which has no
  // i18next instance to phrase it — those arrive stamped with a key and are resolved
  // here; anything else keeps the provider's own wording.
  const error = failed
    ? mainErrorMessage(firstError, tr, tr('editor.searchError'))
    : releaseQuery.isError
      ? mainErrorMessage(releaseQuery.error, tr, tr('editor.releaseError'))
      : ''
  const refetchRelease = releaseQuery.refetch
  const releaseFailed = releaseQuery.isError
  const retrySearch = useCallback(() => {
    retryFailed()
    if (releaseFailed) void refetchRelease()
  }, [retryFailed, releaseFailed, refetchRelease])

  const failedSources = useMemo(
    () =>
      settled && !failed
        ? sources.filter((source, i): source is SearchProviderId => {
            const failure = errors[i]
            if (source === 'direct' || !failure) return false
            if (source === 'discogs' && discogsWait !== null) return false
            const raw = failure instanceof Error ? cleanIpcError(failure.message) : ''
            return errorKeyOf(raw) !== 'beatportNotConnected'
          })
        : EMPTY_PROVIDERS,
    [settled, failed, sources, errors, discogsWait],
  )

  // Memoized so the hook's own consumers (DiscogsPanel, wrapped in memo — see
  // DiscogsPanel.tsx) don't reconcile on every Editor render: without this the
  // return value is a fresh object literal every time, defeating that memo even
  // though every field/callback inside it is itself already stable.
  return useMemo(
    () => ({
      query,
      setQuery: setQueryTracked,
      doSearch,
      results,
      providerCounts,
      release,
      openKey,
      suggestedKey,
      suggestedConfident,
      pendingProviders,
      searchProgress,
      held,
      showHeld,
      pinComing,
      loading,
      busy,
      searchPending,
      run: runKey,
      noResults,
      error,
      failedSources,
      discogsRateLimited,
      discogsRetryAt,
      retrySearch,
      previewRelease,
    }),
    [
      query,
      setQueryTracked,
      doSearch,
      results,
      providerCounts,
      release,
      openKey,
      suggestedKey,
      suggestedConfident,
      pendingProviders,
      searchProgress,
      held,
      showHeld,
      pinComing,
      loading,
      busy,
      searchPending,
      runKey,
      noResults,
      error,
      failedSources,
      discogsRateLimited,
      discogsRetryAt,
      retrySearch,
      previewRelease,
    ],
  )
}
