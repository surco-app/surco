import { ALL_TRACKS_ID } from '../../../shared/allTracks'
import { autoMatchAvailable, usableProviders } from '../../../shared/autoMatch'
import type { DjProgram } from '../../../shared/djProgram'
import { MATCHING_ID } from '../../../shared/matching'
import { PREPARE_ID } from '../../../shared/prepare'
import { RECENTLY_ADDED_ID } from '../../../shared/recentlyAdded'
import { TO_REVIEW_ID } from '../../../shared/toReview'
import type {
  PlaysByYear,
  Settings,
  SourcePlaylistEntry,
} from '../../../shared/types'
import type { SourceBrowser } from '../hooks/useSourceBrowser'
import type { TrackItem } from '../types'
import type { LibrarySource } from './librarySource'
import { canEdit, type SourceEdit } from './sourcePrograms'
import type { FilterSelection, TrackSort } from './triage'

// The crate narrowed to one playlist and put in the playlist's order. The crate itself is
// untouched — every loaded track keeps its edits whichever playlist is on screen — so this
// is a view, applied before the filters and sort the list already has.
//
// Paths are compared composed: the NAS stores names decomposed while Surco works composed
// (same rule as appleMusicPlaylists.entryForFile). A track is also found by its output: a
// conversion that is not in place repoints the rekordbox row at the new file. A track
// loaded from a path wins over one that converted into it, so outputs go in first and
// inputs overwrite them.
//
// Separators are kept one by one, each under its own key (its playlist row), so each can be
// dragged and removed; one in a run or after the last row is not folded away. Each shown
// track also knows its collection entry, which a copy links, and the file its first row
// names, which is not the track's own path when the track converted into it.
// Where repeats are rows (rowsRepeat), a track the playlist holds twice is shown at both
// places, as the DJ program lists it, and rowLinkOf names the playlist row behind each shown
// row, so a drag moves the copy grabbed and a removal takes that copy alone. Anywhere else a
// row is its track, shown once at its first place.
export interface PlaylistScope {
  tracks: TrackItem[]
  ids: readonly string[]
  pathOf: ReadonlyMap<string, string>
  rowPathOf: ReadonlyMap<string, string>
  separatorBefore: ReadonlyMap<string, readonly string[]>
  trailingSeparators: readonly string[]
  rowLinkOf: ReadonlyMap<string, string>
  contentOf: ReadonlyMap<string, string>
  addedOf: ReadonlyMap<string, number>
  playsOf: ReadonlyMap<string, number>
  playsByYearOf: ReadonlyMap<string, PlaysByYear>
}

interface ComposedPaths {
  input: string
  output: string | undefined
  moved: string[]
}

const composedPaths = new WeakMap<TrackItem, ComposedPaths>()

function composed(t: TrackItem): ComposedPaths {
  let paths = composedPaths.get(t)
  if (!paths) {
    paths = {
      input: t.inputPath.normalize('NFC'),
      output: t.outputPath?.normalize('NFC'),
      moved: (t.movedFrom ?? []).map((p) => p.normalize('NFC')),
    }
    composedPaths.set(t, paths)
  }
  return paths
}

interface LaidOutFrom {
  entries: readonly SourcePlaylistEntry[]
  repeats: boolean
  ids: readonly (string | undefined)[]
  paths: readonly (string | undefined)[]
}

const laidOutFrom = new WeakMap<PlaylistScope, LaidOutFrom>()

function sameLayout(a: LaidOutFrom, b: LaidOutFrom): boolean {
  return (
    a.entries === b.entries &&
    a.repeats === b.repeats &&
    a.ids.length === b.ids.length &&
    a.ids.every((id, i) => id === b.ids[i] && a.paths[i] === b.paths[i])
  )
}

export function rowKeys(tracks: readonly { id: string }[]): string[] {
  const times = new Map<string, number>()
  return tracks.map((t) => {
    const n = times.get(t.id) ?? 0
    times.set(t.id, n + 1)
    return n === 0 ? t.id : `${t.id}~${n}`
  })
}

