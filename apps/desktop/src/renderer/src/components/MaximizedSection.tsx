import { Minimize2 } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useMaximizedSection } from '../hooks/useEditorSections'
import { isMacOS } from '../lib/platform'
import type { TrackItem } from '../types'
import { MaximizedBarSlot } from './MaximizedBarSlot'
import { MAXIMIZED_TITLE_ID, SectionHelp } from './SectionHeader'
import { useLiftsToasts } from './ToastStack'
import { TrackHeading, trackInfoOf } from './TrackHeading'

// A section on the whole window, laid out like the full cue editor: which track it is, what the
// section found, what is looked at with all the height left over, and the controls at the foot.
export function MaximizedSection({
  item,
  title,
  help,
  finding,
  figures,
  controls,
  children,
}: {
  item: TrackItem
  title: string
  help?: string
  // What the section says of this track, beside its name.
  finding: React.ReactNode
  figures?: React.ReactNode
  controls: React.ReactNode
  // One of them grows; it needs `min-h-0 flex-1`.
  children: React.ReactNode
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { setMaximized } = useMaximizedSection()
  useLiftsToasts()
  return (
    <div className="flex h-full flex-col gap-3">
      {/* Under the window's traffic lights, and it moves the window like the bar it covers. */}
      {isMacOS() && (
        <div
          aria-hidden="true"
          className="-mb-3 h-10 shrink-0"
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        />
      )}
      <div data-testid="maximized-heading" className="flex shrink-0 items-center gap-3 pb-1">
        <TrackHeading testid="maximized" track={trackInfoOf(item)} durationSec={item.duration} />
        <MaximizedBarSlot />
        <button
          type="button"
          data-testid="section-maximize"
          aria-label={tr('editor.sectionRestore')}
          onClick={() => setMaximized(null)}
          className="press flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-faint transition-colors hover:bg-[var(--color-line-strong)] hover:text-fg"
        >
          <Minimize2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <h2
          id={MAXIMIZED_TITLE_ID}
          data-testid="section-title"
          className="shrink-0 text-section font-semibold text-fg"
        >
          {title}
        </h2>
        {help && <SectionHelp help={help} />}
        <div className="min-w-0 flex-1">{finding}</div>
        {figures}
      </div>
      {children}
      <div data-toast-lift className="shrink-0">
        {controls}
      </div>
    </div>
  )
}
