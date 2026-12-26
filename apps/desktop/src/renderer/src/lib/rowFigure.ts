import type { TrackSort } from './triage'

export type RowFigure =
  | 'duration'
  | 'bpm'
  | 'year'
  | 'rating'
  | 'genre'
  | 'album'
  | 'trackNumber'
  | 'loudness'
  | 'dateAdded'
  | 'plays'

// The figures only some playlists have values for.
interface PlaylistFigures {
  addedDates: boolean
  plays: boolean
}

// Title, artist, key, format and quality are left out: the row already shows them.
const CYCLE: readonly RowFigure[] = [
  'duration',
  'bpm',
  'year',
  'rating',
  'genre',
  'album',
  'trackNumber',
  'loudness',
  'dateAdded',
  'plays',
]

function stopsOf(has: PlaylistFigures): readonly RowFigure[] {
  return CYCLE.filter((f) => (f !== 'dateAdded' || has.addedDates) && (f !== 'plays' || has.plays))
}

export function figureOfSort(sort: TrackSort, has: PlaylistFigures): RowFigure {
  return stopsOf(has).find((figure) => figure === sort) ?? 'duration'
}

// A clicked figure outlives the playlist it was clicked in, so it only counts where the open one
// has values for it.
export function rowFigureOf(
  clicked: RowFigure | undefined,
  sort: TrackSort,
  has: PlaylistFigures,
): RowFigure {
  return clicked && stopsOf(has).includes(clicked) ? clicked : figureOfSort(sort, has)
}

export function nextFigure(figure: RowFigure, has: PlaylistFigures): RowFigure {
  const stops = stopsOf(has)
  return stops[(stops.indexOf(figure) + 1) % stops.length]
}
