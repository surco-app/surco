import { useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { GridReviewEntry } from '../../../shared/gridReview'
import { useReviewReplaced } from '../hooks/useReplacedTracks'
import { trackCuesQuery } from '../hooks/useTrackCues'
import { SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { isAdjusted, restoreGridReview, reviewGrid } from '../lib/gridReviewActions'
import { offerShortcutUndo } from '../lib/shortcutUndo'
import { useToast } from '../lib/toastContext'

// Closes the review in every program at once, with no question: the notice's Undo (and ⌘Z
// while it is up) puts the entry back exactly as it was, so a misclick costs nothing.
// onPress runs before the review: the button is about to unmount with its row, so the
// cue editor takes the focus back while it still can, and its keys stay with the track.
// Reviewed says the DJ has looked at the track, so what Surco had to say about its grid is
// answered as the Reviewed of the grid's own notice answers it, and comes back with the Undo.
export function ReviewedButton({
  path,
  name,
  onPress,
  inNotice,
  grid,
}: {
  path: string
  name: string
  onPress?: () => void
  inNotice?: boolean
  grid?: GridReviewEntry
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const queryClient = useQueryClient()
  const { review, restore } = useReviewReplaced()
  const { reportUndo } = useToast()
  // Taking a grid set aside as it is needs to know which grid: unread, it stays to review.
  const reviewAsRead = async (entry: GridReviewEntry): Promise<boolean> => {
    if (isAdjusted(entry)) {
      await reviewGrid(queryClient, entry, '')
      return true
    }
    const read = await queryClient.fetchQuery(trackCuesQuery(entry.contentId)).catch(() => null)
    if (!read) return false
    await reviewGrid(queryClient, entry, read.gridFingerprint)
    return true
  }
  const onClick = async () => {
    onPress?.()
    const before = await review(path)
    if (!before) return
    const answered = grid !== undefined && (await reviewAsRead(grid))
    const undo = () => {
      withdraw()
      void restore(before)
      if (answered) void restoreGridReview(queryClient, grid)
    }
    const dismiss = reportUndo(tr('notices.reviewed', { name }), undo, () => withdraw())
    const withdraw = offerShortcutUndo(() => {
      dismiss()
      undo()
    })
  }
  return (
    <button
      type="button"
      data-testid="cues-reviewed"
      onClick={() => onClick().catch((error) => window.api.logError(String(error)))}
      className={
        inNotice
          ? 'press flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 font-medium text-accent hover:bg-[var(--color-hover)]'
          : `${SECONDARY_BUTTON_SMALL} shrink-0 whitespace-nowrap`
      }
    >
      <Check className="h-3 w-3" aria-hidden="true" />
      {tr('editor.cues.replaced.reviewed')}
    </button>
  )
}
