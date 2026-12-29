import type { PlaysByYear } from '../../../shared/types'
import type { TrackItem } from '../types'

export function playsInYear(
  tracks: readonly TrackItem[],
  byYearOf: ReadonlyMap<string, PlaysByYear>,
  year: number,
): ReadonlyMap<string, number> {
  return new Map(tracks.map((t) => [t.id, byYearOf.get(t.id)?.[year] ?? 0]))
}
