import type { SearchResult } from '../../../shared/types'

// Where the editor was left, kept for the session: the editor remounts per track, and
// reviewing a crate means the same zoom track after track. The scroll is kept for the track
// it belongs to: a new track goes back up to what changed, a remount of the same one stays.
export const editorPlace: {
  trackId: string | null
  steppedInPlace: boolean
  scrollTop: number
  trimContext: Record<'start' | 'end', number> | null
  lastAlbum: SearchResult | null
} = { trackId: null, steppedInPlace: false, scrollTop: 0, trimContext: null, lastAlbum: null }

// Test seam, like resetEditorSections: the place outlives renders by design.
export function resetEditorPlace(): void {
  editorPlace.trackId = null
  editorPlace.steppedInPlace = false
  editorPlace.scrollTop = 0
  editorPlace.trimContext = null
  editorPlace.lastAlbum = null
}
