import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { CollectionTrack } from '../../../shared/types'
import { TrackCover } from './TrackCover'

// The player's bar over the decks: what is being tried on the left, the beat meter dead
// centre where both decks' waves meet, and the controls that act on both decks on the right.
export function MixBar({
  a,
  b,
  meter,
  drops,
  quantize,
}: {
  a: CollectionTrack | undefined
  b: CollectionTrack | undefined
  meter: React.ReactNode
  drops: React.ReactNode
  quantize: React.ReactNode
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <div
      data-testid="mix-bar"
      className="-mx-8 grid h-[52px] shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center border-b border-[var(--color-line)] pr-5 pl-[84px]"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="shrink-0 text-sm font-semibold text-fg">{tr('editor.matchingMix')}</span>
        {a && <TrackCover path={a.path} size={18} radius={4} testid="mix-bar-cover-a" />}
        {a && (
          <span
            data-testid="mix-bar-a"
            className="min-w-0 truncate text-xs text-[var(--color-accent)]"
          >
            {a.title}
          </span>
        )}
        {a && b && (
          <span aria-hidden="true" className="shrink-0 text-xs text-fg-faint">
            →
          </span>
        )}
        {b && <TrackCover path={b.path} size={18} radius={4} testid="mix-bar-cover-b" />}
        {b && (
          <span
            data-testid="mix-bar-b"
            className="min-w-0 truncate text-xs text-[var(--color-warn)]"
          >
            {b.title}
          </span>
        )}
      </div>
      {meter}
      <div className="flex min-w-0 items-center gap-2 pl-4">
        {drops}
        <div className="ml-auto flex items-center">{quantize}</div>
      </div>
    </div>
  )
}
