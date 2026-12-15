import { programOf } from '../../../shared/djProgram'
import {
  type GridRef,
  type GridReviewEntry,
  type GridReviews,
  gridRefOf,
} from '../../../shared/gridReview'

// The same three the cue session is reset on: where each program's collection is read from.
export interface CollectionSettings {
  rekordboxDbPath?: string
  engineLibraryDir?: string
  traktorNmlPath?: string
}

// Serato and VirtualDJ keep one library each, with no place to choose in Settings.
export function collectionOf(settings: CollectionSettings, contentId: string): string {
  const program = programOf(contentId)
  if (program === 'rekordbox') return settings.rekordboxDbPath ?? ''
  if (program === 'engine') return settings.engineLibraryDir ?? ''
  if (program === 'traktor') return settings.traktorNmlPath ?? ''
  return ''
}

export const gridRefIn = (settings: CollectionSettings, contentId: string): GridRef => ({
  collection: collectionOf(settings, contentId),
  contentId,
})

// The reviews of the collections open now. Everything that asks about a track by its content
// id asks here, so an entry or an accepted grid of another collection, where that id names
// another track, is never taken for this one's.
export interface GridReviewsHere {
  entries: GridReviewEntry[]
  accepted: ReadonlyMap<string, string>
}

export const NO_REVIEWS_HERE: GridReviewsHere = { entries: [], accepted: new Map() }

export function gridReviewsHere(all: GridReviews, settings: CollectionSettings): GridReviewsHere {
  const here = (ref: GridRef) => ref.collection === collectionOf(settings, ref.contentId)
  return {
    entries: all.entries.filter(here),
    accepted: new Map(
      Object.entries(all.accepted).flatMap(([key, fingerprint]) => {
        const ref = gridRefOf(key)
        return here(ref) ? [[ref.contentId, fingerprint] as const] : []
      }),
    ),
  }
}
