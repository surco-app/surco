import type { TrackSort } from './triage'

export type PlayerColumnId =
  | 'order'
  | 'cover'
  | 'preview'
  | 'title'
  | 'artist'
  | 'album'
  | 'genre'
  | 'label'
  | 'remixer'
  | 'mixName'
  | 'year'
  | 'time'
  | 'bpm'
  | 'key'
  | 'rating'
  | 'comment'
  | 'fileType'
  | 'bitrate'
  | 'sampleRate'
  | 'dateAdded'
  | 'plays'
  | 'type'
  | 'fit'

export const MENU_GROUPS: PlayerColumnId[][] = [
  ['preview', 'cover'],
  ['title', 'artist', 'album', 'genre', 'label', 'remixer', 'mixName', 'year'],
  ['time', 'bpm', 'key', 'rating', 'comment'],
  ['fileType', 'bitrate', 'sampleRate'],
  ['dateAdded', 'plays', 'fit'],
]

export const LOCKED: ReadonlySet<PlayerColumnId> = new Set<PlayerColumnId>(['title', 'cover'])

// The cells are laid out in this order, which is not the menu's: the number is always first, the
// preview sits right after the cover, and the type icon follows the key as it always has.
const ROW_ORDER: PlayerColumnId[] = [
  'order',
  'cover',
  'preview',
  'title',
  'artist',
  'album',
  'genre',
  'label',
  'remixer',
  'mixName',
  'year',
  'time',
  'bpm',
  'key',
  'type',
  'rating',
  'comment',
  'fileType',
  'bitrate',
  'sampleRate',
  'dateAdded',
  'plays',
  'fit',
]

export const DEFAULT_COLUMNS: PlayerColumnId[] = [
  'order',
  'cover',
  'preview',
  'title',
  'artist',
  'genre',
  'time',
  'bpm',
  'key',
  'type',
  'fit',
]

export interface PlayerColumns {
  shown: PlayerColumnId[]
  widths: Partial<Record<PlayerColumnId, number>>
}

export const DEFAULT_PLAYER_COLUMNS: PlayerColumns = { shown: DEFAULT_COLUMNS, widths: {} }

const MENU_IDS = new Set<string>(MENU_GROUPS.flat())

export function shownColumns(saved: readonly string[] | undefined): PlayerColumnId[] {
  if (saved === undefined) return [...DEFAULT_COLUMNS]
  const picked = new Set(saved.filter((id) => MENU_IDS.has(id)))
  for (const id of LOCKED) picked.add(id)
  return ROW_ORDER.filter(
    (id) => id === 'order' || (id === 'type' ? picked.has('key') : picked.has(id)),
  )
}

export function toggleColumn(
  shown: readonly PlayerColumnId[],
  id: PlayerColumnId,
): PlayerColumnId[] {
  if (LOCKED.has(id) || !MENU_IDS.has(id)) return [...shown]
  const next = shown.includes(id) ? shown.filter((s) => s !== id) : [...shown, id]
  return shownColumns(next)
}

const FIXED_WIDTH: Partial<Record<PlayerColumnId, string>> = {
  order: '2rem',
  cover: '1.75rem',
  time: '3.5rem',
  bpm: '4.75rem',
  key: '4.5rem',
  type: '1.5rem',
  fit: '7rem',
}

// The optional figure columns are only as wide as this when there is room. With every column on
// at 1280 px the fixed widths alone overflowed the list and cut the right-hand ones off, so these
// give way after the text columns do, while the core columns above never shrink.
const OPTIONAL_WIDTH: Partial<Record<PlayerColumnId, string>> = {
  preview: '8rem',
  // Room for «Année» and the sort arrow that always takes its place beside a name.
  year: '3.5rem',
  rating: '4.5rem',
  fileType: '3rem',
  bitrate: '3.5rem',
  sampleRate: '3rem',
  dateAdded: '5.5rem',
  // Room for «Wiederg.», the widest of its names, and the same arrow.
  plays: '4.25rem',
}

// Every text column but the title, the artist and the genre has a floor of 0, so when the room
// runs short they give way first, then the artist, and the title last.
const FLEX_WIDTH: Partial<Record<PlayerColumnId, string>> = {
  title: 'minmax(8rem,3fr)',
  artist: 'minmax(5rem,2fr)',
  album: 'minmax(0,1.5fr)',
  label: 'minmax(0,1fr)',
  remixer: 'minmax(0,1fr)',
  mixName: 'minmax(0,1fr)',
  comment: 'minmax(0,1.5fr)',
}

// A fitted title or artist keeps its floor: fitting must not let the title give way before the rest.
const FLOOR: Partial<Record<PlayerColumnId, string>> = { title: '8rem', artist: '5rem' }

// The genre's floor, taken from the preview alone: two letters of a genre say nothing, but nor does
// a cut star or date. It is only the room the other columns, half the preview and the gaps leave
// (COLUMN_ROW's gap-2), so it never pushes the last column off the row.
const GENRE_FLOOR_REM = 3.5
const PREVIEW_KEPT_REM = 4
const GAP_REM = 0.5

function genreFloor(shown: readonly PlayerColumnId[], fitted?: number): string {
  const held = shown.reduce(
    (sum, id) =>
      id === 'preview'
        ? sum + PREVIEW_KEPT_REM
        : sum + Number.parseFloat(FIXED_WIDTH[id] ?? OPTIONAL_WIDTH[id] ?? FLOOR[id] ?? '0'),
    (shown.length - 1) * GAP_REM,
  )
  const most = fitted === undefined ? '' : `${fitted}px,`
  return `min(${most}${GENRE_FLOOR_REM}rem,max(0rem,100% - ${held}rem))`
}

export function gridTemplate(
  shown: readonly PlayerColumnId[],
  widths: Partial<Record<PlayerColumnId, number>>,
): string {
  return shown
    .map((id) => {
      const fixed = FIXED_WIDTH[id]
      if (fixed) return fixed
      const optional = OPTIONAL_WIDTH[id]
      if (optional) return `minmax(0,${optional})`
      const fitted = widths[id]
      if (id === 'genre')
        return `minmax(${genreFloor(shown, fitted)},${fitted === undefined ? '1.25fr' : `${fitted}px`})`
      if (fitted === undefined) return FLEX_WIDTH[id]
      return `minmax(${FLOOR[id] ?? '0'},${fitted}px)`
    })
    .join(' ')
}

export const SORT_OF: Partial<Record<PlayerColumnId, TrackSort>> = {
  order: 'import',
  title: 'name',
  artist: 'artist',
  album: 'album',
  genre: 'genre',
  year: 'year',
  time: 'duration',
  bpm: 'bpm',
  key: 'key',
  rating: 'rating',
  fileType: 'format',
  dateAdded: 'dateAdded',
  plays: 'plays',
  fit: 'fit',
}

export const FIT_MAX_PX = 480

const FIT_BREATHING_PX = 8

// A loop, not Math.max over a spread: a library playlist's rows overflow the call stack as
// arguments.
export function fitWidth<T>(texts: readonly T[], measure: (s: T) => number, label: number): number {
  let widest = label
  for (const text of texts) widest = Math.max(widest, measure(text) + FIT_BREATHING_PX)
  return Math.min(widest, FIT_MAX_PX)
}
