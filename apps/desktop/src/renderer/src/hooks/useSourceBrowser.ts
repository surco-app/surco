import { type QueryClient, skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ALL_TRACKS_ID } from '../../../shared/allTracks'
import { DJ_PROGRAMS, type DjProgram, programOf, RAIL_PROGRAMS } from '../../../shared/djProgram'
import type { GridReviewEntry } from '../../../shared/gridReview'
import { MATCHING_ID } from '../../../shared/matching'
import { PREPARE_ID, type PreparedLists } from '../../../shared/prepare'
import { RECENTLY_ADDED_ID } from '../../../shared/recentlyAdded'
import { TO_REVIEW_ID, type ToReviewEntry } from '../../../shared/toReview'
import type { PlaylistSource, SourceNode, SourcePlaylistEntry } from '../../../shared/types'
import {
  distinctTracks,
  joinStretches,
  musicEntries,
  musicTree,
  withReadCounts,
} from '../lib/appleMusicSource'
import { matchingEntriesFor } from '../lib/matchingPaths'
import { takeOwnRemoval } from '../lib/ownRemovals'
import { preparedEntriesFor } from '../lib/prepare'
import { openDuringRun, useReviewRun } from '../lib/reviewRun'
import { SOURCE_PROGRAMS, SOURCE_READ } from '../lib/sourcePrograms'
import { keepOpenRows, toReviewEntriesFor } from '../lib/toReview'
import { useProgramsAvailable } from './useProgramsAvailable'
import { useRekordboxMatching } from './useRekordboxMatching'

const NO_PAIRS: readonly (readonly [string, string])[] = []
const NO_REPLACED: readonly ToReviewEntry[] = []
const NO_GRIDS: readonly GridReviewEntry[] = []
const NO_PATHS: ReadonlySet<string> = new Set()
const NO_PREPARED: PreparedLists = {}
const NO_ENTRIES: SourcePlaylistEntry[] = []

import { useStableCallback } from './useStableCallback'
import { useWindowFocus } from './useWindowFocus'

export interface SourceBrowser {
  sources: PlaylistSource[]
  source: PlaylistSource | null
  playlist: { id: string; name: string; folders: string[] } | null
  playlistPending: boolean
  tree: SourceNode[] | undefined
  treeFailed: boolean
  treeFetching: boolean
  // To review's node waits on the whole collection, read about a second after the library.
  toReviewReading: boolean
  // The open program's prepare list as its library holds it, empty until the collection is read.
  prepared: SourcePlaylistEntry[]
  libraryMissing: boolean
  entries: SourcePlaylistEntry[] | undefined
  entriesLoading: boolean
  entriesFailed: boolean
  entriesFetching: boolean
  canInsertSeparator: boolean
  selectSource: (source: PlaylistSource | null) => void
  selectPlaylist: (node: SourceNode, folders: string[]) => void
  openPlaylist: (source: PlaylistSource, node: SourceNode, folders: string[]) => void
  loadTrees: () => Promise<{ source: PlaylistSource; tree: SourceNode[] }[]>
  // What a list holds now, without opening it: Music's as it was last read, since opening its
  // tab reads it again. Empty for one that cannot be opened.
  readList: (source: PlaylistSource, id: string) => Promise<SourcePlaylistEntry[]>
}

function findNode(nodes: SourceNode[], id: string): SourceNode | undefined {
  for (const n of nodes) {
    if (n.id === id) return n
    const inside = n.children && findNode(n.children, id)
    if (inside) return inside
  }
  return undefined
}

function readTree(source: PlaylistSource, allTracksName: string): Promise<SourceNode[]> {
  return source === 'appleMusic'
    ? window.api.loadAppleMusicPlaylists().then((lists) => musicTree(lists, allTracksName))
    : SOURCE_READ[source].tree()
}

// Music lists its playlists in 1.8 s on a good day; the list kept from last time shows at
// once and the fresh one replaces it.
async function readMusicTree(
  allTracksName: string,
  onLastRead: (tree: SourceNode[]) => void,
): Promise<SourceNode[]> {
  const listing = window.api.loadAppleMusicPlaylists()
  const last = await window.api.loadAppleMusicPlaylistsCached()
  if (last) onLastRead(musicTree(last, allTracksName))
  return musicTree(await listing, allTracksName)
}