// Track ids are UUIDs, so the first ~ in a row key is always the copy's suffix.
export function trackIdOfKey(key: string): string {
  return key.split('~')[0]
}

export function orderKeysOf(
  keys: readonly string[],
  separatorBefore?: ReadonlyMap<string, readonly string[]>,
  trailing?: readonly string[],
): string[] {
  return [
    ...keys.flatMap((key) => [...(separatorBefore?.get(key) ?? []), key]),
    ...(trailing ?? []),
  ]
}

export function playlistPositions(
  all: readonly { id: string }[],
  shown: readonly { id: string }[],
): (number | undefined)[] {
  let next = 0
  return shown.map((row) => {
    for (let i = next; i < all.length; i++) {
      if (all[i].id === row.id) {
        next = i + 1
        return i + 1
      }
    }
    return undefined
  })
}

// Whether the playlist holds a track the list does not paint (its file is missing, it has no
// path, its row is not loaded): a reorder naming only the rows on show would send it to the end of
// the DJ's real playlist. Separators do not count, they end there by design.
export function hasUnshownTracks(
  entries: readonly SourcePlaylistEntry[],
  shownLinks: ReadonlySet<string>,
): boolean {
  return entries.some((e) => !e.separator && e.linkId !== undefined && !shownLinks.has(e.linkId))
}

// A Serato crate that lives on two disks is one playlist in two crate files, and the writer
// refuses a move or a reorder across them. The link id is `index:crateFile:path`, so the
// renderer can tell from the entries it already has.
export function seratoCrateSpansDisks(entries: readonly SourcePlaylistEntry[]): boolean {
  const files = new Set<string>()
  for (const e of entries) {
    const file = e.linkId?.match(/^\d+:([^:]+):[^:]+$/)?.[1]
    if (file !== undefined) files.add(file)
  }
  return files.size > 1
}

export type RenumberReason = 'locked' | 'search' | 'unshown' | 'inOrder'

// Why Renumerar cannot run now, in the order the DJ can act on them. The rows it names are the
// ones on show, which come from the deferred search, so a search still catching up counts too.
export function renumberReason({
  canReorder,
  search,
  deferredSearch,
  sortBy,
  unshown,
}: {
  canReorder: boolean
  search: string
  deferredSearch: string
  sortBy: TrackSort
  unshown: boolean
}): RenumberReason | null {
  if (!canReorder) return 'locked'
  if (search || deferredSearch) return 'search'
  if (unshown) return 'unshown'
  return sortBy === 'import' ? 'inOrder' : null
}

// A track's place in the playlist's own order whichever way the list is sorted, which the scan
// above cannot give: it reads the rows in the order the playlist holds them.
export function ownPositions(
  all: readonly { id: string }[],
  shown: readonly { id: string }[],
): (number | undefined)[] {
  // A track the playlist holds twice has two places: its copies take them in the order the
  // playlist holds them, since nothing else tells one copy from the other.
  const places = new Map<string, number[]>()
  all.forEach((t, i) => {
    places.set(t.id, [...(places.get(t.id) ?? []), i + 1])
  })
  const taken = new Map<string, number>()
  return shown.map((row) => {
    const n = taken.get(row.id) ?? 0
    taken.set(row.id, n + 1)
    return places.get(row.id)?.[n]
  })
}

export function distinctById<T extends { id: string }>(tracks: T[]): T[] {
  const seen = new Set<string>()
  const distinct = tracks.filter((t) => !seen.has(t.id) && !!seen.add(t.id))
  return distinct.length === tracks.length ? tracks : distinct
}

// The rows of a list computed from the collection, not kept by a playlist: nothing there is
// held twice, taken out or put in another order.
function listsCollection(playlistId: string): boolean {
  return (
    playlistId === RECENTLY_ADDED_ID ||
    playlistId === ALL_TRACKS_ID ||
    playlistId === TO_REVIEW_ID ||
    playlistId === PREPARE_ID
  )
}

