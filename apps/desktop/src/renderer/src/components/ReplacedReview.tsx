import { useQueryClient } from '@tanstack/react-query'
import { Check, CircleAlert } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { GridReviewEntry } from '../../../shared/gridReview'
import { useRaisedWords } from '../hooks/useRaisedWords'
import { useReviewReplaced } from '../hooks/useReplacedTracks'
import { trackCuesQuery } from '../hooks/useTrackCues'
import { useActionLine } from '../lib/actionLine'
import { SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { isAdjusted, restoreGridReview, reviewGrid } from '../lib/gridReviewActions'
import { useToast } from '../lib/toastContext'
import { Tooltip } from './Tooltip'

// Closes the review in every program at once, with no question: the notice's Undo (and
// ⌘Z) puts the entry back exactly as it was, so a misclick costs nothing.
// onPress runs before the review: the button is about to unmount with its row, so the
// cue editor takes the focus back while it still can, and its keys stay with the track.
// Reviewed says the DJ has looked at the track, so what Surco had to say about its grid is
// answered as the Reviewed of the grid's own notice answers it, and comes back with the Undo.
// onGridKept: that part did not go through, which is said on the grid's own notice, still there.
// failed: the words of the last press when it closed nothing. Its mark takes the place of the
// check, so nothing beside the button moves.
export function ReviewedButton({
  path,
  name,
  onPress,
  inNotice,
  grid,
  onGridKept,
  failed = null,
  onFailed,
}: {
  path: string
  name: string
  onPress?: () => void
  inNotice?: boolean
  grid?: GridReviewEntry
  onGridKept?: () => void
  failed?: string | null
  onFailed?: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const queryClient = useQueryClient()
  const { review, restore } = useReviewReplaced()
  const { reportUndo } = useToast()
  const line = useActionLine()
  const raised = useRaisedWords(failed)
  const label = tr('editor.cues.replaced.reviewed')
  // Taking a grid set aside as it is needs to know which grid: unread, it stays to review.
  const reviewAsRead = async (entry: GridReviewEntry): Promise<boolean> => {
    if (isAdjusted(entry)) return reviewGrid(queryClient, entry, '')
    const read = await queryClient.fetchQuery(trackCuesQuery(entry.contentId)).catch(() => null)
    if (!read) return false
    return reviewGrid(queryClient, entry, read.gridFingerprint)
  }
  const went = (write: Promise<void>): Promise<boolean> =>
    write.then(
      () => true,
      (error) => {
        window.api.logError(String(error))
        return false
      },
    )
  const onClick = async () => {
    onPress?.()
    const before = await review(path).catch((error) => {
      window.api.logError(String(error))
      onFailed?.()
      return null
    })
    if (!before) return
    const answered =
      grid !== undefined &&
      (await reviewAsRead(grid).catch((error) => {
        window.api.logError(String(error))
        return false
      }))
    const gridKept = grid !== undefined && !answered
    const said = tr(gridKept ? 'notices.conversionReviewed' : 'notices.reviewed', { name })
    reportUndo(said, () =>
      Promise.all([
        went(restore(before)),
        !answered || went(restoreGridReview(queryClient, grid)),
      ]).then(([conversion, listed]) => {
        if (conversion && listed) return true
        // The conversion back, only its grid is missing there.
        line.arrive({
          text: conversion
            ? tr('notices.notBackInReview', { name })
            : tr('notices.notUndone', { what: said }),
          tone: 'warn',
          testid: 'app-notice',
        })
        return false
      }),
    )
    // After the Undo: it may be told in the bar's line too, where the one said last is read.
    if (gridKept) onGridKept?.()
  }
  return (
    <button
      type="button"
      data-testid="cues-reviewed"
      aria-label={failed ? `${failed} ${label}` : undefined}
      onClick={() => onClick().catch((error) => window.api.logError(String(error)))}
      className={
        inNotice
          ? 'press relative flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 font-medium text-accent hover:bg-[var(--color-hover)]'
          : `${SECONDARY_BUTTON_SMALL} relative shrink-0 whitespace-nowrap`
      }
    >
      {failed ? (
        <>
          <CircleAlert className="h-3 w-3 text-danger" aria-hidden="true" />
          <Tooltip key={String(raised)} label={failed} shown={raised} />
        </>
      ) : (
        <Check className="h-3 w-3" aria-hidden="true" />
      )}
      {label}
    </button>
  )
}
