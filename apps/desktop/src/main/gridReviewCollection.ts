import { programOf } from '../shared/djProgram'
import { type GridRef, gridRefOf, gridReviewKey } from '../shared/gridReview'
import type { GridReviewStore } from './gridReviewStore'

export interface OpenRekordbox {
  // What Settings holds, as the renderer names the collection: empty for the one found.
  configured: () => string
  // The collection rekordbox keeps in its own place, or an empty string with none there.
  found: () => string
}

// The renderer names a rekordbox collection by its setting, and the collection found by
// itself has two names: the empty setting and its own path once the DJ chooses it. Kept
// under the first and handed back under the one Settings holds now, so what was reviewed
// stays with the collection whichever way it is named. Only rekordbox finds its collection
// by itself: the other programs' tracks pass as they come.
export function underTheOpenCollection(
  store: GridReviewStore,
  rekordbox: OpenRekordbox,
): GridReviewStore {
  const kept = (collection: string): string => {
    const found = rekordbox.found()
    return found !== '' && collection === found ? '' : collection
  }
  const mine = (ref: GridRef): boolean => programOf(ref.contentId) === 'rekordbox'
  const toKeep = <T extends GridRef>(ref: T): T =>
    mine(ref) ? { ...ref, collection: kept(ref.collection) } : ref
  const toShow = <T extends GridRef>(ref: T): T => {
    const now = rekordbox.configured()
    return mine(ref) && ref.collection === kept(now) ? { ...ref, collection: now } : ref
  }
  return {
    list: () => {
      const { entries, accepted, audioReviewed } = store.list()
      const shown = (byKey: Record<string, string>): Record<string, string> =>
        Object.fromEntries(
          Object.entries(byKey).map(([key, value]) => [
            gridReviewKey(toShow(gridRefOf(key))),
            value,
          ]),
        )
      return {
        entries: entries.map(toShow),
        accepted: shown(accepted),
        ...(audioReviewed ? { audioReviewed: shown(audioReviewed) } : {}),
      }
    },
    add: (entries) => store.add(entries.map(toKeep)),
    remove: (refs) => store.remove(refs.map(toKeep)),
    accept: (ref, gridFingerprint) => store.accept(toKeep(ref), gridFingerprint),
    reviewAudio: (ref, audio) => store.reviewAudio(toKeep(ref), audio),
    forgetAudio: (refs) => store.forgetAudio(refs.map(toKeep)),
    replace: (expected, next) => store.replace(toKeep(expected), next && toKeep(next)),
  }
}
