import type { QueryClient } from '@tanstack/react-query'
import type { GridRef, GridReviewEntry } from '../../../shared/gridReview'
import { gridReviewsQuery } from '../hooks/useGridReviews'
import { forgetGridAdjust, type GridBefore, undoGridAdjusts } from './cueSession'
import type { TwinSettings } from './cueTwins'
import { type CollectionSettings, type GridReviewsHere, gridReviewsHere } from './gridCollection'
import { gridTaken, type PutBack, putGridsBack } from './putGridsBack'

type Adjusted = GridReviewEntry & { state: { kind: 'adjusted' } }

export const isAdjusted = (entry: GridReviewEntry): entry is Adjusted =>
  entry.state.kind === 'adjusted'

export const gridBeforeOf = ({ contentId, path, label, state }: Adjusted): GridBefore => ({
  contentId,
  path,
  label,
  ...state.was,
  left: state.left,
})

// The DJ accepted one grid, known by its fingerprint. Once the track holds another, nobody
// has judged it, and it is measured and flagged like any other.
export const acceptedGrid = (
  reviews: GridReviewsHere,
  contentId: string,
  gridFingerprint: string,
): boolean => reviews.accepted.get(contentId) === gridFingerprint

const refOf = ({ collection, contentId }: GridRef): GridRef => ({ collection, contentId })

// Asked of the store every time: whoever acts on the reviews is not always mounted to hear
// that they changed.
export const storedReviews = async (
  client: QueryClient,
  settings: CollectionSettings,
): Promise<GridReviewsHere> =>
  gridReviewsHere(await client.fetchQuery({ ...gridReviewsQuery, staleTime: 0 }), settings)

// The store tells its windows of a change, but whoever acts on it next reads the cache: it
// is marked stale here so that read does not depend on the word having arrived.
const changed = (client: QueryClient): Promise<void> =>
  client.invalidateQueries({ queryKey: gridReviewsQuery.queryKey })

// Reviewed on a grid Surco set aside is the DJ taking it as it is, so that grid is kept as
// accepted. One Surco adjusted already measures fine: its entry is closed and nothing else.
export async function reviewGrid(
  client: QueryClient,
  entry: GridReviewEntry,
  gridFingerprint: string,
): Promise<void> {
  if (isAdjusted(entry)) await window.api.gridReviews.remove([refOf(entry)])
  else await window.api.gridReviews.accept(refOf(entry), gridFingerprint)
  // Nor is it waiting any longer among what the batch of this session left to look at.
  forgetGridAdjust(entry.contentId)
  await changed(client)
}

// Only the tracks that went back lose their entry: one that was skipped or failed keeps its
// way back.
export async function putGridBack(
  client: QueryClient,
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
  entries: GridReviewEntry[],
): Promise<PutBack> {
  const items = entries.filter(isAdjusted).map(gridBeforeOf)
  if (items.length === 0) return { back: [], skipped: [], failed: false }
  const put = await putGridsBack(client, settings, savable, items)
  if (put.back.length > 0) {
    await window.api.gridReviews.remove(
      entries.filter((e) => put.back.includes(e.contentId)).map(refOf),
    )
    undoGridAdjusts(put.back)
    await changed(client)
  }
  return put
}

export async function forgetGridReviews(
  client: QueryClient,
  settings: CollectionSettings,
  contentIds: string[],
): Promise<void> {
  const { entries } = gridReviewsHere(await client.fetchQuery(gridReviewsQuery), settings)
  const gone = entries.filter((e) => contentIds.includes(e.contentId))
  if (gone.length === 0) return
  await window.api.gridReviews.remove(gone.map(refOf))
  await changed(client)
}

export async function restoreGridReview(
  client: QueryClient,
  entry: GridReviewEntry,
): Promise<void> {
  await window.api.gridReviews.add([entry])
  await changed(client)
}

// The read the editor holds can be a moment behind a save the program has just taken from its
// queue, so the track is asked once more before an entry that looks untrue is retired.
export async function retireIfChanged(client: QueryClient, entry: Adjusted): Promise<void> {
  if ((await gridTaken(client, entry.contentId, entry.state.left)) !== false) return
  await window.api.gridReviews.remove([refOf(entry)])
  await changed(client)
}
