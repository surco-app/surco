import { Check, CircleAlert, Copy, type LucideIcon, TriangleAlert, Undo2, X } from 'lucide-react'
import type React from 'react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useKeyedChange } from '../hooks/useKeyedChange'
import { useMenuEscape } from '../hooks/useMenuEscape'
import {
  type ActionLineStore,
  type LineAction,
  type LineCount,
  type LineFailure,
  type LineMessage,
  type LineText,
  lineDuration,
  wholeText,
} from '../lib/actionLine'
import { SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { MENU_SURFACE } from '../lib/floatSurface'
import { LAYER } from '../lib/layers'
import { useBehindModal } from '../lib/modalPresence'
import { Tooltip } from './Tooltip'
import { returnFocusTo, useFocusHandBack } from './useFocusTrap'

export const COPIED_FEEDBACK_MS = 1500

type Tone = 'done' | 'warn' | 'bad'

const MARK: Record<Tone, { Icon: LucideIcon; shape: string; ink: string }> = {
  done: { Icon: Check, shape: 'check', ink: 'text-good' },
  warn: { Icon: TriangleAlert, shape: 'triangle', ink: 'text-warn' },
  bad: { Icon: CircleAlert, shape: 'circle', ink: 'text-danger' },
}

export function Mark({ tone }: { tone: Tone }): React.JSX.Element {
  const { Icon, shape, ink } = MARK[tone]
  return <Icon data-shape={shape} className={`h-3.5 w-3.5 shrink-0 ${ink}`} aria-hidden="true" />
}

const LINE_ACTION =
  'press line-action flex h-7 shrink-0 items-center rounded-lg px-2.5 font-semibold whitespace-nowrap @max-[18rem]/line:px-1.5 hover:bg-[var(--color-hover)]'

type State = ReturnType<ActionLineStore['getState']>

function useLineState(store: ActionLineStore): State {
  return useSyncExternalStore(store.subscribe, store.getState)
}

function useLineText(): (value: LineText) => string {
  const { t: tr } = useTranslation()
  return (value) => (typeof value === 'string' ? value : tr(value.key, value.values))
}

// Where the words of the counts do not fit only their marks and figures are drawn.
const areFolded = (el: HTMLElement | null): boolean =>
  [...(el?.querySelectorAll<HTMLElement>('[data-count-words]') ?? [])].some(
    (words) => getComputedStyle(words).display === 'none',
  )

export const isCut = (el: HTMLElement | null): boolean => !!el && el.scrollWidth > el.clientWidth

// Kept with what is said and not with the place that says it: a section at full window draws the
// line anew on every track and every save, and there it would never leave and always blink.
const timeLeft = new WeakMap<ActionLineStore, { id: number; left: number }>()
const drawn = new WeakSet<object>()

// What the line says stands on a ground of its own, which tells how much it matters (index.css).
// Mounted once for each thing said, so it arrives once and from the end that stays put.
function Surface({
  said,
  tone,
  up,
  testid,
  fixed = false,
  children,
}: {
  said: { id: number }
  tone: Tone | 'plain'
  up: boolean
  testid: string | undefined
  fixed?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const [isNew] = useState(() => !drawn.has(said))
  const ref = useRef<HTMLDivElement>(null)
  // A failure that happens again is drawn in place, so its button keeps the focus, and arrives
  // again. An animation only starts over once it has been gone for a layout.
  const arrived = useRef(said.id)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || arrived.current === said.id) return
    arrived.current = said.id
    el.removeAttribute('data-new')
    void el.offsetWidth
    el.setAttribute('data-new', 'true')
  }, [said.id])
  // A message that loses one of its counts is another object and still the same one.
  useEffect(() => {
    drawn.add(said)
  }, [said])
  return (
    <div
      ref={ref}
      data-testid={testid}
      data-tone={tone}
      data-new={isNew || undefined}
      className={`line-surface flex h-7 items-center rounded-lg text-section font-medium ${
        fixed ? 'shrink-0' : 'min-w-0'
      } ${up ? 'origin-left' : 'origin-right'}`}
    >
      {children}
    </div>
  )
}