// Music's playlists change in Music, not while Surco is in front, and reading them again
// cost up to 19 s (measured 01/11): they are read again when the Music tab is opened, and
// the window getting the focus back leaves them alone.
const notMusic = (query: { queryKey: readonly unknown[] }): boolean =>
  query.queryKey[1] !== 'appleMusic'

const MUSIC_STRETCH = 200

async function readMusicPlaylist(
  id: string,
  signal: AbortSignal,
  onLastRead: (entries: SourcePlaylistEntry[]) => void,
  readStretch = window.api.loadAppleMusicPlaylistTracks,
): Promise<SourcePlaylistEntry[]> {
  const reading = window.api.loadAppleMusicLibraryPlaylistTracks(id)
  const last = await window.api.loadAppleMusicPlaylistCached(id)
  if (last) onLastRead(musicEntries(last))
  const whole = await reading
  if (whole) return musicEntries(whole)
  let read = await readStretch(id, 1, MUSIC_STRETCH)
  const total = read.total ?? 0
  for (let from = MUSIC_STRETCH + 1; from <= total; from += MUSIC_STRETCH) {
    signal.throwIfAborted()
    const to = from + MUSIC_STRETCH - 1
    const stretch = await readStretch(id, from, to).catch((err: unknown) => {
      if (signal.aborted) throw err
      return readStretch(id, from, to)
    })
    read = joinStretches(read, stretch)
  }
  return musicEntries(read)
}

export function readPlaylist(source: PlaylistSource, id: string): Promise<SourcePlaylistEntry[]> {
  return source === 'appleMusic'
    ? window.api.loadAppleMusicPlaylistTracks(id).then(musicEntries)
    : SOURCE_READ[source].playlist(id)
}

// A set's tracks read afresh, outside the list's cache: the cache can hold last session's
// Music list while a read runs or after one failed, and its read is cancelled when the list
// moves on. Music is read from its library first, as the list reads it, and failing that in
// stretches that wait their turn behind the list's reads instead of dropping them.
export function readPlaylistAfresh(
  source: PlaylistSource,
  id: string,
  signal: AbortSignal,
): Promise<SourcePlaylistEntry[]> {
  return source === 'appleMusic'
    ? readMusicPlaylist(id, signal, () => {}, window.api.loadAppleMusicPlaylistTracksInTurn)
    : readPlaylist(source, id)
}

// The query functions below are built at module level, never inline in a render: the query
// cache keeps a query's function for the whole session, and one made inside a render keeps
// that render, and App's behind it, in memory.
export const readAllTracksOf = (source: PlaylistSource) => () => readPlaylist(source, ALL_TRACKS_ID)

const readTreeOf =
  (of: PlaylistSource, allTracks: string, client: QueryClient, queryKey: unknown[]) => () =>
    of === 'appleMusic'
      ? readMusicTree(allTracks, (last: SourceNode[]) => {
          if (client.getQueryData(queryKey) === undefined) client.setQueryData(queryKey, last)
        })
      : readTree(of, allTracks)

const readRecentCountOf = (source: PlaylistSource) => () =>
  source === 'appleMusic'
    ? window.api.loadAppleMusicRecentCount()
    : SOURCE_READ[source].recentCount()

const readTrackCountOf = (program: DjProgram) => () => SOURCE_READ[program].trackCount()

const readEntriesOf =
  (source: PlaylistSource, id: string, client: QueryClient, queryKey: unknown[]) =>
  ({ signal }: { signal: AbortSignal }) => {
    if (source !== 'appleMusic') return readPlaylist(source, id)
    return readMusicPlaylist(id, signal, (last) => {
      if (client.getQueryData(queryKey) === undefined) client.setQueryData(queryKey, last)
    })
  }

