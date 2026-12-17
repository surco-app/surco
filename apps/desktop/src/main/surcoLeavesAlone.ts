import type { OtherAudioFormat } from '../shared/analysisShift'
import { audioReviewedIn, type GridReviews } from '../shared/gridReview'
import { type AudioLengths, analysedOtherAudio, shiftedAudio } from '../shared/otherAudio'

export type HeldRead = AudioLengths & { format?: OtherAudioFormat }

// What Surco does in main by itself, with nobody watching (marking a new track, completing cues
// on close, borrowing rekordbox's analysis for another program), waits on the tracks the page's
// batches wait on (surcoLeavesAlone there): an analysis of another audio, and one a few frames
// off its file the DJ has not reviewed on this file and this analysis. A draft relocated onto
// today's audio is the page's; saved, it writes today's wave and the two lengths agree. The
// format is only taken with the lengths of the same read.
export function surcoLeavesAlone(contentId: string, read: HeldRead, reviews: GridReviews): boolean {
  if (analysedOtherAudio(read)) return true
  const { analysisMs, fileMs, format } = read
  if (format === undefined || !shiftedAudio({ analysisMs, fileMs, format })) return false
  return !audioReviewedIn(reviews, contentId, read)
}

export async function leftAloneAmong(
  ids: string[],
  lengthsOf: (ids: string[]) => Promise<Record<string, HeldRead>>,
  reviews: () => GridReviews,
): Promise<Set<string>> {
  const lengths = await lengthsOf(ids)
  const now = reviews()
  return new Set(ids.filter((id) => surcoLeavesAlone(id, lengths[id] ?? {}, now)))
}
