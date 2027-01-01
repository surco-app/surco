import { ChevronRight, Info, Maximize2, Minimize2 } from 'lucide-react'
import type React from 'react'
import { useContext, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { CueProgram } from '../../../shared/djProgram'
import { type EditorSection, useMaximizedSection } from '../hooks/useEditorSections'
import { useKeyedChange } from '../hooks/useKeyedChange'
import { holdStripOnFold } from '../lib/sectionStrip'
import { MaximizedBarSlot, MaximizedTopContext } from './MaximizedBarSlot'
import { SectionStrip, SectionStripContext } from './SectionStrip'
import { Tooltip } from './Tooltip'

interface SectionHeaderProps {
  title: string
  open: boolean
  onToggle: () => void
  // One-line digest of the section's state, shown only while folded — open, the
  // controls below say the same thing. Stating even the idle state ("Off") keeps a
  // folded header unambiguous between "off" and "never looked".
  summary?: string
  // The digest's testid, named per section so tests never fish among siblings.
  summaryTestId?: string
  // 'muted' is an off/none state: it steps back a shade so a column of folded headers reads
  // the sections that carry real numbers first. 'change' is what converting will do to the
  // track, in the accent, to be told from what was only found.
  summaryTone?: 'muted' | 'change'
  right?: React.ReactNode
  // What the section is for, in a sentence. It rides an ⓘ right after the title, never at the
  // end of the row, where the verdicts of the sections line up. It is there rather
  // than a paragraph under it: the explanation is read once and the two lines it
  // cost were charged on every visit, pushing the actual work down the panel.
  help?: string
  // What the fold button is described with when `help` is too long to hear on every focus. The
  // whole help is then a stop of its own, or only a pointer would reach it.
  helpDescription?: string
  // Which section this header belongs to. Always set: the ⌘[ / ⌘] jumps find headers by
  // it. Whether the section earns a maximize toggle is a separate question — see
  // `maximizable`, which used to be conflated with this and started offering the button
  // on every section the moment the jumps needed the id everywhere.
  sectionId?: EditorSection
  // Present on the sections that earn a maximize toggle (the wave-work ones): the header
  // wires itself to the shared maximized-section store, so the Editor's overlay and every
  // header stay one state.
  maximizable?: boolean
  // The DJ program the section works on, whose queue is shown beside the line at full window.
  barProgram?: CueProgram
  // The id of the SectionBody this header folds, so aria-controls can say which region
  // the expanded state belongs to.
  bodyId?: string
  // A short state that belongs to the whole section (the library section's membership),
  // set right after the title on the same line, open or folded. When it is wider than the
  // room left beside the title it drops onto its own line under it, the header's full width:
  // kept on the title's line it ran under the toolbar icons. It is described to a screen
  // reader rather than folded into the button's name, which stays the title alone.
  status?: React.ReactNode
  // A control that belongs to the section's state (the library section's verdict, which opens
  // its numbers). It follows the status it qualifies, outside the fold button: nested there,
  // a click on it folded the section and the keyboard could not reach it.
  statusAction?: React.ReactNode
  // A state that comes and goes with a press next to the header (the cue editor's Saved and
  // Unsaved), drawn as a dot over the title's corner: in the row it pushed the section's own
  // controls along under the pointer. Its words ride the title's tooltip.
  titleMark?: React.ReactNode
  titleMarkLabel?: string
  // A pill that comes and goes beside the title (the folded cue editor's notice). Its place is
  // kept on every track, the width of the pill's mark, so neither its coming nor its going moves
  // the section's controls or what is under them. It takes the rest of the title's line where
  // the state control went under the title, and none of it where they share the line.
  titleAside?: React.ReactNode
  // What the section found (a quality verdict, a count of clicks), as SectionPills. It gives way
  // to the title, so its words are wanted apart too, for when they are cut. Null while there is
  // none yet: the header is then laid out as one that waits for it.
  state?: React.ReactNode
  stateLabel?: string
}

// Only one section is maximized at a time, so its title can carry a fixed id that the
// overlay dialog takes its name from.
export const MAXIMIZED_TITLE_ID = 'maximized-section-title'

// The button's gap-1.5 plus the status's pl-2, in px: what sits between the title and the
// status when they share a line. If those classes change, this changes with them.
const STATUS_OFFSET_PX = 14

// The ⓘ's w-5, and the gap that sets it off the title (gap-x-1, or gap-x-2 to clear the dot over
// the title's corner), in px. If those classes change, these change with them.
const HELP_PX = 20
const HELP_GAP_PX = 4
const HELP_GAP_MARKED_PX = 8

const cutShort = (el: HTMLElement): boolean => {
  const line = el.parentElement ?? el
  return (
    el.scrollWidth > el.clientWidth ||
    el.getBoundingClientRect().top > line.getBoundingClientRect().top + 1
  )
}

const cutIn = (el: HTMLElement | null | undefined): boolean =>
  [...(el?.querySelectorAll<HTMLElement>('[data-state-text]') ?? [])].some(cutShort)

// Four letters of a digest say nothing, so with less room than this it is left out.
const SUMMARY_TEXT = 'min-w-0 max-w-max grow basis-24 truncate'

const SUMMARY_TONE = {
  plain: 'text-fg-dim',
  muted: 'text-fg-faint',
  change: 'text-[var(--color-accent)]',
} as const

const NARROW_HIDDEN = '@max-[230px]:hidden'

const STATUS_LINE = 'flex w-max items-center gap-x-4'
// The fold button's type, which the status inherits beside the title. If the button's text
// classes change, this changes with them.
const BUTTON_TYPE = 'text-section font-semibold'

// What the section is for, on an ⓘ.
export function SectionHelp({
  help,
  textId,
  focusable = true,
  className = '',
}: {
  help: string
  // For whoever is described by the sentence.
  textId?: string
  // A stop of its own, for when no other control is described by it.
  focusable?: boolean
  className?: string
}): React.JSX.Element {
  return (
    <span
      data-testid="section-help"
      role="note"
      tabIndex={focusable ? 0 : undefined}
      className={`relative flex h-5 w-5 shrink-0 items-center justify-center text-fg-dim after:absolute after:-inset-0.5 after:content-[''] hover:text-fg-muted ${className}`}
    >
      <Info className="h-3 w-3" aria-hidden="true" />
      {/* The sentence is the note's content for a screen reader, and the
      tooltip's label for a pointer — one source, both audiences. */}
      <span id={textId} className="sr-only">
        {help}
      </span>
      <Tooltip label={help} />
    </span>
  )
}

export function SectionHeader({
  title,
  open,
  onToggle,
  summary,
  summaryTestId,
  summaryTone,
  right,
  help,
  helpDescription,
  sectionId,
  maximizable,
  barProgram,
  bodyId,
  status,
  statusAction,
  titleMark,
  titleMarkLabel,
  titleAside,
  state,
  stateLabel,
}: SectionHeaderProps): React.JSX.Element {
  const { t: tr } = useTranslation()
  const statusId = useId()
  const helpId = useId()
  const stateId = useId()
  const summaryId = useId()
  const { maximized, setMaximized } = useMaximizedSection()
  const topBar = useContext(MaximizedTopContext)
  const keyed = useKeyedChange(open)
  const isMaximized = sectionId !== undefined && maximized === sectionId
  const leadRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLSpanElement>(null)
  // A title wider than the room the header's actions leave gives way with an ellipsis
  // instead of running under them; only then does the tooltip carry the words it cut. It is
  // measured as the pointer or focus reaches the header, the only moments a tooltip shows.
  const [titleCut, setTitleCut] = useState(false)
  const stateRef = useRef<HTMLDivElement>(null)
  const summaryRef = useRef<HTMLSpanElement>(null)
  const [stateCut, setStateCut] = useState(false)
  const [summaryCut, setSummaryCut] = useState(false)
  const measureTitle = (): void => {
    const titleEl = titleRef.current
    if (titleEl) setTitleCut(titleEl.scrollWidth > titleEl.clientWidth)
    setStateCut(cutIn(stateRef.current))
    setSummaryCut(cutIn(summaryRef.current))
  }
  const waitsForState = state !== undefined
  const helpRoom = help ? HELP_PX + (titleMark ? HELP_GAP_MARKED_PX : HELP_GAP_PX) : 0
  const [statusEl, setStatusEl] = useState<HTMLSpanElement | null>(null)
  const [statusBelow, setStatusBelow] = useState(false)
  useLayoutEffect(() => {
    if (!statusEl) return
    const statusContent = statusEl
    function measure(): void {
      const lead = leadRef.current
      const titleEl = titleRef.current
      if (!lead || !titleEl) return
      const leadBox = lead.getBoundingClientRect()
      const room = leadBox.width
      // The title's whole width, not its box: a title already cut by the ellipsis would
      // make the status seem to fit beside it, so the status moves down before the title
      // gives way.
      const titleBox = titleEl.getBoundingClientRect()
      // Taken in the type it has beside the title wherever it sits: under the title it takes
      // the plain weight, a few px narrower, so at a width between the two it measured too
      // wide beside and fitting under, and each place sent it to the other until React gave
      // up. Set and put back before the frame is drawn, so nothing of it shows.
      const shown = statusContent.className
      statusContent.className = `${STATUS_LINE} ${BUTTON_TYPE}`
      const statusWidth = statusContent.getBoundingClientRect().width
      statusContent.className = shown
      const needed =
        titleBox.left +
        Math.max(titleBox.width, titleEl.scrollWidth) -
        leadBox.left +
        STATUS_OFFSET_PX +
        statusWidth +
        helpRoom
      setStatusBelow(room > 0 && needed > room)
    }
    measure()
    if (typeof ResizeObserver === 'undefined' || !leadRef.current) return
    const ro = new ResizeObserver(measure)
    ro.observe(leadRef.current)
    ro.observe(statusEl)
    return () => ro.disconnect()
  }, [statusEl, helpRoom])
  const describedBy =
    [status && statusId, state && stateId, !open && summary && summaryId, help && helpId]
      .filter(Boolean)
      .join(' ') || undefined
  const inStrip = useContext(SectionStripContext) !== 'off'
  // Folded, the sections read as a column of verdicts, so one with no maximize button leaves
  // its place empty and they all end on the same line.
  const keepsMaximizePlace = inStrip && !maximizable && !right && ((!open && !!summary) || !!state)
  // In the narrowest editor a folded strip has room for its title and its verdict only. What
  // explains or enlarges the section comes back when it is opened. Nothing passes `right`
  // folded, so its whole group goes.
  const narrow = inStrip && !isMaximized
  const openOnly = narrow && !open ? NARROW_HIDDEN : ''
  // Open with tools of its own, they and the ⓘ together would cut the title.
  const helpRoomOnly = narrow && (!open || right) ? NARROW_HIDDEN : ''
  const toggle = (): void => {
    if (open && leadRef.current) holdStripOnFold(leadRef.current)
    onToggle()
  }
  const statusNode = status && (
    <span
      id={statusId}
      data-testid="section-status"
      data-under={statusBelow ? (statusAction ? 'controls' : 'title') : undefined}
      className={
        statusBelow ? (statusAction ? 'mt-1 flex' : 'mt-1 flex pl-4.5') : 'flex shrink-0 pl-2'
      }
    >
      {/* Under the title the line is held to the header's width and its marks wrap one
      under the other: two marks side by side (an amber pill and "Nicht gespeichert") ran
      past the panel's edge at the window's minimum width. It only drops there when it
      cannot fit beside the title anyway, so the measure above still decides alone. */}
      <span
        ref={setStatusEl}
        data-wrap={statusBelow || undefined}
        className={`${STATUS_LINE} ${statusBelow ? 'max-w-full flex-wrap gap-y-1' : ''}`}
      >
        {status}
      </span>
    </span>
  )
  const summaryNode = !open && summary && (
    // The space before it is a gap after an empty first item, so it goes with the words when
    // they do not fit instead of taking it from the title.
    <span
      ref={summaryRef}
      id={summaryId}
      data-testid={summaryTestId}
      data-tone={summaryTone}
      className={`flex h-[1lh] w-0 min-w-0 flex-1 flex-wrap content-start justify-end gap-x-1.5 overflow-hidden text-xs tabular-nums ${SUMMARY_TONE[summaryTone ?? 'plain']}`}
    >
      <span aria-hidden="true" className="h-[1lh]" />
      <span data-state-text className={SUMMARY_TEXT}>
        {summary}
      </span>
    </span>
  )
  // The rest of the row still folds the section for a pointer; the keyboard has the title's
  // button. Apart from it, so the help can stand between the two.
  const fold = (
    <button
      type="button"
      data-testid="section-header-fold"
      tabIndex={-1}
      aria-hidden="true"
      onClick={toggle}
      className="relative -my-1.5 flex min-w-0 flex-1 items-center self-stretch py-1.5 compact:-my-0.5 compact:py-0.5"
    >
      {summaryNode}
      {summaryNode && <Tooltip label={summary ?? ''} showIf={() => cutIn(summaryRef.current)} />}
    </button>
  )
  return (
    <SectionStrip>
      {isMaximized && topBar && createPortal(<MaximizedBarSlot program={barProgram} />, topBar)}
      <div className={statusAction && open ? undefined : '@container'}>
        {/* With a state, everything is on one row for the state to shrink against. It stands
        before the actions, so its coming moves none of them. The narrowest editor closes the
        gaps, or the longest titles were cut beside a lone mark. */}
        <div
          className={
            waitsForState
              ? 'flex h-6 items-center gap-x-1.5 @[230px]:gap-x-3'
              : `flex items-start justify-between ${statusAction && !summaryNode ? 'gap-x-3' : 'gap-x-1.5 @[230px]:gap-x-3'}`
          }
        >
          <div
            ref={leadRef}
            data-testid="section-header-lead"
            data-wrap="true"
            className={`flex min-w-0 items-center gap-y-2 ${statusAction ? 'flex-wrap' : ''} ${waitsForState ? 'flex-auto' : 'flex-1 gap-x-3'}`}
          >
            {/* The button pads a few px vertically and the fold area takes the free width, so
            the whole header row folds the section, not just the title's letters;
            the right-slot actions stay outside it. aria-label pins the accessible
            name to the title alone — the summary is state, not name. The h3 puts each
            section in a screen reader's heading list; it takes the button's flex slot.
            The heading never narrows below its chevron and title. When the state control (the
            cue flow and Auto marcar) does not fit beside it, only that control wraps onto a
            second line: the help stays by the title, and pills and maximize sit in their own group
            on its line, where the whole row's wrap used to drop the maximize alone onto a line of its own.
            Both groups are a line of 24px so the title and the icons share a centre. The folded
            summary is zero-width at rest and only grows into free space, so a long digest
            truncates rather than forcing a wrap. */}
            <div
              data-testid="section-title-group"
              className={`flex items-center ${titleMark ? 'gap-x-2' : 'gap-x-1'} ${statusAction ? 'min-w-min shrink-0' : 'min-w-0'}`}
            >
              <h3 className={`flex min-h-6 ${statusAction ? 'min-w-min shrink-0' : 'min-w-0'}`}>
                <button
                  type="button"
                  // The section jumps (⌘[ / ⌘]) move focus header to header, so each one has to be
                  // findable from outside React without a ref registry to keep in sync.
                  data-section-header={sectionId}
                  onClick={toggle}
                  aria-label={title}
                  aria-expanded={open}
                  aria-controls={bodyId}
                  aria-describedby={describedBy}
                  onPointerMove={measureTitle}
                  onFocus={measureTitle}
                  className={`flex min-w-0 flex-1 items-center gap-1.5 text-left text-section font-semibold ${
                    inStrip
                      ? '-my-1.5 py-1.5 text-fg compact:-my-0.5 compact:py-0.5'
                      : '-my-1.5 py-1.5 text-fg-muted transition-colors hover:text-fg'
                  }`}
                >
                  <ChevronRight
                    aria-hidden="true"
                    className={`h-3 w-3 shrink-0 ${keyed ? '' : 'transition-transform'} ${open ? 'rotate-90' : ''}`}
                  />
                  <span className="relative flex min-w-0">
                    <span
                      ref={titleRef}
                      id={isMaximized ? MAXIMIZED_TITLE_ID : undefined}
                      data-testid="section-title"
                      data-truncate="true"
                      className="min-w-0 truncate"
                    >
                      {title}
                    </span>
                    {titleMark && (
                      <span
                        data-testid="section-title-mark"
                        className="absolute top-0.5 left-full ml-[3px] flex"
                      >
                        {titleMark}
                      </span>
                    )}
                  </span>
                  <Tooltip
                    label={[
                      titleCut && title,
                      titleMarkLabel,
                      stateCut && stateLabel,
                      summaryCut && summary,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                  {!statusBelow && statusNode}
                </button>
              </h3>
              {help && (
                <SectionHelp
                  help={help}
                  textId={helpDescription ? undefined : helpId}
                  focusable={helpDescription !== undefined}
                  className={helpRoomOnly}
                />
              )}
            </div>
            {!statusAction && fold}
            {titleAside !== undefined && (
              <div
                data-testid="section-title-aside"
                // Folded with something to say it is empty, and its room is for those words.
                className={`min-h-6 min-w-7 shrink-0 grow basis-7 items-center ${summaryNode ? 'hidden' : 'flex'}`}
              >
                {titleAside}
              </div>
            )}
            {statusAction && (
              <div
                data-testid="section-header-status"
                className={`flex min-w-0 flex-nowrap items-center ${titleAside === undefined ? 'grow' : 'grow-[999]'}`}
              >
                {statusAction}
                {/* The fold area shares the state's line, which never wraps: in the title's wrapping
                row a button with no width of its own still dropped to a row of its own, 12 px high,
                whenever the state filled the header, and pushed the cue section's wave down. The
                line grows from the state's own width, not from nothing, so it still goes under the
                title when it does not fit beside it. */}
                {fold}
              </div>
            )}
          </div>
          {state && (
            <div
              ref={stateRef}
              id={stateId}
              data-testid="section-state"
              className="relative -ml-1.5 flex h-6 min-w-0 shrink-[99999] items-center has-[[data-tone]:not([data-tone=neutral],[data-tone=accent])]:min-w-3.5"
            >
              {state}
              <Tooltip label={stateLabel ?? ''} showIf={() => cutIn(stateRef.current)} />
            </div>
          )}
          {/* In the strip the actions keep to the title's 24 px line, a taller one centred over it, so
          the title shares their centre and the strip is as tall open as folded. */}
          <div
            className={
              waitsForState
                ? `contents ${openOnly}`
                : `flex shrink-0 items-center ${statusAction && !summaryNode ? 'gap-x-3' : 'gap-x-1.5 @[230px]:gap-x-3'} ${inStrip ? 'h-6' : 'min-h-6'} ${openOnly}`
            }
          >
            {helpDescription && (
              <span id={helpId} hidden>
                {helpDescription}
              </span>
            )}
            {right}
            {keepsMaximizePlace && (
              <span
                data-testid="section-maximize-place"
                aria-hidden="true"
                className="h-5 w-5 shrink-0"
              />
            )}
            {maximizable === true && sectionId !== undefined && (
              <button
                type="button"
                data-testid="section-maximize"
                data-maximize-for={sectionId}
                aria-label={
                  isMaximized ? tr('editor.sectionRestore') : tr('editor.sectionMaximize')
                }
                onClick={() => setMaximized(isMaximized ? null : sectionId)}
                className="press relative flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-dim after:absolute after:-inset-0.5 after:content-[''] hover:text-fg"
              >
                {isMaximized ? (
                  <Minimize2 className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-3 w-3" aria-hidden="true" />
                )}
              </button>
            )}
          </div>
        </div>
        {statusBelow && statusNode}
      </div>
    </SectionStrip>
  )
}