// Whether a track the open list holds twice is two rows: in a playlist of a DJ program, which
// lists it twice, and in Matching, where it closes one block and opens the next. A smart list
// or a ranking is computed, and Music lists each file once.
export function rowsRepeat(
  program: DjProgram | null,
  playlistId: string | undefined,
  computed: boolean,
): boolean {
  return program !== null && playlistId !== undefined && !computed && !listsCollection(playlistId)
}

export function playlistView(
  tracks: TrackItem[],
  entries: SourcePlaylistEntry[],
  previous: PlaylistScope | null = null,
  { repeats = false }: { repeats?: boolean } = {},
): PlaylistScope {
  const byPath = new Map<string, TrackItem>()
  for (const t of tracks) for (const p of composed(t).moved) byPath.set(p, t)
  for (const t of tracks) {
    const output = composed(t).output
    if (output) byPath.set(output, t)
  }
  for (const t of tracks) byPath.set(composed(t).input, t)
  const shown: TrackItem[] = []
  const seen = new Map<string, number>()
  const separatorBefore = new Map<string, string[]>()
  const rowLinkOf = new Map<string, string>()
  const contentOf = new Map<string, string>()
  const rowPathOf = new Map<string, string>()
  const addedOf = new Map<string, number>()
  const playsOf = new Map<string, number>()
  const playsByYearOf = new Map<string, PlaysByYear>()
  const rowIds: (string | undefined)[] = []
  const rowPaths: (string | undefined)[] = []
  let pending: string[] = []
  // A separator with no row id of its own is keyed by the row it follows and its place in
  // that run, so a row added elsewhere does not rename it.
  let after = ''
  const runs = new Map<string, number>()
  entries.forEach((e) => {
    if (e.separator) {
      const n = runs.get(after) ?? 0
      runs.set(after, n + 1)
      pending.push(e.linkId ?? `sep-${after}-${n}`)
      return
    }
    after = e.path ?? ''
    const t = e.path ? byPath.get(e.path.normalize('NFC')) : undefined
    rowIds.push(t?.id)
    rowPaths.push(t?.inputPath)
    if (!t) return
    const times = seen.get(t.id) ?? 0
    if (times > 0 && !repeats) return
    seen.set(t.id, times + 1)
    shown.push(t)
    const key = times === 0 ? t.id : `${t.id}~${times}`
    if (e.linkId) rowLinkOf.set(key, e.linkId)
    if (times === 0 && e.contentId) contentOf.set(t.id, e.contentId)
    if (times === 0 && e.path) rowPathOf.set(t.id, e.path)
    const added = e.meta.addedAt ?? parseAdded(e.meta.dateAdded ?? '')
    if (times === 0 && Number.isFinite(added)) addedOf.set(t.id, added)
    if (times === 0 && e.meta.playCount) playsOf.set(t.id, e.meta.playCount)
    if (times === 0 && e.meta.playsByYear) playsByYearOf.set(t.id, e.meta.playsByYear)
    if (pending.length) separatorBefore.set(key, pending)
    pending = []
  })
  const from = { entries, repeats, ids: rowIds, paths: rowPaths }
  const before = previous && laidOutFrom.get(previous)
  const view =
    previous && before && sameLayout(before, from)
      ? { ...previous, tracks: shown, addedOf, playsOf, playsByYearOf }
      : {
          tracks: shown,
          ids: shown.map((t) => t.id),
          pathOf: new Map(shown.map((t) => [t.id, t.inputPath])),
          rowPathOf,
          separatorBefore,
          trailingSeparators: pending,
          rowLinkOf,
          contentOf,
          addedOf,
          playsOf,
          playsByYearOf,
        }
  laidOutFrom.set(view, from)
  return view
}

// rekordbox stores the day it added a track with no time, which Date.parse reads as UTC
// midnight: the column shows local days, so west of UTC it would say the day before.
function parseAdded(text: string): number {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  return day ? new Date(+day[1], +day[2] - 1, +day[3]).getTime() : Date.parse(text)
}

