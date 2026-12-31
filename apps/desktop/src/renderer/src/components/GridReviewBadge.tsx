import type React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useRaisedWords } from '../hooks/useRaisedWords'
import { MENU_SURFACE } from '../lib/floatSurface'
import { ignoreDisabledClick } from '../lib/menuStep'
import { type GridReviewProps, useGridReviewWords } from './GridReviewNotice'
import { GridReviewPill, pillFigure } from './GridReviewPill'
import { type MenuPlacement, placeMenu, useCloseOnMove, useKeepInWindow } from './menuPlacement'
import { SPLIT_ITEM, useSplitMenu } from './SplitButton'
import { Tooltip } from './Tooltip'

// The folded editor's notice: the pill alone, in the header beside the title, and what the
// row says and offers in a menu under it. As a row between the buttons and the wave it pushed
// the wave 36 px down on every track with something to review, and up again once reviewed.
// The pill keeps its figure where the room the header leaves beside the title holds it, and
// its mark alone where not, never cut; it is named whole either way.
export function GridReviewBadge({
  entry,
  busy,
  notBack,
  notReviewed,
  canGoBack,
  onBack,
  onDone,
  onGone,
}: GridReviewProps & {
  // The notice goes (reviewed, saved, another track) while the focus is in it.
  onGone: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { state } = entry
  const { reviewable, whole, failed, goesBack, backLabel, doneLabel } = useGridReviewWords({
    entry,
    notBack,
    notReviewed,
    canGoBack,
  })
  const { open, setOpen, ref, toggleRef, menuRef, onMenuKeyDown, keyed } = useSplitMenu()
  const [pos, setPos] = useState<MenuPlacement | null>(null)
  useCloseOnMove(open, menuRef, setOpen, () => toggleRef.current)
  useKeepInWindow(open, pos, menuRef, setPos)
  // A way back that skipped the track is no failed save, and the menu closes as Back or Reviewed is
  // pressed: the closed pill says it, or the press looked like it did nothing.
  const told = failed ? failed.line : whole
  const named = [pillFigure(state, tr), told].filter(Boolean).join(' · ')
  // Its tone alone tells nothing on a grid set aside, which was in it already.
  const raised = useRaisedWords(failed ? failed.line : null)
  const actions = goesBack || reviewable
  // With nothing to press, the menu itself takes the focus, so Escape still reaches it.
  useEffect(() => {
    if (open && !actions) menuRef.current?.focus()
  }, [open, actions, menuRef])

  const sizerRef = useRef<HTMLSpanElement>(null)
  const [bare, setBare] = useState(false)
  useLayoutEffect(() => {
    const room = ref.current?.parentElement
    const sizer = sizerRef.current
    if (!room || !sizer) return
    const measure = (): void => setBare(sizer.offsetWidth > room.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(room)
    ro.observe(sizer)
    return () => ro.disconnect()
  }, [ref])

  const held = useRef(false)
  const onGoneRef = useRef(onGone)
  onGoneRef.current = onGone
  useEffect(
    () => () => {
      const at = document.activeElement
      if (held.current && (!at || at === document.body || !at.isConnected)) onGoneRef.current()
    },
    [],
  )
  const hold = {
    onFocus: () => {
      held.current = true
    },
    onBlur: (e: React.FocusEvent) => {
      const to = e.relatedTarget as Node | null
      held.current = !!to && (!!ref.current?.contains(to) || !!menuRef.current?.contains(to))
    },
  }
  const act = (run: () => void) => () => {
    if (busy) return
    setOpen(false)
    run()
  }

  return (
    <div
      ref={ref}
      data-testid="grid-review-notice"
      data-state={state.kind}
      className="relative flex min-w-0"
      {...hold}
    >
      <span
        ref={sizerRef}
        data-testid="grid-review-sizer"
        aria-hidden="true"
        className="pointer-events-none invisible absolute top-0 left-0"
      >
        <GridReviewPill state={state} warn={failed !== null} testid="grid-review-pill-sizer" />
      </span>
      <button
        type="button"
        data-testid="grid-review-open"
        ref={toggleRef}
        aria-label={named}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          const r = toggleRef.current?.getBoundingClientRect()
          if (!open && r) setPos(placeMenu(r, 'start'))
          setOpen((v) => !v)
        }}
        className="press relative flex shrink-0 items-center rounded-full"
      >
        <GridReviewPill state={state} bare={bare} warn={failed !== null} />
        {!open && <Tooltip key={String(raised)} label={told} shown={raised} />}
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-testid="grid-review-menu"
            data-bare={keyed}
            aria-label={whole}
            tabIndex={-1}
            onKeyDown={onMenuKeyDown}
            onClickCapture={ignoreDisabledClick}
            {...hold}
            style={{ top: pos.top, bottom: pos.bottom, left: pos.left, maxHeight: pos.maxHeight }}
            className={`${MENU_SURFACE} animate-pop-flat fixed z-50 w-64 max-w-[calc(100vw-16px)] overflow-y-auto ${pos.bottom !== undefined ? 'origin-bottom-left' : 'origin-top-left'} outline-none`}
          >
            {failed && (
              <p data-testid={failed.testid} className="px-3 pt-1.5 text-xs text-warn">
                {failed.line}
              </p>
            )}
            <p data-testid="grid-review-line" className="px-3 py-1.5 text-xs text-fg">
              {whole}
            </p>
            {actions && <hr className="my-1 h-px border-0 bg-[var(--color-line)]" />}
            {goesBack && (
              <button
                type="button"
                role="menuitem"
                data-testid="grid-review-back"
                aria-disabled={busy || undefined}
                onClick={act(onBack)}
                className={`${SPLIT_ITEM} aria-disabled:cursor-not-allowed aria-disabled:opacity-40`}
              >
                {backLabel}
              </button>
            )}
            {reviewable && (
              <button
                type="button"
                role="menuitem"
                data-testid="grid-review-done"
                aria-disabled={busy || undefined}
                onClick={act(onDone)}
                className={`${SPLIT_ITEM} aria-disabled:cursor-not-allowed aria-disabled:opacity-40`}
              >
                {doneLabel}
              </button>
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}