// The last thing done, said in one line, and whatever failed until it is seen. It is as wide
// as its place lets it be: the text gives way, the actions never do.
export function ActionLine({
  store,
  up = false,
  home,
}: {
  store: ActionLineStore
  // At the foot of a window and against its left edge, the menu opens over the line.
  up?: boolean
  // Who answers the keyboard where the line stands, if anybody does: it gets the focus back once
  // a control of the line is used, closed or gone.
  home?: React.RefObject<HTMLElement | null>
}): React.JSX.Element | null {
  const state = useLineState(store)
  const markRef = useRef<HTMLButtonElement>(null)
  // Out here, so it is also there to hand the focus back when the whole line goes.
  const held = useFocusHandBack(markRef)
  const { handBack } = held
  const empty = !state.message && state.failures.length === 0
  useEffect(() => {
    if (empty) handBack(home?.current)
  }, [empty, handBack, home])
  // The pointer and the focus are watched inside, so an emptied line forgets them: a node taken
  // from under the pointer says no goodbye, and the next message would never leave.
  if (empty) return null
  return <Line store={store} state={state} up={up} home={home} markRef={markRef} held={held} />
}

function Line({
  store,
  state,
  up,
  home,
  markRef,
  held,
}: {
  store: ActionLineStore
  state: State
  up: boolean
  home: React.RefObject<HTMLElement | null> | undefined
  markRef: React.RefObject<HTMLButtonElement | null>
  held: ReturnType<typeof useFocusHandBack>
}): React.JSX.Element {
  const text = useLineText()
  const { message, waiting, failures } = state
  const newest = failures.at(-1)
  const rootRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLSpanElement>(null)
  const { onFocus, onBlur, handBack } = held
  const [hovered, setHovered] = useState(false)
  // The control a person came to with the keyboard. A press, a focus handed back and the window
  // returning bring the focus too, with nobody reading.
  const [tabbedTo, setTabbedTo] = useState<Element | null>(null)
  const readFocus = useCallback(() => {
    const active = document.activeElement
    setTabbedTo((was) => (was === active ? was : null))
  }, [])
  const pointerAt = useRef<Element | null>(null)
  // What goes away with the focus or the pointer in it says neither blur nor leave, so both are
  // read again after anything in the line may have gone.
  const readAgain = useCallback(() => {
    const root = rootRef.current
    // With the menu open its mark is the way back into it.
    const inMenu = markRef.current?.getAttribute('aria-expanded') === 'true'
    handBack(inMenu ? markRef.current : home?.current)
    readFocus()
    setHovered(!!root?.contains(pointerAt.current))
  }, [handBack, readFocus, markRef, home])
  // Used and still there, a control would keep the keyboard from its owner.
  const goHome = useCallback(() => {
    if (home && rootRef.current?.contains(document.activeElement)) returnFocusTo(home.current)
  }, [home])
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new state is what may have taken a button away.
  useEffect(readAgain, [state])
  // The Tab key is released where it took the focus, so that is what tells that a person came.
  // Only a Tab pressed in this window: the one of Alt+Tab or Cmd+Tab may be released here too,
  // with the modifier already up.
  useEffect(() => {
    let tabDown = false
    const onDown = (e: KeyboardEvent): void => {
      if (e.key === 'Tab') tabDown = !e.ctrlKey && !e.altKey && !e.metaKey
    }
    const onUp = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab') return
      if (tabDown && rootRef.current?.contains(document.activeElement)) {
        setTabbedTo(document.activeElement)
      }
      tabDown = false
    }
    const forget = (): void => {
      tabDown = false
    }
    window.addEventListener('keydown', onDown, true)
    window.addEventListener('keyup', onUp, true)
    window.addEventListener('blur', forget)
    return () => {
      window.removeEventListener('keydown', onDown, true)
      window.removeEventListener('keyup', onUp, true)
      window.removeEventListener('blur', forget)
    }
  }, [])

  const words = message ? text(message.text) : ''
  // A warning says what was left out, so it waits to be closed like a failure.
  const closable = message?.tone === 'warn' && !message.action
  // The counts lead to the rows, so they are not taken from under the pointer either.
  const lasting = !!message?.action || !!message?.counts
  // With a warning waiting it has its own time and no more, or the warning would never be seen.
  // ⌘Z still reaches what an action undoes, except the one with no other way back.
  const givesWay = waiting.length > 0 && !message?.onlyWayBack
  // By id, as a message with one count less is still the same one and keeps its time.
  const passing = message && !closable && (!lasting || givesWay) ? message.id : null
  const duration = lineDuration(words)
  // Behind an open window nobody can read it.
  const covered = useBehindModal(rootRef)
  const paused = covered || hovered || tabbedTo !== null
  useEffect(() => {
    if (passing === null || paused) return
    const started = Date.now()
    const before = timeLeft.get(store)
    const left = before?.id === passing ? before.left : duration
    const timer = setTimeout(() => store.leave(passing), left)
    return () => {
      clearTimeout(timer)
      timeLeft.set(store, { id: passing, left: left - (Date.now() - started) })
    }
  }, [passing, duration, paused, store])
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only learns that the line is being read; every control in it is a real button.
    <div
      ref={rootRef}
      data-testid="action-line"
      onPointerOver={(e) => {
        pointerAt.current = e.target as Element
        setHovered(true)
      }}
      onPointerLeave={() => {
        pointerAt.current = null
        setHovered(false)
      }}
      onFocus={onFocus}
      onBlur={(e) => {
        onBlur(e)
        readFocus()
      }}
      className="relative flex min-w-0 items-center gap-1.5 text-fg"
    >
      {newest && (
        <Failures
          store={store}
          failures={failures}
          shrunk={message !== null}
          up={up}
          markRef={markRef}
          onToggled={readAgain}
          onClosed={goHome}
        >
          {newest.action && (
            <ActionButton
              action={newest.action}
              onRun={() => {
                newest.action?.run()
                goHome()
              }}
            />
          )}
          <CloseButton onClose={() => store.close(newest.key)} />
        </Failures>
      )}
      {message && (
        <Surface
          key={message.id}
          said={message}
          tone={message.tone}
          up={up}
          testid={message.testid}
        >
          <span
            className={`flex min-w-0 items-center gap-1.5 pl-2.5 ${
              message.counts ? 'pr-1.5' : ''
            } ${dropsBelow(message, !!newest)}`}
          >
            {message.tone !== 'plain' && <Mark tone={message.tone} />}
            <span ref={textRef} className="truncate">
              {words}
            </span>
          </span>
          {!message.counts && !message.action && !closable && <span className="w-2.5 shrink-0" />}
          {message.counts?.map((count) => (
            <CountButton
              key={count.testid}
              {...count}
              beside={(message.counts?.length ?? 0) - (message.action ? 0 : 1)}
            />
          ))}
          {message.action && (
            <ActionButton
              action={message.action}
              beside={!!message.counts}
              onRun={() => {
                // First, while what the message holds for its action is still held.
                message.action?.run()
                store.leave(message.id)
              }}
            />
          )}
          {closable && <CloseButton onClose={() => store.leave(message.id)} />}
          {/* On the whole message, so the keyboard reaches a cut text through its action. */}
          <Tooltip
            label={[
              wholeText(message, text),
              // Its word may be folded into an icon, and the message has the one tooltip.
              ...(message.counts && message.action?.icon ? [text(message.action.label)] : []),
            ].join(' · ')}
            showIf={() => isCut(textRef.current) || areFolded(rootRef.current)}
          />
        </Surface>
      )}
    </div>
  )
}

