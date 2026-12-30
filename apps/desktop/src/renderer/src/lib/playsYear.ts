import type { PlaysByYear } from '../../../shared/types'
import type { TrackItem } from '../types'

export function playsInYears(
  tracks: readonly TrackItem[],
  byYearOf: ReadonlyMap<string, PlaysByYear>,
  years: readonly number[],
): ReadonlyMap<string, number> {
  return new Map(
    tracks.map((t) => {
      const byYear = byYearOf.get(t.id)
      return [t.id, years.reduce((sum, year) => sum + (byYear?.[year] ?? 0), 0)]
    }),
  )
}

// The widest a span reads, for the room a button keeps before any year is picked.
export const WIDEST_SPAN = '2000-2000'

// One year, or the ends of several in a row; null over a gap, where the ends would claim years
// that are not counted.
export function yearSpan(years: readonly number[]): string | null {
  const first = Math.min(...years)
  const last = Math.max(...years)
  if (last - first !== years.length - 1) return null
  return first === last ? String(first) : `${first}-${last}`
}
