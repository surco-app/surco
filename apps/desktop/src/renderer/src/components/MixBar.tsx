import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { CollectionTrack } from '../../../shared/types'
import { TrackCover } from './TrackCover'

// The player's bar over the waves: what is being tried on the left and, over the waves that
// show them, whether the drops land together.
export function MixBar({
  a,
  b,
  drops,
}: {
  a: CollectionTrack | undefined
  b: CollectionTrack | undefined
  drops: React.ReactNode
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <div
      data-testid="mix-bar"
      className="-mx-8 flex h-[52px] shrink-0 items-center justify-between gap-4 border-b border-[var(--color-line)] pr-5 pl-[84px]"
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
      <div className="flex shrink-0 items-center">{drops}</div>
    </div>
  )
}