function ActionButton({
  action,
  onRun,
  inMenu = false,
  beside = false,
}: {
  action: LineAction
  onRun: () => void
  inMenu?: boolean
  // With counts at its left.
  beside?: boolean
}): React.JSX.Element {
  const text = useLineText()
  const folds = beside && action.icon === 'undo'
  return (
    <button
      type="button"
      data-testid="action-line-action"
      aria-label={folds ? text(action.label) : undefined}
      onClick={onRun}
      className={inMenu ? `${SECONDARY_BUTTON_SMALL} shrink-0 whitespace-nowrap` : LINE_ACTION}
    >
      {folds && (
        <Undo2
          data-testid="action-line-undo-icon"
          className="hidden h-3.5 w-3.5 @max-[18rem]/line:block"
          aria-hidden="true"
        />
      )}
      <span className={folds ? '@max-[18rem]/line:hidden' : undefined}>{text(action.label)}</span>
    </button>
  )
}

// Where the text of a run goes whole, as what is left of its room would cut its figure: «1…» for
// 128. By what stands beside it, in the longest of the eight languages.
function dropsBelow({ counts = [], action }: LineMessage, failed: boolean): string {
  if (counts.length === 3 && action)
    return failed ? '@max-[23rem]/line:hidden' : '@max-[20.5rem]/line:hidden'
  if (counts.length === 2 && action)
    return failed ? '@max-[19.5rem]/line:hidden' : '@max-[17rem]/line:hidden'
  return counts.length === 3 && failed ? '@max-[15.5rem]/line:hidden' : ''
}

