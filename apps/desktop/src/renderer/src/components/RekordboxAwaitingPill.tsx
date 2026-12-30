import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AwaitingState } from '../../../shared/types'
import { useKeyedChange } from '../hooks/useKeyedChange'
import { FLOAT_SURFACE } from '../lib/floatSurface'
import { UnanalyzedRing } from './UnanalyzedRing'

export function RekordboxAwaitingPill({
  state,
  running,
  canOpen,
  canShow,
  onShow,
  onOpen,
  onMenuOpen,
}: {
  state: AwaitingState
  running: boolean
  canOpen: boolean
  canShow: boolean
  onShow: () => void
  onOpen: () => void
  onMenuOpen?: () => void
}): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  const [open, setOpen] = useState(false)
  const keyed = useKeyedChange(open)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
    }
    const onPointer = (e: PointerEvent): void => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  const hidden = state.tracks === 0
  useEffect(() => {
    if (hidden) setOpen(false)
  }, [hidden])
  if (hidden) return null
  const openBlocked = running || !canOpen
  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        data-testid="rekordbox-awaiting-pill"
        aria-expanded={open}
        aria-label={tr('rekordboxAwaiting.pill', { count: state.tracks })}
        onClick={() => {
          if (!open) onMenuOpen?.()
          setOpen(!open)
        }}
        className="press flex min-w-12 items-center justify-center gap-1.5 rounded-full border border-[var(--color-line-strong)] px-2.5 py-1 text-xs text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
      >
        <UnanalyzedRing className="size-3" aria-hidden="true" />
        <span className="tabular-nums">{state.tracks}</span>
      </button>
      {open && (
        <div
          data-testid="rekordbox-awaiting-menu"
          data-bare={keyed}
          className={`${FLOAT_SURFACE} animate-pop-flat absolute top-full right-0 z-30 mt-1.5 w-80 origin-top-right p-2`}
        >
          <p className="px-1.5 text-xs font-semibold text-fg">
            {tr('rekordboxAwaiting.title', { count: state.tracks })}
          </p>
          {state.withCues > 0 && (
            <p
              data-testid="rekordbox-awaiting-with-cues"
              className="mt-1 px-1.5 text-xs text-fg-muted"
            >
              {tr('rekordboxAwaiting.withCues', { count: state.withCues })}
            </p>
          )}
          <div className="mt-2 flex justify-end gap-2 text-xs">
            <button
              type="button"
              data-testid="rekordbox-awaiting-show"
              aria-disabled={!canShow}
              onClick={() => {
                if (!canShow) return
                setOpen(false)
                onShow()
              }}
              className="press rounded px-2 py-1 text-fg-muted hover:bg-[var(--color-hover)] aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"
            >
              {tr('rekordboxAwaiting.show')}
            </button>
            <button
              type="button"
              data-testid="rekordbox-awaiting-open"
              aria-disabled={openBlocked}
              onClick={() => {
                if (openBlocked) return
                setOpen(false)
                onOpen()
              }}
              className="press rounded bg-[var(--color-accent)] px-2 py-1 font-medium text-[var(--color-on-accent)] hover:bg-[var(--color-accent-hover)] aria-disabled:opacity-40 aria-disabled:hover:bg-[var(--color-accent)]"
            >
              {tr('rekordboxAwaiting.open')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
