import type { TrackSort } from './triage'

export type RowFigure = 'duration' | 'bpm' | 'year' | 'rating' | 'loudness' | 'dateAdded'

// Key, format and quality are left out: the row's second line already shows them.
const CYCLE: readonly RowFigure[] = ['duration', 'bpm', 'year', 'rating', 'loudness', 'dateAdded']

function stopsOf(hasAddedDates: boolean): readonly RowFigure[] {
  return hasAddedDates ? CYCLE : CYCLE.filter((f) => f !== 'dateAdded')
}

export function figureOfSort(sort: TrackSort, hasAddedDates: boolean): RowFigure {
  return stopsOf(hasAddedDates).find((figure) => figure === sort) ?? 'duration'
}

export function nextFigure(figure: RowFigure, hasAddedDates: boolean): RowFigure {
  const stops = stopsOf(hasAddedDates)
  return stops[(stops.indexOf(figure) + 1) % stops.length]
}