// Where the counts are left with their mark and figure: below the room the longest of the eight
// languages takes with its words, by how many controls stand beside the count.
const FOLD = [
  { words: '@max-[17.5rem]/line:hidden', figure: 'hidden @max-[17.5rem]/line:inline' },
  { words: '@max-[27rem]/line:hidden', figure: 'hidden @max-[27rem]/line:inline' },
  { words: '@max-[35.5rem]/line:hidden', figure: 'hidden @max-[35.5rem]/line:inline' },
  { words: '@max-[41rem]/line:hidden', figure: 'hidden @max-[41rem]/line:inline' },
]

function CountButton({
  count,
  text,
  grade,
  run,
  testid,
  beside,
}: LineCount & { beside: number }): React.JSX.Element {
  const read = useLineText()
  const words = read(text)
  return (
    <button
      type="button"
      data-testid={testid}
      aria-label={words}
      onClick={run}
      // Three counts, an action and a failure at the foot of a review: a chip apart is all there is.
      className={`press flex h-7 shrink-0 items-center rounded-lg px-[3px] whitespace-nowrap tabular-nums ${
        beside === 3 ? '@max-[18rem]/line:px-px' : ''
      }`}
    >
      <span
        data-testid="action-line-count"
        data-tone={grade}
        className="line-count flex h-[22px] items-center gap-1 rounded-md px-1.5 @max-[18rem]/line:gap-0.5 @max-[18rem]/line:px-1"
      >
        <Mark tone={grade} />
        <span data-count-words="" className={FOLD[beside].words}>
          {words}
        </span>
        <span aria-hidden="true" className={FOLD[beside].figure}>
          {count}
        </span>
      </span>
    </button>
  )
}

export function CloseButton({
  onClose,
  testid = 'action-line-close',
}: {
  onClose: () => void
  testid?: string
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <button
      type="button"
      data-testid={testid}
      aria-label={tr('common.close')}
      onClick={onClose}
      className="press flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
    >
      <X className="h-3 w-3" aria-hidden="true" />
    </button>
  )
}

// Every failure behind one mark. With the line to itself the last one is read beside it; with a
// message in the line only the mark is left, and the menu says them whole either way.
function Failures({
  store,
  failures,
  shrunk,
  up,
  markRef,
  onToggled,
  onClosed,
  children,
}: {
  store: ActionLineStore
  failures: State['failures']
  shrunk: boolean
  up: boolean
  markRef: React.RefObject<HTMLButtonElement | null>
  onToggled: () => void
  onClosed: () => void
  // What the last one offers while it has the line to itself.
  children: React.ReactNode
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const text = useLineText()
  const [open, setOpen] = useState(false)
  const keyed = useKeyedChange(open)
  const menuRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLSpanElement>(null)

  useMenuEscape(open, () => setOpen(false))
  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent): void => {
      const at = e.target as Node
      if (!markRef.current?.contains(at) && !menuRef.current?.contains(at)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open, markRef])

  // biome-ignore lint/correctness/useExhaustiveDependencies: the line has to know when its menu went.
  useEffect(onToggled, [open, onToggled])
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !open) onClosed()
    wasOpen.current = open
  }, [open, onClosed])

  const count = failures.length
  const newest = failures[count - 1]
  const words = text(newest.text)
  const name = shrunk && count > 1 ? tr('header.failures', { count }) : wholeText(newest, text)
  return (
    <>
      <Surface
        key={newest.key}
        said={newest}
        tone="bad"
        up={up}
        testid="action-line-failed"
        fixed={shrunk}
      >
        <button
          ref={markRef}
          type="button"
          data-testid="action-line-failure"
          aria-expanded={open}
          aria-label={shrunk ? name : undefined}
          onClick={() => setOpen((v) => !v)}
          className={`press flex h-7 min-w-0 items-center gap-1.5 rounded-lg hover:bg-[var(--color-hover)] ${
            shrunk ? 'px-[7px]' : 'pl-2.5'
          }`}
        >
          <Mark tone="bad" />
          {count > 1 && <span className="shrink-0 tabular-nums">{count}</span>}
          {!shrunk && (
            <span ref={textRef} data-testid={newest.testid} className="min-w-0 truncate">
              {words}
            </span>
          )}
          <Tooltip label={name} showIf={() => shrunk || !!newest.why || isCut(textRef.current)} />
        </button>
        {!shrunk && children}
      </Surface>
      {open && (
        <div
          ref={menuRef}
          data-testid="action-line-failures"
          data-bare={keyed}
          style={{ zIndex: LAYER.overlay }}
          // Hung from the end of the line that stays put when the mark shrinks or grows.
          className={`${MENU_SURFACE} animate-pop-flat absolute ${up ? 'bottom-full left-0 mb-1.5 origin-bottom-left' : 'top-full right-0 mt-1.5 origin-top-right'} max-h-[60vh] w-80 text-xs divide-y divide-[var(--color-line)] overflow-auto`}
        >
          {[...failures].reverse().map((failure) => (
            <FailureRow
              key={failure.key}
              failure={failure}
              onClose={() => store.close(failure.key)}
            />
          ))}
        </div>
      )}
    </>
  )
}