// Whether a track belongs to the open playlist, by the same path rules as playlistView, for
// the background sweeps: they work on the playlist on screen, not on every playlist the
// working list has gathered on the way.
export function playlistMembership(
  entries: readonly SourcePlaylistEntry[],
): (track: TrackItem) => boolean {
  const paths = new Set(
    entries.flatMap((e) => (e.path && !e.separator ? [e.path.normalize('NFC')] : [])),
  )
  return (t) => {
    const { input, output, moved } = composed(t)
    return paths.has(input) || (!!output && paths.has(output)) || moved.some((p) => paths.has(p))
  }
}

export function blocksWith<T extends { id: string }>(
  tracks: readonly T[],
  separatorBefore: ReadonlyMap<string, readonly string[]> | undefined,
  test: (track: T) => boolean,
  shown: (track: T) => boolean = () => true,
): { rows: T[]; separatorBefore: Map<string, readonly string[]> } {
  const blocks: { rows: T[]; breaks: readonly string[] | undefined }[] = []
  const keys = rowKeys(tracks)
  tracks.forEach((t, i) => {
    const breaks = separatorBefore?.get(keys[i])
    if (blocks.length === 0 || breaks) blocks.push({ rows: [], breaks })
    blocks[blocks.length - 1].rows.push(t)
  })
  const kept = blocks
    .map((block) => ({ ...block, rows: block.rows.filter(shown) }))
    .filter((block) => block.rows.some(test))
  const rows = kept.flatMap((block) => block.rows)
  const shownKeys = rowKeys(rows)
  const shownBreaks = new Map<string, readonly string[]>()
  let at = 0
  kept.forEach((block, i) => {
    if (i > 0 && block.breaks) shownBreaks.set(shownKeys[at], block.breaks)
    at += block.rows.length
  })
  return { rows, separatorBefore: shownBreaks }
}

export function blockGroupsOf<T extends { id: string }>(
  tracks: readonly T[],
  separatorBefore: ReadonlyMap<string, readonly string[]> | undefined,
  chosen: ReadonlySet<string>,
  repeats: boolean,
): T[][] {
  const found = blocksWith(tracks, separatorBefore, (t) => chosen.has(t.id))
  const [rows, breaks] =
    found.rows.length > 0 ? [found.rows, found.separatorBefore] : [tracks, separatorBefore]
  const keys = rowKeys(rows)
  const groups: T[][] = []
  rows.forEach((t, i) => {
    if (groups.length === 0 || breaks?.has(keys[i])) groups.push([])
    groups[groups.length - 1].push(t)
  })
  const distinct = groups.map((group) =>
    group.filter((t, i) => group.findIndex((o) => o.id === t.id) === i),
  )
  if (repeats) return distinct
  // Engine DJ and Serato hold a track once, so the writer would drop its second copy and
  // leave the rest of that block alone after a separator; it joins the block it links instead.
  const joined: T[][] = []
  const home = new Map<string, T[]>()
  for (const group of distinct) {
    const target = group.map((t) => home.get(t.id)).find((found) => found !== undefined)
    const block = target ?? []
    if (!target) joined.push(block)
    for (const t of group) {
      if (home.has(t.id)) continue
      block.push(t)
      home.set(t.id, block)
    }
  }
  return joined
}

export interface ListScopeContext {
  playlistScope: PlaylistScope | null
  pickedSort: TrackSort
  pickedPlaysYear: number | null
  // The library's, not the open playlist's: a year nothing in it sounded is one to look for.
  // Undefined while they are read.
  playYears: readonly number[] | undefined
  browser: Pick<SourceBrowser, 'source' | 'playlist' | 'entries'>
  checkedPlaylist: string | null
  scopeRows: TrackItem[]
  filesView: TrackItem[]
  tracks: TrackItem[]
  showListPositions: boolean
  autoAnalyze: boolean | undefined
  analyzeAsked: boolean
  filterSelection: FilterSelection
  librarySource: LibrarySource
  sourceProgram: DjProgram | null
  selectedTracks: TrackItem[]
  decksLoaded: boolean
  inPlayer: boolean
}

