import type { QueryClient } from '@tanstack/react-query'
import type { OtherAudioFormat } from '../../../shared/analysisShift'
import { type GridRef, type GridReviews, gridRefOf } from '../../../shared/gridReview'
import { type AudioLengths, shiftedAudio } from '../../../shared/otherAudio'
import type { SaveCuesRequest } from '../../../shared/types'
import { gridReviewsQuery } from '../hooks/useGridReviews'
import { forgetGridAdjust, keptRelocated } from './cueSession'
import { type CollectionSettings, gridRefIn } from './gridCollection'

export type ShiftedRead = AudioLengths & { format?: OtherAudioFormat }

// The two lengths the verdict was told by: either one another (the file edited again, or
// analysed again in the program) and the track is looked at anew. Not the grid: the batch
// works the grid of a reviewed track, and its own save must not bring the track back.
export const reviewedAudioOf = ({ analysisMs, fileMs }: AudioLengths): string =>
  `${analysisMs}:${fileMs}`

// By content id alone: the same id in another collection with the very same two lengths is not
// a track there is.
export function audioReviewedIn(
  reviews: GridReviews | undefined,
  contentId: string,
  read: AudioLengths,
): boolean {
  const audio = reviewedAudioOf(read)
  return Object.entries(reviews?.audioReviewed ?? {}).some(
    ([key, reviewed]) => reviewed === audio && gridRefOf(key).contentId === contentId,
  )
}

// Asked of the reviews already read, so it reads nothing.
const reviewedAudio = (client: QueryClient, contentId: string, read: AudioLengths): boolean =>
  audioReviewedIn(client.getQueryData<GridReviews>(gridReviewsQuery.queryKey), contentId, read)

// The analysis sits a few frames off the file and nobody has dealt with it: neither relocated
// onto today's audio in a draft, nor reviewed by the DJ on this file and this analysis. Its
// grid and cues are off the music, so nothing is written on them with nobody watching. The
// format is only taken with the lengths of the same read: an ALAC reads 'aac' where the two
// bands agree.
export function heldOnShiftedAudio(
  client: QueryClient,
  contentId: string,
  read: ShiftedRead,
): boolean {
  const { analysisMs, fileMs, format } = read
  if (format === undefined || !shiftedAudio({ analysisMs, fileMs, format })) return false
  return !keptRelocated(contentId) && !reviewedAudio(client, contentId, read)
}

// The DJ took a track a few frames off its file as it is, on this file and this analysis, from
// its entry in To review or from the editor's notice, whether the track had an entry or not.
export async function reviewShiftedAudio(
  client: QueryClient,
  { collection, contentId }: GridRef,
  read: AudioLengths,
): Promise<void> {
  await window.api.gridReviews.reviewAudio({ collection, contentId }, reviewedAudioOf(read))
  forgetGridAdjust(contentId)
  await client.invalidateQueries({ queryKey: gridReviewsQuery.queryKey })
}

// A save of a draft relocated onto today's audio, which the program took, answers the track on
// the file and analysis it was relocated on. Until the save writes today's wave into the
// analysis the two lengths still disagree, and once the save leaves the queue nothing marks
// the track relocated: the editor would offer Relocate again and move the cues a second time.
// The lengths are those of the read the draft was relocated on, taken before the save.
export async function answerRelocated(
  client: QueryClient,
  settings: CollectionSettings,
  req: Pick<SaveCuesRequest, 'contentId' | 'relocated'>,
  read: AudioLengths | null | undefined,
): Promise<void> {
  if (!req.relocated) return
  if (!read?.analysisMs || !read.fileMs) {
    window.api.logError(`relocated save of ${req.contentId} left unanswered: no read of its audio`)
    return
  }
  await reviewShiftedAudio(client, gridRefIn(settings, req.contentId), read)
}
