import { useEffect, useRef } from 'react'
import type { GridReviewsHere } from '../lib/gridCollection'
import { rejudgeAside } from '../lib/gridReviewActions'
import { onSweptGridCheck } from './useGridChecks'

// One track at a time, as the list's sweep hears it now: never a pass over To review at launch,
// and never on a reading not heard again yet.
export function useRejudgedGridAsides(reviews: GridReviewsHere, toleranceMs: number): void {
  const latest = useRef({ reviews, toleranceMs })
  latest.current = { reviews, toleranceMs }
  useEffect(
    () =>
      onSweptGridCheck((contentId, check, lengths) => {
        const { reviews, toleranceMs } = latest.current
        const entry = reviews.entries.find((e) => e.contentId === contentId)
        if (entry) void rejudgeAside(entry, check, toleranceMs, lengths).catch(() => {})
      }),
    [],
  )
}
