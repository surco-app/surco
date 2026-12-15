import type { LucideIcon } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useFittingLabel } from '../hooks/useFittingLabel'
import { BatchDoneLine } from './BatchDoneLine'
import { Tooltip } from './Tooltip'

// The button's px-3, 1 px borders, 12 px icon and gap-2: what it holds besides its words.
const BUTTON_CHROME_PX = 46

// The three panels a section slot shows when its per-track control has no story to tell —
// under a multi-selection, or in overwrite mode. They were written inline inside the section
// router's switch, three walls of JSX in the middle of a routing decision.

// A section slot whose per-track control is replaced by one bulk action: the section keeps
// its heading (so reordering still lands it where the user put it) and offers the single
// operation that DOES make sense across a selection. The button says the action with its
// count on one line; the sentence that says what it does rides the hover, and the verb alone
// stands in when even the count does not fit the editor's width.
export function BulkActionSection({
  testid,
  buttonTestid,
  title,
  label,
  verb,
  tip,
  icon: Icon,
  onClick,
  done,
}: {
  testid: string
  buttonTestid: string
  title: string
  label: string
  verb: string
  tip: string
  icon: LucideIcon
  onClick: () => void
  done?: { text: string; onUndo?: () => void; empty?: boolean }
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const fit = useFittingLabel(label, verb, BUTTON_CHROME_PX)
  return (
    <div
      data-testid={testid}
      className="mt-6 border-t border-[var(--color-line)] pt-6 compact:mt-3 compact:pt-3"
    >
      <p className="text-section font-semibold text-fg-muted">{title}</p>
      <div ref={fit.slotRef} className="mt-3 text-xs">
        <button
          type="button"
          data-testid={buttonTestid}
          aria-label={fit.shortened ? label : undefined}
          onClick={onClick}
          className="press relative inline-flex items-center gap-2 rounded-lg border border-[var(--color-line-strong)] px-3 py-1.5 text-fg-muted transition-colors hover:text-fg"
        >
          <Icon className="h-3 w-3" aria-hidden="true" />
          {fit.text}
          <Tooltip label={tip} />
        </button>
      </div>
      {done && (
        <div className="mt-3">
          {done.onUndo ? (
            <BatchDoneLine
              testid={`${testid}-done`}
              text={done.text}
              undoLabel={tr('notices.trimUndo')}
              onUndo={done.onUndo}
            />
          ) : (
            <BatchDoneLine testid={`${testid}-done`} text={done.text} empty={done.empty} />
          )}
        </div>
      )}
    </div>
  )
}

// Overwrite mode pins the output name to the original, so the File Name section has nothing
// to edit — it states what the export will do instead. A lossy source rewritten in place is
// the one case worth colouring: that original is not coming back.
export function OverwriteNotice({
  title,
  hint,
  lossy,
}: {
  title: string
  hint: string
  lossy: boolean
}): React.JSX.Element {
  return (
    <div
      data-testid="overwrite-notice"
      className="mt-6 border-t border-[var(--color-line)] pt-6 compact:mt-3 compact:pt-3"
    >
      <p className="text-section font-semibold text-fg-muted">{title}</p>
      <p
        className={`mt-2 text-xs ${lossy ? 'text-danger' : 'text-fg-dim'}`}
        data-testid="overwrite-hint"
      >
        {hint}
      </p>
    </div>
  )
}
