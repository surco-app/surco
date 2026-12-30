import { Clock, Loader2 } from 'lucide-react'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RekordboxQueueState } from '../../../shared/types'
import { useKeyedChange } from '../hooks/useKeyedChange'
import { FLOAT_SURFACE } from '../lib/floatSurface'
import {
  partText,
  pillText,
  type QueueWords,
  REKORDBOX_QUEUE_WORDS,
} from '../lib/rekordboxQueueText'

export function RekordboxQueuePill({
  state,
  onApplyNow,
  onDiscard,
  words = REKORDBOX_QUEUE_WORDS,
  testid = 'rekordbox-queue',
}: {
  state: RekordboxQueueState
  onApplyNow: () => void
  onDiscard: () => void
  words?: QueueWords
  testid?: string
}): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  const [open, setOpen] = useState(false)
  const keyed = useKeyedChange(open)
  const [confirming, setConfirming] = useState(false)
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

  const text = pillText(tr, state, words)
  const hidden = !text
  useEffect(() => {
    if (!hidden) return
    setOpen(false)
    setConfirming(false)
  }, [hidden])
  if (!text) return null
  // Once the program closes the same tracks are written and the words change length: the pill
  // holds both, unseen in its own cell, so the pills to its left never slide when they change.
  const sizes =
    state.tracks > 0 || state.changes > 0
      ? [
          pillText(tr, { ...state, writing: undefined, halted: undefined }, words),
          pillText(tr, { ...state, writing: true, halted: undefined }, words),
        ]
      : []
  return (
    <div ref={rootRef} className="relative grid">
      {sizes.map((size) => (
        <span
          key={size}
          data-testid={`${testid}-pill-sizer`}
          aria-hidden="true"
          className="invisible col-start-1 row-start-1 flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs"
        >
          <span className="h-3 w-3 shrink-0" />
          {size}
        </span>
      ))}
      <button
        type="button"
        data-testid={`${testid}-pill`}
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v)
          setConfirming(false)
        }}
        className="press col-start-1 row-start-1 flex items-center justify-center gap-1.5 rounded-full border border-[var(--color-line-strong)] px-2.5 py-1 text-xs text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
      >
        {state.writing && !state.halted ? (
          <Loader2
            data-testid={`${testid}-pill-writing`}
            className="h-3 w-3 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : (
          <Clock data-testid={`${testid}-pill-waiting`} className="h-3 w-3" aria-hidden="true" />
        )}
        {text}
      </button>
      {open && (
        <div
          data-testid={`${testid}-menu`}
          data-bare={keyed}
          className={`${FLOAT_SURFACE} animate-pop-flat absolute top-full right-0 z-30 mt-1.5 w-80 origin-top-right p-2`}
        >
          {state.halted && (
            <p data-testid={`${testid}-halted`} className="mb-2 px-1.5 text-xs text-danger">
              {tr(words.halted)}
            </p>
          )}
          {state.elsewhere !== undefined && (
            <p data-testid={`${testid}-elsewhere`} className="mb-2 px-1.5 text-xs text-fg-muted">
              {tr(words.elsewhere, { count: state.elsewhere })}
            </p>
          )}
          <ul className="max-h-64 space-y-1 overflow-auto">
            {state.items.map((item) => (
              <li
                key={item.key}
                data-testid={`${testid}-item-${item.key}`}
                className="rounded px-1.5 py-1 text-xs"
              >
                <span className="block truncate text-fg">{item.label}</span>
                <span className="block truncate text-fg-faint">
                  {item.parts.map((p) => partText(tr, p, words)).join(', ')}
                </span>
              </li>
            ))}
          </ul>
          {confirming ? (
            <div className="mt-2 border-t border-[var(--color-line)] pt-2 text-xs">
              <p className="mb-2 text-fg-muted">{tr(words.discardConfirm)}</p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  data-testid={`${testid}-discard-no`}
                  onClick={() => setConfirming(false)}
                  className="press rounded px-2 py-1 text-fg-muted hover:bg-[var(--color-hover)]"
                >
                  {tr('rekordboxQueue.discardNo')}
                </button>
                <button
                  type="button"
                  data-testid={`${testid}-discard-yes`}
                  onClick={() => {
                    setOpen(false)
                    setConfirming(false)
                    onDiscard()
                  }}
                  className="press rounded px-2 py-1 text-danger hover:bg-[var(--color-hover)]"
                >
                  {tr('rekordboxQueue.discardYes')}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex justify-end gap-2 border-t border-[var(--color-line)] pt-2 text-xs">
              <button
                type="button"
                data-testid={`${testid}-discard`}
                onClick={() => setConfirming(true)}
                className="press rounded px-2 py-1 text-fg-muted hover:bg-[var(--color-hover)]"
              >
                {tr('rekordboxQueue.discard')}
              </button>
              {state.items.length > 0 && (
                <button
                  type="button"
                  data-testid={`${testid}-apply`}
                  onClick={() => {
                    setOpen(false)
                    onApplyNow()
                  }}
                  className="press rounded bg-[var(--color-accent-soft)] px-2 py-1 text-fg hover:bg-[var(--color-hover)]"
                >
                  {tr('rekordboxQueue.applyNow')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
