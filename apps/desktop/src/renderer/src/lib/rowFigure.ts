import type { TrackSort } from './triage'

export type RowFigure = 'duration' | 'bpm' | 'year' | 'rating' | 'loudness' | 'dateAdded'

// Key, format and quality are left out: the row's second line already shows them.
const CYCLE: readonly RowFigure[] = ['duration', 'bpm', 'year', 'rating', 'loudness', 'dateAdded']

export function figureOfSort(sort: TrackSort): RowFigure {
  return CYCLE.find((figure) => figure === sort) ?? 'duration'
}

export function nextFigure(figure: RowFigure, hasAddedDates: boolean): RowFigure {
  const stops = hasAddedDates ? CYCLE : CYCLE.filter((f) => f !== 'dateAdded')
  return stops[(stops.indexOf(figure) + 1) % stops.length]
}
