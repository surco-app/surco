import type { AppStore } from './appStore'
import type {
  AttentionFilter,
  AutoMarkAttention,
  ConversionFilter,
  DuplicatesFilter,
  FilterSelection,
  LibraryFilter,
  ListenFilter,
  QualityFilter,
  SelectionFilter,
  SortDir,
  StarsFilter,
  TagsFilter,
  TrackSort,
} from './triage'

// The list view a reopened session brings back with its tracks, down to the track the user
// had reached.
export interface SessionView {
  selectedPath: string | null
  // Every track selected with it, so a pick of several to convert comes back whole.
  selectedPaths: string[]
  playback: SessionPlayback | null
  search: string
  sortBy: TrackSort
  sortDir: SortDir
  // One year alone, as a version that knew only one reads it, or several.
  playsYear?: number | readonly number[]
  filters: FilterSelection
  // The tracks already heard, by path.
  played: string[]
}

export interface SessionPlayback {
  path: string
  time: number
}

type AppState = ReturnType<AppStore['getState']>

export function filterSelectionOf(state: AppState): FilterSelection {
  return {
    quality: state.qualityFilter,
    conversion: state.conversionFilter,
    library: state.libraryFilter,
    duplicates: state.duplicatesFilter,
    attention: state.attentionFilter,
    tags: state.tagsFilter,
    listen: state.listenFilter,
    selection: state.selectionFilter,
    stars: state.starsFilter,
    format: state.formatFilter,
  }
}

export function sessionViewOf(
  state: AppState,
  selectedPath: string | null,
  playback: SessionPlayback | null,
  selectedPaths: string[],
): SessionView {
  return {
    selectedPath,
    selectedPaths,
    playback,
    search: state.search,
    sortBy: state.sortBy,
    sortDir: state.sortDir,
    ...(state.playsYears.length > 0 && {
      playsYear: state.playsYears.length === 1 ? state.playsYears[0] : state.playsYears,
    }),
    filters: filterSelectionOf(state),
    played: [...state.playedPaths],
  }
}

export function viewPatch(view: SessionView): Partial<AppState> {
  return {
    search: view.search,
    sortBy: view.sortBy,
    sortDir: view.sortDir,
    playsYears: [view.playsYear ?? []].flat(),
    qualityFilter: view.filters.quality,
    conversionFilter: view.filters.conversion,
    libraryFilter: view.filters.library,
    duplicatesFilter: view.filters.duplicates,
    attentionFilter: view.filters.attention,
    tagsFilter: view.filters.tags,
    listenFilter: view.filters.listen,
    selectionFilter: view.filters.selection,
    starsFilter: view.filters.stars,
    formatFilter: view.filters.format,
    playedPaths: new Set(view.played),
  }
}

// Records rather than lists, so a value added to one of the unions fails to compile here
// until the reopen learns it too.
const SORTS: Record<TrackSort, true> = {
  import: true,
  name: true,
  artist: true,
  genre: true,
  album: true,
  duration: true,
  format: true,
  trackNumber: true,
  bpm: true,
  key: true,
  year: true,
  quality: true,
  rating: true,
  dateAdded: true,
  plays: true,
  loudness: true,
  fit: true,
}
const QUALITY: Record<QualityFilter, true> = {
  suspect: true,
  good: true,
  unanalyzed: true,
  damaged: true,
}
const CONVERSION: Record<ConversionFilter, true> = {
  unsaved: true,
  mismatch: true,
  unconverted: true,
  failed: true,
  skipped: true,
  automatched: true,
  matchReview: true,
  matchedDiscogs: true,
  matchedBandcamp: true,
}
const LIBRARY: Record<LibraryFilter, true> = {
  inLibrary: true,
  notInLibrary: true,
  betterThanLibrary: true,
}
const DUPLICATES: Record<DuplicatesFilter, true> = { duplicates: true }
// What the session does not keep is not looked for on reopening.
const ATTENTION: Record<Exclude<AttentionFilter, AutoMarkAttention | 'outcomes'>, true> = {
  silence: true,
  clipping: true,
  paddedBits: true,
  upsampled: true,
  noCues: true,
  offGrid: true,
  badGrid: true,
  unanalysedRekordbox: true,
  unanalysedEngine: true,
  awaitingRekordbox: true,
  lostFiles: true,
}
const TAGS: Record<TagsFilter, true> = {
  missingRequired: true,
  noCover: true,
  smallCover: true,
  noBpm: true,
  noKey: true,
}

const LISTEN: Record<ListenFilter, true> = { unplayed: true, played: true }
const SELECTION: Record<SelectionFilter, true> = { selected: true }
const STARS: Record<StarsFilter, true> = { noStars: true, stars3: true, stars4: true, stars5: true }

function known<T extends string>(table: Record<T, true>, value: unknown): T | null {
  return typeof value === 'string' && Object.hasOwn(table, value) ? (value as T) : null
}

function parsePaths(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((path): path is string => typeof path === 'string') : []
}

function parsePlayback(raw: unknown): SessionPlayback | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { path, time } = raw as Record<string, unknown>
  if (typeof path !== 'string' || typeof time !== 'number') return null
  return Number.isFinite(time) && time >= 0 ? { path, time } : null
}

const areYears = (raw: unknown): raw is number | number[] =>
  Array.isArray(raw) ? raw.length > 0 && raw.every(Number.isInteger) : Number.isInteger(raw)

export function parseSessionView(raw: unknown): SessionView | null {
  if (typeof raw !== 'object' || raw === null) return null
  const view = raw as Record<string, unknown>
  const filters =
    typeof view.filters === 'object' && view.filters !== null
      ? (view.filters as Record<string, unknown>)
      : {}
  return {
    selectedPath: typeof view.selectedPath === 'string' ? view.selectedPath : null,
    selectedPaths: parsePaths(view.selectedPaths),
    playback: parsePlayback(view.playback),
    search: typeof view.search === 'string' ? view.search : '',
    // Fit ranks against a deck and the decks open empty: a view saved on it would show an order
    // Lista no longer offers.
    sortBy:
      (view.sortBy === 'fit' || view.sortBy === 'bestWithA' ? null : known(SORTS, view.sortBy)) ??
      'import',
    sortDir: view.sortDir === 'desc' ? 'desc' : 'asc',
    ...(areYears(view.playsYear) && { playsYear: view.playsYear }),
    filters: {
      quality: known(QUALITY, filters.quality),
      conversion: known(CONVERSION, filters.conversion),
      library: known(LIBRARY, filters.library),
      duplicates: known(DUPLICATES, filters.duplicates),
      attention: known(ATTENTION, filters.attention),
      tags: known(TAGS, filters.tags),
      listen: known(LISTEN, filters.listen),
      selection: known(SELECTION, filters.selection),
      stars: known(STARS, filters.stars),
      format: typeof filters.format === 'string' ? filters.format : null,
    },
    played: parsePaths(view.played),
  }
}