export function FailureRow({
  failure,
  onClose,
}: {
  failure: Omit<LineFailure, 'key'>
  onClose: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const text = useLineText()
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(copiedTimer.current), [])
  const words = text(failure.text)
  const why = failure.why && text(failure.why)
  const onCopy = (): void => {
    void window.api.copyText([words, why, failure.detail, failure.whole].filter(Boolean).join('\n'))
    setCopied(true)
    clearTimeout(copiedTimer.current)
    copiedTimer.current = setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS)
  }
  const CopyIcon = copied ? Check : Copy
  return (
    <div className="py-1.5 pl-3">
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1 space-y-1 py-1.5">
          <Cut testid="failure-what">{words}</Cut>
          {why && (
            <Cut testid="failure-why" className="text-fg-muted">
              {why}
            </Cut>
          )}
        </div>
        <CloseButton onClose={onClose} />
      </div>
      {failure.detail && (
        <p className="whitespace-pre-line break-words pr-3 pb-1 text-label text-fg-faint">
          {failure.detail}
        </p>
      )}
      {/* Pulled back by the button's own padding, so its word starts under the text. */}
      <div className="-ml-3 flex items-center">
        {failure.action && (
          <ActionButton action={failure.action} onRun={failure.action.run} inMenu />
        )}
        <button
          type="button"
          data-testid="action-line-copy"
          onClick={onCopy}
          className={`${SECONDARY_BUTTON_SMALL} shrink-0`}
        >
          <CopyIcon className={`h-3 w-3 ${copied ? 'text-good' : ''}`} aria-hidden="true" />
          {tr('common.copy')}
        </button>
      </div>
    </div>
  )
}

// One line, whole in its tooltip.
export function Cut({
  className = '',
  testid,
  children,
}: {
  className?: string
  testid?: string
  children: string
}): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  return (
    <span ref={ref} data-testid={testid} className={`block truncate ${className}`}>
      {children}
      <Tooltip label={children} showIf={() => isCut(ref.current)} />
    </span>
  )
}

// The one place a screen reader hears it from: the line, and what is said in a row, a section
// or a deck. Mounted from the start and once, since a reader only follows a region it met empty.
export function ActionLineAnnouncer({ store }: { store: ActionLineStore }): React.JSX.Element {
  const { message, failures, announcements } = useLineState(store)
  const text = useLineText()
  const heard = message && { ...message, counts: message.heard ?? message.counts }
  return (
    // data-above-modals keeps it heard while a window makes the rest of the app inert.
    <div data-testid="action-line-live" aria-live="polite" data-above-modals className="sr-only">
      {[...(heard ? [heard] : []), ...failures, ...announcements].map((said) => (
        <p key={said.id}>{wholeText(said, text)}</p>
      ))}
    </div>
  )
}