// Which source and playlist the list is showing, and their data. The DJ library is the
// single truth, so nothing here is kept beyond the session: the tree and the open playlist
// are re-read whenever Surco gets the focus back, which is when a change made in rekordbox
// can have happened; Music's, when its tab is opened (see notMusic). Null source is the working list every import has always used.
// Each source keeps the playlist it had open, so leaving for another source and coming
// back finds the set where the DJ left it.
export function useSourceBrowser({
  onPlaylistGone,
  hiddenSources,
  matchingPathPairs = NO_PAIRS,
  libraryFolders = null,
  replacedEntries = NO_REPLACED,
  gridReviews = NO_GRIDS,
  selectedPaths = NO_PATHS,
  toReviewShown = true,
  player = false,
  preparedLists = NO_PREPARED,
}: {
  onPlaylistGone: (name: string, source: PlaylistSource) => void
  hiddenSources: PlaylistSource[]
  matchingPathPairs?: readonly (readonly [string, string])[]
  libraryFolders?: readonly string[] | null
  replacedEntries?: readonly ToReviewEntry[]
  gridReviews?: readonly GridReviewEntry[]
  selectedPaths?: ReadonlySet<string>
  toReviewShown?: boolean
  // The decks are on screen: they draw no To review row, nor read the collection to count it,
  // and leave a To review left open for the player to move off.
  player?: boolean
  preparedLists?: PreparedLists
}): SourceBrowser {
  const queryClient = useQueryClient()
  const { t: tr } = useTranslation()
  const onPlaylistGoneRef = useRef(onPlaylistGone)
  onPlaylistGoneRef.current = onPlaylistGone
  const [picked, setSource] = useState<PlaylistSource | null>(null)
  const source = picked && !hiddenSources.includes(picked) ? picked : null
  const [playlists, setPlaylists] = useState<
    Partial<Record<PlaylistSource, NonNullable<SourceBrowser['playlist']>>>
  >({})
  const isMac = window.api.platform === 'darwin'

  const found = useProgramsAvailable()
  const sources = useMemo<PlaylistSource[]>(() => {
    return [
      ...(isMac ? (['appleMusic'] as const) : []),
      ...RAIL_PROGRAMS.filter((p) => found[p]),
    ].filter((s) => !hiddenSources.includes(s))
  }, [isMac, found, hiddenSources])

  const treeQuery = (of: PlaylistSource | null) => {
    const queryKey = ['source-tree', of]
    return {
      queryKey,
      queryFn: readTreeOf(of as PlaylistSource, tr('sources.allTracks'), queryClient, queryKey),
      staleTime: Number.POSITIVE_INFINITY,
    }
  }
  const tree = useQuery({ ...treeQuery(source), enabled: source !== null })
  const program = source === 'appleMusic' ? null : source
  const hasRecent = source !== null
  const recent = useQuery({
    queryKey: ['source-tree', source, 'recent'],
    queryFn: readRecentCountOf(source as PlaylistSource),
    enabled: hasRecent,
    staleTime: Number.POSITIVE_INFINITY,
  })
  // Music's tree carries its own All tracks: the library playlist, under Music's own ID.
  const all = useQuery({
    queryKey: ['source-tree', source, 'all'],
    queryFn: readTrackCountOf(program as DjProgram),
    enabled: program !== null,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const matching = useRekordboxMatching(program === 'rekordbox')
  const otherProgram = program !== null && program !== 'rekordbox'
  // To review lists rows of All tracks, so the collection is read once for both lists, and
  // only while a replaced track or a grid is still to review in this program and the row is
  // shown.
  const reviewHere =
    toReviewShown &&
    !player &&
    program !== null &&
    (replacedEntries.some((entry) => entry.pending.includes(program)) ||
      gridReviews.some((entry) => programOf(entry.contentId) === program))
  // Prepare lists rows of All tracks too, and the decks show it: it is the set being built.
  const prepareList = program === null ? undefined : preparedLists[program]
  const prepareHere = (prepareList?.length ?? 0) > 0
  const allForMatching = useQuery({
    queryKey: ['source-playlist', source, ALL_TRACKS_ID],
    queryFn: readAllTracksOf(source as PlaylistSource),
    enabled: (otherProgram && matchingPathPairs.length > 0) || reviewHere || prepareHere,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const otherMatchingEntries = useMemo(
    () =>
      !otherProgram
        ? undefined
        : matchingPathPairs.length === 0
          ? []
          : allForMatching.data && matchingEntriesFor(allForMatching.data, matchingPathPairs),
    [otherProgram, matchingPathPairs, allForMatching.data],
  )
  const toReviewEntries = useMemo(
    () =>
      program === null
        ? undefined
        : !reviewHere
          ? []
          : allForMatching.data &&
            toReviewEntriesFor(allForMatching.data, replacedEntries, program, gridReviews),
    [program, reviewHere, replacedEntries, gridReviews, allForMatching.data],
  )
  const reviewCount = toReviewEntries?.length ?? 0
  const prepareEntries = useMemo(
    () =>
      !prepareList?.length
        ? NO_ENTRIES
        : allForMatching.data && preparedEntriesFor(allForMatching.data, prepareList),
    [prepareList, allForMatching.data],
  )
  const prepareCount = prepareEntries?.length ?? 0
  const otherCount = otherMatchingEntries?.filter((e) => !e.separator).length
  const matchingCount =
    program === 'rekordbox'
      ? matching.data && new Set(matching.data.flat()).size
      : otherCount && otherCount > 0
        ? otherCount
        : undefined
  // A DJ program opens on All tracks, the first list of its tree. Music's tree starts with
  // Recently added, its library playlist below it, so Music opens on that.
  const startingPlaylist = useMemo(
    () =>
      program !== null
        ? (all.data ?? 0) > 0
          ? { id: ALL_TRACKS_ID, name: tr('sources.allTracks'), folders: [] }
          : null
        : (recent.data ?? 0) > 0
          ? { id: RECENTLY_ADDED_ID, name: tr('sources.recentlyAdded'), folders: [] }
          : null,
    [program, recent.data, all.data, tr],
  )
  const playlist = source ? (playlists[source] ?? (hasRecent ? startingPlaylist : null)) : null
  const reviewOpen = program !== null && playlist?.id === TO_REVIEW_ID
  const shownReview = useRef<SourcePlaylistEntry[] | undefined>(undefined)
  const run = useReviewRun()
  const reviewRows = useMemo(() => {
    const rows =
      reviewOpen && toReviewEntries
        ? keepOpenRows(
            shownReview.current ?? [],
            toReviewEntries,
            openDuringRun(selectedPaths, run),
          )
        : toReviewEntries
    shownReview.current = reviewOpen ? rows : undefined
    return rows
  }, [reviewOpen, toReviewEntries, selectedPaths, run])
  const prepareOpen = program !== null && playlist?.id === PREPARE_ID
  // Surco's own rows stand over the DJ's playlists from the start and their counts fill in: each
  // coming in with its count moved every playlist down. One whose read fails goes.
  const holdsAll = program !== null && !all.isLoadingError
  const holdsRecent = !recent.isLoadingError
  const holdsMatching = program === 'rekordbox' && !matching.isLoadingError
  const holdsReview = reviewHere && allForMatching.isPending
  const holdsPrepare = prepareHere && allForMatching.isPending
  const shownTree = useMemo(
    () =>
      hasRecent && tree.data
        ? [
            ...(holdsAll
              ? [
                  {
                    id: ALL_TRACKS_ID,
                    name: tr('sources.allTracks'),
                    kind: 'playlist' as const,
                    count: all.data,
                  },
                ]
              : []),
            ...(holdsRecent
              ? [
                  {
                    id: RECENTLY_ADDED_ID,
                    name: tr('sources.recentlyAdded'),
                    kind: 'playlist' as const,
                    count: recent.data,
                  },
                ]
              : []),
            ...(holdsReview || (toReviewShown && (reviewRows?.length ?? 0) > 0)
              ? [
                  {
                    id: TO_REVIEW_ID,
                    name: tr('sources.toReview'),
                    kind: 'playlist' as const,
                    count: holdsReview ? undefined : reviewCount,
                  },
                ]
              : []),
            ...(holdsPrepare || prepareCount > 0
              ? [
                  {
                    id: PREPARE_ID,
                    name: tr('sources.prepare'),
                    kind: 'playlist' as const,
                    count: holdsPrepare ? undefined : prepareCount,
                  },
                ]
              : []),
            ...(holdsMatching || matchingCount !== undefined
              ? [
                  {
                    id: MATCHING_ID,
                    name: tr('sources.matching'),
                    kind: 'playlist' as const,
                    count: matchingCount,
                  },
                ]
              : []),
            ...tree.data,
          ]
        : tree.data,
    [
      hasRecent,
      tree.data,
      holdsAll,
      holdsRecent,
      holdsMatching,
      holdsReview,
      holdsPrepare,
      all.data,
      recent.data,
      toReviewShown,
      reviewRows,
      reviewCount,
      prepareCount,
      matchingCount,
      tr,
    ],
  )
  const otherMatchingOpen = otherProgram && playlist?.id === MATCHING_ID
  const entriesKey = ['source-playlist', source, playlist?.id]
  const entries = useQuery({
    queryKey: entriesKey,
    queryFn: readEntriesOf(
      source as PlaylistSource,
      playlist?.id as string,
      queryClient,
      entriesKey,
    ),
    enabled:
      source !== null && playlist !== null && !otherMatchingOpen && !reviewOpen && !prepareOpen,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const shownEntries = otherMatchingOpen
    ? otherMatchingEntries
    : reviewOpen
      ? reviewRows
      : prepareOpen
        ? prepareEntries
        : entries.data
  const shownPending = otherMatchingOpen
    ? otherMatchingEntries === undefined
    : reviewOpen
      ? toReviewEntries === undefined
      : prepareOpen
        ? prepareEntries === undefined && !allForMatching.isError
        : entries.isPending

  const hasSeparator = program && SOURCE_PROGRAMS[program].separator
  const separator = useQuery({
    queryKey: ['source-separator', source],
    queryFn: hasSeparator || skipToken,
    staleTime: Number.POSITIVE_INFINITY,
  })

  // A playlist that was still waiting in the queue the last time the tree held it, and then
  // left it, had its queue discarded or its create refused: rekordbox never had it, so nothing
  // was deleted there.
  const lastSeenWaiting = useRef<{ source: PlaylistSource; id: string } | null>(null)

  // A playlist deleted in rekordbox while it was open: once the re-read tree no longer
  // holds it, the list goes back to the tree instead of showing rows of a playlist that is
  // gone. The tree stays open where it was, which is the "back to the folder" of the spec,
  // and the caller is told which playlist went, unless Surco itself removed it. A failed
  // re-read keeps the tree it had, so it never reads as a deletion. To review empties
  // because the DJ reviewed its last track, which is no deletion to tell them about, and so
  // does Prepare when its last track leaves it.
  // All tracks joins the tree only once its count is read, and can be open before that.
  const allTracksUncounted = program !== null && all.data === undefined
  const prepareUnread = prepareEntries === undefined
  useEffect(() => {
    if (!playlist || !source || !shownTree) return
    const node = findNode(shownTree, playlist.id)
    if (node) {
      lastSeenWaiting.current = node.waiting ? { source, id: playlist.id } : null
      return
    }
    if (playlist.id === ALL_TRACKS_ID && allTracksUncounted) return
    if (player && playlist.id === TO_REVIEW_ID) return
    if (playlist.id === PREPARE_ID && prepareUnread) return
    const wasWaiting =
      lastSeenWaiting.current?.source === source && lastSeenWaiting.current.id === playlist.id
    setPlaylists(({ [source]: _, ...rest }) => rest)
    const surcoList = playlist.id === TO_REVIEW_ID || playlist.id === PREPARE_ID
    if (!surcoList && !takeOwnRemoval(playlist.id) && !wasWaiting)
      onPlaylistGoneRef.current(playlist.name, source)
  }, [playlist, source, shownTree, allTracksUncounted, player, prepareUnread])

  // All tracks read only to count To review or Prepare: a focus marks it stale instead of
  // reading a whole collection with previews on every alt-tab; opening the node reads it again.
  const allTracksKey = ['source-playlist', source, ALL_TRACKS_ID]
  const onlyCounted =
    (reviewHere || prepareHere) &&
    !(otherProgram && matchingPathPairs.length > 0) &&
    !reviewOpen &&
    !prepareOpen &&
    playlist?.id !== ALL_TRACKS_ID
  useEffect(() => {
    if (reviewOpen || prepareOpen)
      queryClient.refetchQueries({
        queryKey: ['source-playlist', source, ALL_TRACKS_ID],
        exact: true,
        stale: true,
      })
  }, [reviewOpen, prepareOpen, source, queryClient])

  const rereadLibraries = useStableCallback(() => {
    // Another view showing the same read (the cue flow preview's track picker) still gets
    // it fresh: it is only counted when this hook is all that watches it.
    const counted = queryClient.getQueryCache().find({ queryKey: allTracksKey, exact: true })
    const skip = onlyCounted && counted !== undefined && counted.getObserversCount() <= 1
    queryClient.invalidateQueries({ queryKey: ['source-available'] })
    queryClient.invalidateQueries({ queryKey: ['source-tree'], predicate: notMusic })
    queryClient.invalidateQueries({
      queryKey: ['source-playlist'],
      predicate: (query) => notMusic(query) && !(skip && query === counted),
    })
    if (skip)
      queryClient.invalidateQueries({ queryKey: allTracksKey, exact: true, refetchType: 'none' })
    queryClient.invalidateQueries({ queryKey: ['source-separator'] })
    for (const p of DJ_PROGRAMS)
      queryClient.invalidateQueries({ queryKey: [SOURCE_PROGRAMS[p].membershipKey] })
  })
  useWindowFocus((focused) => {
    if (focused) rereadLibraries()
  })

  const foldersKey = libraryFolders?.join('\n') ?? null
  const seenFolders = useRef(foldersKey)
  useEffect(() => {
    const before = seenFolders.current
    seenFolders.current = foldersKey
    if (before !== null && before !== foldersKey) rereadLibraries()
  }, [foldersKey, rereadLibraries])

  return {
    sources,
    source,
    playlist,
    playlistPending:
      source !== null && playlist === null && (program !== null ? all.isPending : recent.isPending),
    tree:
      source === 'appleMusic' && shownTree
        ? withReadCounts(shownTree, (id) => {
            const key = ['source-playlist', 'appleMusic', id]
            if (queryClient.getQueryState(key)?.fetchStatus === 'fetching') return undefined
            const read = queryClient.getQueryData<SourcePlaylistEntry[]>(key)
            return read && distinctTracks(read)
          })
        : shownTree,
    treeFailed: tree.isError,
    treeFetching: tree.isFetching,
    toReviewReading: reviewHere && allForMatching.isLoading,
    prepared: prepareEntries ?? NO_ENTRIES,
    libraryMissing:
      program !== null && SOURCE_PROGRAMS[program].missingLibraryCheck && found[program] === false,
    entries: shownEntries,
    entriesLoading: source !== null && playlist !== null && shownPending,
    // Prepare's rows come from All tracks, so that read is the one that can fail it.
    entriesFailed:
      source !== null &&
      playlist !== null &&
      (prepareOpen ? allForMatching.isError : entries.isError),
    entriesFetching: entries.isFetching,
    canInsertSeparator: separator.data ?? false,
    selectSource: (next) => {
      if (next === 'appleMusic' && source !== 'appleMusic') {
        queryClient.invalidateQueries({ queryKey: ['source-tree', 'appleMusic'] })
        queryClient.invalidateQueries({ queryKey: ['source-playlist', 'appleMusic'] })
      }
      setSource(next)
    },
    selectPlaylist: (node, folders) => {
      if (!source) return
      setPlaylists((all) => ({ ...all, [source]: { id: node.id, name: node.name, folders } }))
    },
    openPlaylist: (next, node, folders) => {
      setSource(next)
      setPlaylists((all) => ({ ...all, [next]: { id: node.id, name: node.name, folders } }))
    },
    readList: async (of, id) => {
      if (!sources.includes(of)) return []
      const read = (list: string): Promise<SourcePlaylistEntry[]> => {
        const queryKey = ['source-playlist', of, list]
        return queryClient.fetchQuery({
          queryKey,
          queryFn: readEntriesOf(of, list, queryClient, queryKey),
          staleTime: Number.POSITIVE_INFINITY,
        })
      }
      if (of !== 'appleMusic') {
        const whole = (): Promise<SourcePlaylistEntry[]> => read(ALL_TRACKS_ID)
        if (id === TO_REVIEW_ID)
          return toReviewShown && !player
            ? toReviewEntriesFor(await whole(), replacedEntries, of, gridReviews)
            : []
        if (id === PREPARE_ID) return preparedEntriesFor(await whole(), preparedLists[of] ?? [])
        if (id === MATCHING_ID && of !== 'rekordbox')
          return matchingEntriesFor(await whole(), matchingPathPairs)
      }
      // A program may still answer for a playlist it no longer has.
      const made = [ALL_TRACKS_ID, RECENTLY_ADDED_ID, MATCHING_ID]
      if (of === 'appleMusic') {
        const known = queryClient.getQueryData<SourceNode[]>(['source-tree', of])
        if (known && !made.includes(id) && !findNode(known, id)) return []
        const last =
          queryClient.getQueryData<SourcePlaylistEntry[]>(['source-playlist', of, id]) ??
          (await window.api.loadAppleMusicPlaylistCached(id).then((l) => l && musicEntries(l)))
        if (last) return last
      }
      if (!made.includes(id) && !findNode(await queryClient.fetchQuery(treeQuery(of)), id))
        return []
      return read(id)
    },
    loadTrees: () =>
      Promise.all(
        sources.map((s) =>
          queryClient
            .ensureQueryData(treeQuery(s))
            .then((t) => ({ source: s, tree: t }))
            .catch(() => ({ source: s, tree: [] })),
        ),
      ),
  }
}
