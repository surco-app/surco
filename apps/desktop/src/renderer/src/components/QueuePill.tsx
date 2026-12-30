import { Clock, Loader2 } from 'lucide-react'
import type React from 'react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RekordboxQueueState } from '../../../shared/types'
import { FLOAT_SURFACE } from '../lib/floatSurface'
import { partText, pillCount, pillText, type QueueWords } from '../lib/rekordboxQueueText'
import { GRADE_MARK } from './LoudnessReadout'
import { Tooltip } from './Tooltip'
import { returnFocusTo, useFocusHandBack } from './useFocusTrap'

export interface ProgramQueue {
  testid: string
  words: QueueWords
  state: RekordboxQueueState
  onApplyNow: () => void
  onDiscard: () => void
}

// What waits for the DJ programs to close, all of them in one pill. It shows how many and
// nothing else: a sentence there took the room of the last thing done (ActionLine). Which
// program and what for is in its tooltip and its menu.
export function QueuePill({
  queues,
  up = false,
  home,
}: {
  queues: ProgramQueue[]
  // At the foot of a window the menu opens over the pill.
  up?: boolean
  // Who answers the keyboard where the pill stands, if anybody does: it gets the focus back
  // once the menu closes.
  home?: React.RefObject<HTMLElement | null>
}): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLButtonElement>(null)
  const { onFocus, onBlur, handBack } = useFocusHandBack(pillRef)
  // After every render: the menu may have closed, or a program in it run out of changes.
  useLayoutEffect(() => handBack(pillRef.current ?? home?.current))
  useLayoutEffect(() => {
    if (!open && home && rootRef.current?.contains(document.activeElement))
      returnFocusTo(home.current)
  }, [open, home])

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

  const waiting = queues.flatMap((queue) => {
    const text = pillText(tr, queue.state, queue.words)
    return text ? [{ queue, text }] : []
  })
  const hidden = waiting.length === 0
  useEffect(() => {
    if (hidden) setOpen(false)
  }, [hidden])
  if (hidden) return null
  const said = waiting.map(({ text }) => text).join(' · ')
  const count = waiting.reduce((sum, { queue }) => sum + pillCount(queue.state), 0)
  const halted = waiting.some(({ queue }) => queue.state.halted)
  const writing = waiting.some(({ queue }) => queue.state.writing)
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only remembers which of its buttons has the focus.
    <div
      ref={rootRef}
      onFocus={onFocus}
      onBlur={onBlur}
      className="relative"
    >
      <button
        ref={pillRef}
        type="button"
        data-testid="queue-pill"
        aria-expanded={open}
        aria-label={said}
        onClick={() => setOpen((v) => !v)}
        className="press flex items-center justify-center gap-1.5 rounded-full border border-[var(--color-line-strong)] px-2.5 py-1 text-xs text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
      >
        <span className="flex h-3 w-3 items-center justify-center" aria-hidden="true">
          {halted ? (
            <span
              data-testid="queue-pill-halted"
              data-shape={GRADE_MARK.bad.shape}
              className={GRADE_MARK.bad.className}
            />
          ) : writing ? (
            <Loader2
              data-testid="queue-pill-writing"
              className="h-3 w-3 animate-spin motion-reduce:animate-none"
            />
          ) : (
            <Clock data-testid="queue-pill-waiting" className="h-3 w-3" />
          )}
        </span>
        {/* Room for two digits from the first, so the bar to its left stays put as they add up. */}
        <span className="min-w-[2ch] text-center tabular-nums">{count > 0 && count}</span>
        <Tooltip label={open ? '' : said} />
      </button>
      {open && (
        <div
          data-testid="queue-menu"
          className={`${FLOAT_SURFACE} animate-pop-flat absolute ${up ? 'bottom-full left-0 mb-1.5 max-h-[60vh] origin-bottom-left' : 'top-full right-0 mt-1.5 max-h-[calc(100vh-4rem)] origin-top-right'} z-30 w-80 divide-y divide-[var(--color-line)] overflow-auto p-2`}
        >
          {waiting.map(({ queue, text }) => (
            <QueuePart
              key={queue.testid}
              queue={queue}
              title={text}
              onDone={() => setOpen(false)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function QueuePart({
  queue: { testid, words, state, onApplyNow, onDiscard },
  title,
  onDone,
}: {
  queue: ProgramQueue
  title: string
  onDone: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [confirming, setConfirming] = useState(false)
  const titleId = useId()
  // Discard and its question take each other's place, so the focus goes to what replaced the
  // button pressed: first the answer that keeps everything.
  const swapped = useRef(false)
  const swapRef = useRef<HTMLButtonElement>(null)
  const ask = (asking: boolean): void => {
    swapped.current = true
    setConfirming(asking)
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: it is the change that swaps the buttons.
  useLayoutEffect(() => {
    if (swapped.current) returnFocusTo(swapRef.current)
    swapped.current = false
  }, [confirming])
  return (
    <section
      data-testid={`${testid}-part`}
      aria-labelledby={titleId}
      className="py-2 first:pt-0 last:pb-0"
    >
      <h2 id={titleId} className="mb-1 px-1.5 text-xs font-semibold text-fg">
        {title}
      </h2>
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
        <div className="mt-2 text-xs">
          <p className="mb-2 px-1.5 text-fg-muted">{tr(words.discardConfirm)}</p>
          <div className="flex justify-end gap-2">
            <button
              ref={swapRef}
              type="button"
              data-testid={`${testid}-discard-no`}
              onClick={() => ask(false)}
              className="press rounded px-2 py-1 text-fg-muted hover:bg-[var(--color-hover)]"
            >
              {tr('rekordboxQueue.discardNo')}
            </button>
            <button
              type="button"
              data-testid={`${testid}-discard-yes`}
              onClick={() => {
                onDiscard()
                onDone()
              }}
              className="press rounded px-2 py-1 text-danger hover:bg-[var(--color-hover)]"
            >
              {tr('rekordboxQueue.discardYes')}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex justify-end gap-2 text-xs">
          <button
            ref={swapRef}
            type="button"
            data-testid={`${testid}-discard`}
            onClick={() => ask(true)}
            className="press rounded px-2 py-1 text-fg-muted hover:bg-[var(--color-hover)]"
          >
            {tr('rekordboxQueue.discard')}
          </button>
          {state.items.length > 0 && (
            <button
              type="button"
              data-testid={`${testid}-apply`}
              onClick={() => {
                onApplyNow()
                onDone()
              }}
              className="press rounded bg-[var(--color-accent-soft)] px-2 py-1 text-fg hover:bg-[var(--color-hover)]"
            >
              {tr('rekordboxQueue.applyNow')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