export interface ListScope {
  hasAddedDates: boolean
  hasPlays: boolean
  sortBy: TrackSort
  playsYear: number | null
  listedCount: number
  filesAway: boolean
  openPlaylistId: string
  numberedTracks: TrackItem[] | undefined
  ownOrderTracks: TrackItem[] | undefined
  measuringGrid: boolean
  comparesLibraryCopy: boolean
  measuringLibrary: boolean
  cuesOpen: boolean
  batchCuesShown: boolean
}

export function listScopeFlags({
  playlistScope,
  pickedSort,
  pickedPlaysYear,
  playYears,
  browser,
  checkedPlaylist,
  scopeRows,
  filesView,
  tracks,
  showListPositions,
  autoAnalyze,
  analyzeAsked,
  filterSelection,
  librarySource,
  sourceProgram,
  selectedTracks,
  decksLoaded,
  inPlayer,
}: ListScopeContext): ListScope {
  const hasAddedDates = (playlistScope?.addedOf.size ?? 0) > 0
  const hasPlays = (playlistScope?.playsOf.size ?? 0) > 0
  // Fit ranks against a deck, and only the player has decks: with none loaded or the player left,
  // the order reads as import until a deck holds a track again.
  const sortBy =
    (pickedSort === 'dateAdded' && !hasAddedDates) ||
    (pickedSort === 'plays' && !hasPlays) ||
    (pickedSort === 'fit' && !decksLoaded)
      ? 'import'
      : pickedSort
  // The year is Lista's alone: the player has no sort menu to name it, so its column and order
  // read all time and the year picked waits.
  const playsYear =
    !inPlayer &&
    sortBy === 'plays' &&
    pickedPlaysYear !== null &&
    (playYears?.includes(pickedPlaysYear) ?? true)
      ? pickedPlaysYear
      : null
  const listedCount = browser.source ? tracks.length : filesView.length
  const filesAway =
    browser.source !== null &&
    browser.playlist !== null &&
    checkedPlaylist === `${browser.source}:${browser.playlist.id}` &&
    scopeRows.length === 0 &&
    (browser.entries?.some((e) => !e.separator) ?? false)
  // Keyed on the playlist once its rows are applied, not when it is picked: while its
  // entries load the list is empty, and the order must follow on arrival.
  const openPlaylistId = playlistScope ? (browser.playlist?.id ?? '') : ''
  const realPlaylist = browser.playlist?.id !== MATCHING_ID && browser.playlist?.id !== TO_REVIEW_ID
  const numberedTracks =
    showListPositions && sortBy === 'import' && realPlaylist
      ? (playlistScope?.tracks ?? (browser.source ? undefined : filesView))
      : undefined
  // The player numbers its rows by the playlist's own order under any sort and whatever the
  // Lista option says, since the numbers are what the «#» column is about.
  const ownOrderTracks = realPlaylist ? playlistScope?.tracks : undefined
  // The grids and the comparison with the library copy are part of the analysis: they run
  // with it, by themselves when every import is analysed, else once Analyze is pressed. Picking
  // their filter still starts them, for a list nobody analysed yet.
  const measureAll = Boolean(autoAnalyze) || analyzeAsked
  const measuringGrid = filterSelection.attention === 'badGrid' || measureAll
  const comparesLibraryCopy = browser.source === null && librarySource === 'appleMusic'
  const measuringLibrary = filterSelection.library === 'betterThanLibrary' || measureAll
  const cuesOpen = sourceProgram !== null && browser.playlist !== null && playlistScope !== null
  const batchCuesShown = cuesOpen && selectedTracks.length > 1
  return {
    hasAddedDates,
    hasPlays,
    sortBy,
    playsYear,
    listedCount,
    filesAway,
    openPlaylistId,
    numberedTracks,
    ownOrderTracks,
    measuringGrid,
    comparesLibraryCopy,
    measuringLibrary,
    cuesOpen,
    batchCuesShown,
  }
}

export interface ToolbarScopeContext {
  // All tracks of a program or of Music is open: too much to match with one press.
  wholeCollection: boolean
  // The several rows selected, or the rows on screen.
  bulkTracks: TrackItem[]
  selectedTracks: TrackItem[]
  scopeTracks: TrackItem[]
  settings: Settings | null
  eligibleCount: number
  batching: boolean
}

