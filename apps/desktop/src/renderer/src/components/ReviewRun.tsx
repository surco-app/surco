import { ListChecks } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'

export function ReviewRunStart({ onStart }: { onStart: () => void }): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <button
      type="button"
      data-testid="review-run-start"
      onClick={onStart}
      className="press flex h-8 compact:h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-sm text-[var(--color-accent)] outline-none hover:bg-[var(--color-hover)]"
    >
      <ListChecks className="h-4 w-4" aria-hidden="true" />
      {tr('editor.cues.reviewRun.start')}
    </button>
  )
}
