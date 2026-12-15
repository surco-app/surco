import { useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { GridReviewEntry } from '../../../shared/gridReview'
import { useReviewReplaced } from '../hooks/useReplacedTracks'
import { forgetGridReviews, restoreGridReview } from '../lib/gridReviewActions'
import { offerShortcutUndo } from '../lib/shortcutUndo'
import { useAppSettings } from '../lib/settingsContext'
import { useToast } from '../lib/toastContext'

// Closes the review in every program at once, with no question: the notice's Undo (and ⌘Z
// while it is up) puts the entry back exactly as it was, so a misclick costs nothing.
// onPress runs before the review: the button is about to unmount with its row, so the
// cue editor takes the focus back while it still can, and its keys stay with the track.
// Reviewed says the DJ has looked at the track, so what Surco had to say about its grid goes
// with it, and comes back with the Undo.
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
  const settings = useAppSettings()
  const { review, restore } = useReviewReplaced()
  const { reportUndo } = useToast()
  const onClick = async () => {
    onPress?.()
    const before = await review(path)
    if (!before) return
    if (grid) await forgetGridReviews(queryClient, settings, [grid.contentId])
    const undo = () => {
      withdraw()
      void restore(before)
      if (grid) void restoreGridReview(queryClient, grid)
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
      className={`press flex shrink-0 items-center whitespace-nowrap font-medium hover:bg-[var(--color-hover)] ${
        inNotice
          ? 'gap-1 rounded px-1.5 text-accent'
          : 'h-6 gap-1.5 rounded-full border border-[var(--color-line-strong)] px-3 text-xs text-fg'
      }`}
    >
      <Check className="h-3 w-3" aria-hidden="true" />
      {tr('editor.cues.replaced.reviewed')}
    </button>
  )
}
