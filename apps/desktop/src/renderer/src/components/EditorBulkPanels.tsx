import type { LucideIcon } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useFittingLabel } from '../hooks/useFittingLabel'
import { SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { BatchDoneLine } from './BatchDoneLine'
import { SECTION_FOOT, SECTION_ROOT, SectionTitle } from './SectionStrip'
import { Tooltip } from './Tooltip'

// The button's px-3, 12 px icon and gap-2: what it holds besides its words.
const BUTTON_CHROME_PX = 44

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
    <div data-testid={testid} className={SECTION_ROOT}>
      <SectionTitle>{title}</SectionTitle>
      <div className={SECTION_FOOT}>
        <div ref={fit.slotRef} className="mt-3 text-xs">
          <button
            type="button"
            data-testid={buttonTestid}
            aria-label={fit.shortened ? label : undefined}
            onClick={onClick}
            className={`relative -ml-3 ${SECONDARY_BUTTON_SMALL}`}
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
    <div data-testid="overwrite-notice" className={SECTION_ROOT}>
      <SectionTitle>{title}</SectionTitle>
      <p
        className={`mt-3 ${SECTION_FOOT} text-xs ${lossy ? 'text-danger' : 'text-fg-dim'}`}
        data-testid="overwrite-hint"
      >
        {hint}
      </p>
    </div>
  )
}