export interface ToolbarScope {
  autoMatchButtonTracks: TrackItem[]
  needsToken: boolean
  tokenMissing: boolean
  canProcessAll: boolean
}

export function toolbarScopeFlags({
  wholeCollection,
  bulkTracks,
  selectedTracks,
  scopeTracks,
  settings,
  eligibleCount,
  batching,
}: ToolbarScopeContext): ToolbarScope {
  const autoMatchButtonTracks = wholeCollection ? selectedTracks : bulkTracks
  // Auto-match is on but the provider can't run (no Discogs token): the sweep silently does
  // nothing, so the toolbar button turns into a live "add a token" fix instead of a greyed
  // dead end. Only with tracks loaded — nothing to match on an empty list.
  const needsToken =
    scopeTracks.length > 0 && !!settings?.autoMatch && !autoMatchAvailable(settings)
  const tokenMissing =
    !!settings && !autoMatchAvailable(settings) && usableProviders(settings).includes('discogs')
  const canProcessAll = eligibleCount > 0 && !batching
  return { autoMatchButtonTracks, needsToken, tokenMissing, canProcessAll }
}

export interface OpenPlaylistEditsContext {
  editableSource: DjProgram | null
  sourceProgram: DjProgram | null
  sourceEdit: SourceEdit | null
  browser: Pick<SourceBrowser, 'playlist'>
  playlistScope: PlaylistScope | null
  cuesOpen: boolean
  openSmart: boolean
  // One of Surco's own smart lists: its sync puts back any track taken out by hand.
  surcoSmart: boolean
  folderRows: boolean
  selectedContentId: string | undefined
  sortBy: TrackSort
  search: string
  filterActive: boolean
}

export interface OpenPlaylistEdits {
  editableOpen: boolean
  // A real playlist of the program, whether or not Surco may write it: what gets numbered.
  playlistOpen: boolean
  cuesMarkable: boolean
  crateOpen: boolean
  inRekordbox: boolean
  otherOpen: boolean
  readsRekordboxCollection: boolean
  removablePlaylist: SourceBrowser['playlist']
  reorderEnabled: boolean
}

export function openPlaylistEditsOf({
  editableSource,
  sourceProgram,
  sourceEdit,
  browser,
  playlistScope,
  cuesOpen,
  openSmart,
  surcoSmart,
  folderRows,
  selectedContentId,
  sortBy,
  search,
  filterActive,
}: OpenPlaylistEditsContext): OpenPlaylistEdits {
  // Organising the open crate of an editable library. Every action sends one edit; what the
  // library holds afterwards is re-read and shown (useRekordboxEdits).
  const editableOpen =
    editableSource !== null && browser.playlist !== null && playlistScope !== null
  const playlistOpen =
    browser.playlist !== null &&
    playlistScope !== null &&
    !openSmart &&
    !listsCollection(browser.playlist.id) &&
    browser.playlist.id !== MATCHING_ID
  const crateOpen = editableSource !== null && playlistOpen && !folderRows
  const inRekordbox = sourceProgram === 'rekordbox'
  const otherOpen =
    sourceProgram !== null && !inRekordbox && browser.playlist !== null && playlistScope !== null
  return {
    editableOpen,
    playlistOpen,
    cuesMarkable: cuesOpen && sourceProgram !== null,
    crateOpen,
    inRekordbox,
    otherOpen,
    readsRekordboxCollection:
      otherOpen ||
      (inRekordbox && (Boolean(selectedContentId) || browser.playlist?.id === MATCHING_ID)),
    removablePlaylist:
      editableSource && crateOpen && !surcoSmart && canEdit(sourceEdit, 'remove')
        ? browser.playlist
        : null,
    // Reordering only means something in the playlist's own order with nothing hidden: under
    // another sort, a search or a filter, a drop would land among rows the user cannot see.
    reorderEnabled:
      crateOpen && sortBy === 'import' && !search && !filterActive && canEdit(sourceEdit, 'move'),
  }
}
