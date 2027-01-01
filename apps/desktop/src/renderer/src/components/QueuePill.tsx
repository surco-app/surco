import { Clock, Loader2 } from 'lucide-react'
import type React from 'react'
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RekordboxQueueState } from '../../../shared/types'
import { usePillMenu } from '../hooks/usePillMenu'
import { SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { FLOAT_SURFACE } from '../lib/floatSurface'
import {
  type CueSpot,
  partText,
  pillCount,
  pillText,
  type QueueNotice,
  type QueueWords,
} from '../lib/rekordboxQueueText'
import { CloseButton, Cut, Mark } from './ActionLine'
import { Tooltip } from './Tooltip'
import { returnFocusTo } from './useFocusTrap'

export interface ProgramQueue {
  testid: string
  words: QueueWords
  state: RekordboxQueueState
  notices: QueueNotice[]
  onCloseNotice: (key: string) => void
  onGoToCue: (spot: CueSpot) => void
  busy: boolean
  stillOpen: boolean
  stillWaits: boolean
  isOpen: () => Promise<boolean>
  // Both answer whether the menu has nothing else to say.
  onApplyNow: () => Promise<boolean>
  onCloseProgram?: () => Promise<boolean>
  onDiscard: () => void
  // What to do about a library left neither saved nor undone.
  onSteps?: () => void
}

const worst = (notices: QueueNotice[]): QueueNotice | undefined =>
  notices.findLast((n) => n.tone === 'bad') ?? notices.at(-1)

// What waits for the DJ programs to close and what they did not take, all of them in one pill.
// It shows how many wait and nothing else: a sentence there took the room of the last thing done
// (ActionLine). Which program and what for is in its tooltip and its menu.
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
  const waiting = queues.flatMap((queue) => {
    const text = pillText(tr, queue.state, queue.words)
    const notice = worst(queue.notices)
    if (!text && !notice) return []
    return [{ queue, text, said: [text, notice && (notice.text || notice.rows[0]?.title)] }]
  })
  const hidden = waiting.length === 0
  const { open, setOpen, keyed, rootRef, faceRef, focus } = usePillMenu(hidden, home)
  useLayoutEffect(() => {
    if (!open && home && rootRef.current?.contains(document.activeElement))
      returnFocusTo(home.current)
  }, [open, home, rootRef])

  if (hidden) return null
  const said = waiting
    .flatMap(({ said }) => said)
    .filter(Boolean)
    .join(' · ')
  const count = waiting.reduce((sum, { queue }) => sum + pillCount(queue.state), 0)
  const notice = worst(waiting.flatMap(({ queue }) => queue.notices))
  const tone = waiting.some(({ queue }) => queue.state.halted) ? 'bad' : notice?.tone
  const writing = waiting.some(({ queue }) => queue.state.writing)
  return (
    <div ref={rootRef} data-pill="" {...focus} className="relative">
      <button
        ref={faceRef}
        type="button"
        data-testid="queue-pill"
        aria-expanded={open}
        aria-label={said}
        data-tone={tone}
        onClick={() => setOpen((v) => !v)}
        className={`press flex items-center justify-center gap-1.5 rounded-full border px-2.5 py-1 text-xs @max-[90rem]:px-2 ${
          tone
            ? 'line-surface border-transparent text-fg'
            : 'border-[var(--color-line-strong)] text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg'
        }`}
      >
        <span className="flex h-3 w-3 items-center justify-center" aria-hidden="true">
          {tone ? (
            <Mark tone={tone} />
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
        {waiting.some(({ text }) => text) && (
          <span className="min-w-[2ch] text-center tabular-nums">{count > 0 && count}</span>
        )}
        <Tooltip label={open ? '' : said} />
      </button>
      {open && (
        <div
          data-testid="queue-menu"
          data-bare={keyed}
          className={`${FLOAT_SURFACE} animate-pop-flat absolute ${up ? 'bottom-full left-0 mb-1.5 max-h-[calc(100vh-6rem)] origin-bottom-left' : 'top-full right-0 mt-1.5 max-h-[calc(100vh-4rem)] origin-top-right'} z-30 flex w-80 flex-col overflow-auto p-2`}
        >
          {waiting.map(({ queue, text }, i) => (
            <Fragment key={queue.testid}>
              {i > 0 && <div className="my-2 h-px shrink-0 bg-[var(--color-line)]" />}
              <QueuePart
                queue={queue}
                // With it closed, a title that asks to close it would be false.
                title={text === null || queue.stillWaits ? queue.words.program : text}
                waits={text !== null}
                onDone={() => setOpen(false)}
              />
            </Fragment>
          ))}
        </div>
      )}
    </div>
  )
}

// Its pieces are laid out by the menu itself, so what is short of height is taken from the rows of
// every program, then from a long run of notices, and never from the titles and the buttons. In a
// menu that scrolled whole, the buttons of the second program were out of sight.
function QueuePart({
  queue: {
    testid,
    words,
    state,
    notices,
    onCloseNotice,
    onGoToCue,
    busy,
    stillOpen,
    stillWaits,
    isOpen,
    onApplyNow,
    onCloseProgram,
    onDiscard,
    onSteps,
  },
  title,
  waits,
  onDone,
}: {
  queue: ProgramQueue
  title: string
  waits: boolean
  onDone: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [confirming, setConfirming] = useState(false)
  const titleId = useId()
  // What waits for an open program goes in by closing it. Closed, as after a write that failed
  // or on hold, it is written from here. Open is what it almost always is, so until the answer
  // comes that is the button shown.
  const [closed, setClosed] = useState(false)
  const closable = onCloseProgram !== undefined
  // Asked again with every change of what waits or was refused: the DJ may have closed it by hand.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above.
  useEffect(() => {
    if (!closable) return
    let live = true
    void isOpen().then(
      (isIt) => {
        if (live) setClosed(!isIt)
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [closable, isOpen, state, notices])
  const closes =
    closable && !state.halted && !state.unplugged && (stillOpen || !closed) ? onCloseProgram : null
  const go = closes ?? onApplyNow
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
  const tall = notices.length > 1 || notices.some(({ rows }) => rows.length > 1)
  return (
    <section data-testid={`${testid}-part`} aria-labelledby={titleId} className="contents">
      <h2 id={titleId} className="mb-1 shrink-0 px-1.5 text-xs font-semibold text-fg">
        <Cut>{title}</Cut>
      </h2>
      {notices.length > 0 && (
        <div className={tall ? 'min-h-[4.5rem] overflow-auto' : 'shrink-0'}>
          {notices.map((notice) => (
            <Notice
              key={notice.key}
              notice={notice}
              testid={`${testid}-notice`}
              onClose={() => onCloseNotice(notice.key)}
              onGoToCue={(spot) => {
                onGoToCue(spot)
                onDone()
              }}
            />
          ))}
        </div>
      )}
      {state.halted && (
        <div className="shrink-0">
          <Notice
            notice={{ key: 'halted', tone: 'bad', text: tr('recovery.mayHaveChanged'), rows: [] }}
            testid={`${testid}-halted`}
            onSteps={() => {
              onSteps?.()
              onDone()
            }}
          />
        </div>
      )}
      {state.elsewhere !== undefined && (
        <p
          data-testid={`${testid}-elsewhere`}
          className="mb-2 shrink-0 px-1.5 text-xs text-fg-muted"
        >
          {tr(words.elsewhere, { count: state.elsewhere })}
        </p>
      )}
      <ul
        className={`max-h-64 space-y-1 overflow-auto ${state.items.length > 1 ? 'min-h-16 shrink-[99999]' : 'shrink-0'}`}
      >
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
      {waits && stillOpen && (
        <p
          data-testid={`${testid}-still-open`}
          className="mt-2 shrink-0 truncate px-1.5 text-xs text-fg"
        >
          {tr('queuePill.stillOpen', { program: words.program })}
        </p>
      )}
      {waits && stillWaits && (
        <p
          data-testid={`${testid}-still-waits`}
          className="mt-2 shrink-0 truncate px-1.5 text-xs text-fg"
        >
          {tr('queuePill.stillWaits')}
        </p>
      )}
      {!waits ? null : confirming ? (
        <div className="mt-2 shrink-0 text-xs">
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
        <div className="mt-2 flex shrink-0 justify-end gap-2 text-xs">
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
              data-testid={`${testid}-${closes ? 'close-program' : 'apply'}`}
              aria-disabled={busy}
              onClick={() => {
                if (busy) return
                void go().then((over) => {
                  if (over) onDone()
                })
              }}
              className="press rounded bg-[var(--color-accent-soft)] px-2 py-1 text-fg hover:bg-[var(--color-hover)] aria-disabled:opacity-40 aria-disabled:hover:bg-[var(--color-accent-soft)]"
            >
              <span className="grid justify-items-center">
                {/* Which of the two it is comes once it is drawn, and must not move Discard. */}
                {closable &&
                  (['notices.closeNow', 'rekordboxQueue.applyNow'] as const).map((key) => (
                    <span
                      key={key}
                      data-testid={`${testid}-go-sizer`}
                      aria-hidden="true"
                      className="invisible [grid-area:1/1]"
                    >
                      {tr(key)}
                    </span>
                  ))}
                <span className="[grid-area:1/1]">
                  {tr(closes ? 'notices.closeNow' : 'rekordboxQueue.applyNow')}
                </span>
              </span>
            </button>
          )}
        </div>
      )}
    </section>
  )
}

// What the program did not take, with its reasons. Each text is one line, whole in its tooltip.
function Notice({
  notice: { tone, text, why, rows },
  testid,
  onClose,
  onGoToCue,
  onSteps,
}: {
  notice: QueueNotice
  testid: string
  // Absent for one that is there as long as it is true.
  onClose?: () => void
  onGoToCue?: (spot: CueSpot) => void
  onSteps?: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <div
      data-testid={testid}
      data-tone={tone}
      className="line-surface mb-2 flex items-start gap-1.5 rounded-lg pl-2 text-xs text-fg"
    >
      <span className="flex h-7 items-center">
        <Mark tone={tone} />
      </span>
      <div className="min-w-0 flex-1 space-y-1 py-1.5">
        {text && <Cut className="font-medium">{text}</Cut>}
        {why && <Cut className="text-fg-muted">{why}</Cut>}
        {rows.map(({ title, sub, goTo }) => (
          <div key={`${title} ${sub}`} data-testid={`${testid}-row`}>
            <Cut>{title}</Cut>
            <Cut className="text-fg-muted">{sub}</Cut>
            {goTo && (
              <button
                type="button"
                data-testid={`${testid}-go`}
                onClick={() => onGoToCue?.(goTo)}
                className={`${SECONDARY_BUTTON_SMALL} line-action -ml-3`}
              >
                {tr('queueNotice.goToCue')}
              </button>
            )}
          </div>
        ))}
        {onSteps && (
          <button
            type="button"
            data-testid={`${testid}-steps`}
            onClick={onSteps}
            className={`${SECONDARY_BUTTON_SMALL} line-action -ml-3`}
          >
            {tr('recovery.see')}
          </button>
        )}
      </div>
      {onClose && <CloseButton onClose={onClose} testid={`${testid}-close`} />}
    </div>
  )
}
