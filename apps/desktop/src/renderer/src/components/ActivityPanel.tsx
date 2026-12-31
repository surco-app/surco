import {
  Activity as ActivityIcon,
  AlertCircle,
  AlertTriangle,
  AudioLines,
  Check,
  ChevronRight,
  Copy,
  Database,
  Disc3,
  ExternalLink,
  FileOutput,
  FolderDown,
  Gauge,
  Image as ImageIcon,
  Layers,
  Library,
  ListChecks,
  Loader2,
  Music,
  Radio,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import type React from 'react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ActivityKind } from '../../../shared/types'
import { type ActivityStore, useActivityRows } from '../hooks/useActivityLog'
import { type ActivityRow, activityFeedText, rowDetailText, rowLabel } from '../lib/activityLog'
import { lastInputWasKeyboard } from '../lib/inputModality'
import { LAYER } from '../lib/layers'
import { prefersReducedMotion } from '../lib/motion'
import { formatFixed } from '../lib/numberFormat'
import { MIN_HEIGHT, MIN_WIDTH, PANEL_MARGIN, type PanelGeometry } from '../lib/panelGeometry'
import { SectionBody } from './SectionBody'

const COPIED_FEEDBACK_MS = 1500

interface Props {
  rows: ActivityRow[]
  onClear: () => void
  onClose: () => void
  // Receives the whole feed serialized as plain text (activityFeedText) when the header's
  // copy button is pressed; App writes it to the clipboard.
  onCopy: (text: string) => void
  // The parked position/size restored from settings (already clamped by App) and the
  // callback that persists it — fired when a drag or resize ends, never per move tick.
  // The row somebody was sent to, which opens unfolded and in view. The count is a new visit,
  // as the DJ may have folded it or scrolled away since the last one.
  visited?: { id: string; count: number } | null
  geometry: PanelGeometry
  onGeometryChange: (g: PanelGeometry) => void
}

// A per-kind glyph so the feed reads at a glance which subsystem is working —
// a turntable for Discogs, a Bandcamp note, an image for cover downloads, a disc
// for conversions. Defensive default keeps a future kind from rendering blank.
const KIND_ICON: Record<ActivityKind, typeof Disc3> = {
  discogs: Disc3,
  bandcamp: Music,
  deezer: Radio,
  beatport: AudioLines,
  musicbrainz: Database,
  itunes: Music,
  cover: ImageIcon,
  convert: Disc3,
  analyze: Gauge,
  applemusic: Library,
  // The icon the review's own Apply button wears.
  review: ListChecks,
  import: FolderDown,
  export: FileOutput,
  // The same sparkle the track list stamps on auto-matched rows, so the verdict entry
  // and the row it explains read as one feature.
  match: Sparkles,
  batch: Layers,
}

const STATUS_LABEL: Record<ActivityRow['status'], string> = {
  running: 'activity.statusRunning',
  done: 'activity.statusDone',
  warn: 'activity.statusWarn',
  error: 'activity.statusError',
}

// The glyph is decorative, so the state is also spoken: without the sr-only word a row's
// name said what the step was but never whether it was running, done or had failed.
function StatusIcon({ status }: { status: ActivityRow['status'] }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const word = <span className="sr-only">{tr(STATUS_LABEL[status])}</span>
  if (status === 'running')
    return (
      <>
        <Loader2
          data-testid="activity-status-icon"
          data-tone="muted"
          className="h-3.5 w-3.5 shrink-0 animate-spin text-fg-muted"
          aria-hidden="true"
        />
        {word}
      </>
    )
  if (status === 'warn')
    return (
      <>
        <AlertTriangle
          data-testid="activity-status-icon"
          data-tone="warn"
          className="h-3.5 w-3.5 shrink-0 text-warn"
          aria-hidden="true"
        />
        {word}
      </>
    )
  if (status === 'error')
    return (
      <>
        <AlertCircle
          data-testid="activity-status-icon"
          data-tone="danger"
          className="h-3.5 w-3.5 shrink-0 text-danger"
          aria-hidden="true"
        />
        {word}
      </>
    )
  // Most steps finish fine, so a tick on each was noise around the few that need a look: a
  // finished step keeps only the empty slot, so its label still lines up with the others.
  return (
    <>
      <span
        data-testid="activity-status-slot"
        className="h-3.5 w-3.5 shrink-0"
        aria-hidden="true"
      />
      {word}
    </>
  )
}

// Opens a release/cover URL in the user's browser. window.open is routed to the OS
// browser by the main process's window-open handler (web links only), so the page
// never loads inside the app.
function openUrl(url: string): void {
  window.open(url)
}

const URL_SPLIT = /(https?:\/\/[^\s]+)/g
const IS_URL = /^https?:\/\//

// Renders a technical-detail line with any http(s) URL turned into a clickable link
// (the cover URL, the API endpoint), so the user can jump straight to the page. Plain
// text between URLs is preserved, including the raw error a failed step appended.
function DetailText({ text }: { text: string }): React.JSX.Element {
  const parts = text.split(URL_SPLIT)
  return (
    <>
      {parts.map((part, i) =>
        IS_URL.test(part) ? (
          <button
            // biome-ignore lint/suspicious/noArrayIndexKey: split output is positional and stable for one render
            key={i}
            type="button"
            onClick={() => openUrl(part)}
            className="cursor-pointer break-all text-left text-[var(--color-accent)] underline hover:opacity-80"
          >
            {part}
          </button>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional, stable
          <span key={i}>{part}</span>
        ),
      )}
    </>
  )
}

// How long a step took, in seconds: the copied feed keeps the ms for a bug report, but on the
// card a DJ reads «2,1 s», and the fixed decimal keeps the column of times one width. A step
// that rounds to «0,0 s» says nothing, so it shows no time.
function Elapsed({ ms }: { ms: number }): React.JSX.Element | null {
  const { t: tr, i18n } = useTranslation()
  if (ms < 50) return null
  return (
    <span className="shrink-0 text-right font-mono text-label text-fg-muted tabular-nums">
      {tr('activity.elapsedSeconds', { seconds: formatFixed(ms / 1000, 1, i18n.language) })}
    </span>
  )
}

// A leaf step inside an expanded group: its own status, label, timing and (when it
// failed or carries one) its technical detail line.
function ChildRow({ row }: { row: ActivityRow }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [open, setOpen] = useState(false)
  const detail = rowDetailText(row, tr)
  const expandable = Boolean(detail)
  return (
    <li>
      <button
        type="button"
        data-testid="activity-child"
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 py-1 pl-9 text-left enabled:hover:bg-[var(--color-hover)] disabled:cursor-default"
      >
        <StatusIcon status={row.status} />
        <span className="min-w-0 flex-1 truncate text-label text-fg-muted">
          {rowLabel(row, tr)}
        </span>
        {row.ms !== undefined && <Elapsed ms={row.ms} />}
        {/* Mirrors the parent rows' trailing slots (chevron + open-in-browser)
            so child timers land in the same right-aligned column. */}
        <span className="h-3 w-3 shrink-0">
          {expandable && (
            <ChevronRight
              className={`h-3 w-3 text-fg-muted transition-transform ${open ? 'rotate-90' : ''}`}
              aria-hidden="true"
            />
          )}
        </span>
        {/* ml-1 tops the button's gap-2 up to the parent rows' pr-3, keeping both
            levels' timers on the exact same column. */}
        <span className="mr-2 ml-1 h-6 w-6 shrink-0" />
      </button>
      <SectionBody open={open && Boolean(detail)}>
        <pre
          data-testid="activity-child-detail"
          className="max-h-32 overflow-auto whitespace-pre-wrap break-all px-3 pb-2 pl-12 font-mono text-label text-fg-muted"
        >
          <DetailText text={detail ?? ''} />
        </pre>
      </SectionBody>
    </li>
  )
}

// A track a run left out. Its reason is what the DJ came to read, so it is not behind a press.
function LeftOutRow({ row }: { row: ActivityRow }): React.JSX.Element {
  return (
    <li data-testid="activity-left-out" className="flex gap-2 py-1 pr-3 pl-9 text-label">
      <StatusIcon status={row.status} />
      <div className="min-w-0 flex-1">
        <p className="break-words text-fg-muted">{row.label}</p>
        {row.detail && <p className="break-words text-fg-faint">{row.detail}</p>}
      </div>
    </li>
  )
}

function Row({ row, visited }: { row: ActivityRow; visited: boolean }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [open, setOpen] = useState(visited)
  const rowRef = useRef<HTMLLIElement>(null)
  useLayoutEffect(() => {
    const item = rowRef.current
    const list = item?.parentElement
    if (visited && item && list) list.scrollTop = item.offsetTop - list.offsetTop
  }, [visited])
  const Icon = KIND_ICON[row.kind] ?? Radio
  const grouped = Boolean(row.children?.length)
  // The tracks a run left out, which are no steps of it to count.
  const run = row.kind === 'batch'
  const detail = rowDetailText(row, tr)
  const expandable = grouped || Boolean(detail)
  return (
    <li ref={rowRef} className="border-b border-[var(--color-line)] last:border-0">
      <div className="group flex items-center hover:bg-[var(--color-hover)]">
        <button
          type="button"
          data-testid="activity-row"
          disabled={!expandable}
          aria-expanded={expandable ? open : undefined}
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left disabled:cursor-default"
        >
          <StatusIcon status={row.status} />
          <Icon className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-xs text-fg">{rowLabel(row, tr)}</span>
          {grouped && !run && (
            <span className="shrink-0 text-label text-fg-muted tabular-nums">
              {row.children?.filter((c) => c.status !== 'running').length}/{row.children?.length}
            </span>
          )}
          {row.ms !== undefined && <Elapsed ms={row.ms} />}
          {/* Always rendered so the timers form one right-aligned column: a row
              with nothing to expand keeps the chevron's slot instead of letting
              its timer drift into it. */}
          <span data-testid="activity-chevron-slot" className="h-3 w-3 shrink-0">
            {expandable && (
              <ChevronRight
                className={`h-3 w-3 text-fg-muted transition-transform ${open ? 'rotate-90' : ''}`}
                aria-hidden="true"
              />
            )}
          </span>
        </button>
        {/* Same slot discipline as the chevron: rows without a release link keep
            the open-in-browser button's width so every timer ends at the same x. */}
        <span data-testid="activity-url-slot" className="mr-2 h-6 w-6 shrink-0">
          {row.url && (
            <button
              type="button"
              data-testid="activity-open-url"
              aria-label={tr('activity.openInBrowser')}
              onClick={() => row.url && openUrl(row.url)}
              className="press flex h-6 w-6 items-center justify-center rounded-md text-fg-muted opacity-0 hover:bg-[var(--color-line-strong)] hover:text-fg group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </span>
      </div>
      <SectionBody open={open && grouped}>
        <ul className="border-t border-[var(--color-line)] bg-[var(--color-panel-2)]/40">
          {row.children?.map((c) =>
            run ? <LeftOutRow key={c.id} row={c} /> : <ChildRow key={c.id} row={c} />,
          )}
        </ul>
      </SectionBody>
      <SectionBody open={open && !grouped && Boolean(detail)}>
        <pre
          data-testid="activity-row-detail"
          className="max-h-32 overflow-auto whitespace-pre-wrap break-all px-3 pb-2 pl-9 font-mono text-label text-fg-muted"
        >
          <DetailText text={detail ?? ''} />
        </pre>
      </SectionBody>
    </li>
  )
}

// A floating, freely-positioned activity log: a movable card that surfaces what
// Surco is doing under the hood (each Discogs/Bandcamp search, cover download and
// conversion) as a live, human-readable feed, with the technical detail one click
// away. Dragged by its header; geometry persists in localStorage (parsed and clamped
// by panelGeometry). Rendered inside the window, not a separate OS window.

// The panel fed straight from the activity store, so the rows' updates re-render the panel
// alone, and only while it is open.
export function LiveActivityPanel({
  store,
  ...props
}: Omit<Props, 'rows'> & { store: ActivityStore }): React.JSX.Element {
  return <ActivityPanel rows={useActivityRows(store)} {...props} />
}

const EDGE_RESISTANCE = 0.2

function resisted(value: number, max: number): number {
  if (value < 0) return value * EDGE_RESISTANCE
  if (value > max) return max + (value - max) * EDGE_RESISTANCE
  return value
}

export function ActivityPanel({
  rows,
  onClear,
  onClose,
  onCopy,
  visited,
  geometry,
  onGeometryChange,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  // Seeded from the persisted geometry once per mount; local state while dragging so
  // a move never round-trips through the settings store per pointer tick.
  const [keyed] = useState(lastInputWasKeyboard)
  const [pos, setPos] = useState(geometry.pos)
  const [size, setSize] = useState(geometry.size)
  // Where the user left the card, which a narrow window may show elsewhere.
  const parkedRef = useRef(geometry.pos)
  // Mirrors the latest size because the pointer-up handlers deliberately have no state deps.
  const sizeRef = useRef(size)
  sizeRef.current = size
  const persistGeometry = useCallback(() => {
    onGeometryChange({ pos: parkedRef.current, size: sizeRef.current })
  }, [onGeometryChange])
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(copiedTimer.current), [])
  const copy = () => {
    onCopy(activityFeedText(rows, tr))
    setCopied(true)
    clearTimeout(copiedTimer.current)
    copiedTimer.current = setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS)
  }
  const panelRef = useRef<HTMLElement>(null)
  const drag = useRef<{
    dx: number
    dy: number
    start: { x: number; y: number }
    raw: { x: number; y: number }
  } | null>(null)
  const resize = useRef<{
    x: number
    y: number
    width: number
    height: number
    stored: number
  } | null>(null)
  const [resizing, setResizing] = useState(false)
  const springFrame = useRef(0)
  useEffect(() => () => cancelAnimationFrame(springFrame.current), [])
  // The geometry is only read on open, so a window narrowed under the card would leave its
  // close button past the edge. The parked spot stays the user's, to go back to when it fits.
  useEffect(() => {
    const keepInside = () => {
      const height = panelRef.current?.getBoundingClientRect().height ?? 0
      const maxX = Math.max(0, window.innerWidth - sizeRef.current.width - PANEL_MARGIN)
      const maxY = Math.max(0, window.innerHeight - height - PANEL_MARGIN)
      const { x, y } = parkedRef.current
      setPos({ x: Math.min(x, maxX), y: Math.min(y, maxY) })
    }
    window.addEventListener('resize', keepInside)
    return () => window.removeEventListener('resize', keepInside)
  }, [])

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      // Starting the drag captures the pointer for the whole header, which would
      // swallow the click on the clear/close buttons sitting inside it — so a press
      // that lands on a button is left alone and only bare-header presses drag.
      if ((e.target as HTMLElement).closest('button')) return
      drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y, start: pos, raw: pos }
      cancelAnimationFrame(springFrame.current)
      if (panelRef.current) panelRef.current.style.transition = ''
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    [pos],
  )
  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const current = drag.current
    if (!current || !panelRef.current) return
    const raw = { x: e.clientX - current.dx, y: e.clientY - current.dy }
    current.raw = raw
    const x = resisted(raw.x, window.innerWidth - 120)
    const y = resisted(raw.y, window.innerHeight - 40)
    panelRef.current.style.transform = `translate(${x - current.start.x}px, ${y - current.start.y}px)`
  }, [])
  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      const current = drag.current
      if (!current) return
      drag.current = null
      e.currentTarget.releasePointerCapture(e.pointerId)
      const x = Math.max(0, Math.min(window.innerWidth - 120, current.raw.x))
      const y = Math.max(0, Math.min(window.innerHeight - 40, current.raw.y))
      const panel = panelRef.current
      const sprung = x !== current.raw.x || y !== current.raw.y
      const seen = {
        x: resisted(current.raw.x, window.innerWidth - 120),
        y: resisted(current.raw.y, window.innerHeight - 40),
      }
      setPos({ x, y })
      parkedRef.current = { x, y }
      persistGeometry()
      if (!panel) return
      if (!sprung || prefersReducedMotion()) {
        panel.style.transform = ''
        return
      }
      panel.style.transform = `translate(${seen.x - x}px, ${seen.y - y}px)`
      springFrame.current = requestAnimationFrame(() => {
        panel.getBoundingClientRect()
        panel.style.transition = 'transform var(--duration-fast) var(--ease-standard)'
        panel.style.transform = ''
      })
    },
    [persistGeometry],
  )

  // The corner grip resizes both axes at once: it records the press origin and the
  // size then, and grows the card by the pointer's delta — floored at the minimums
  // and capped so the card stays within the window from its current top-left.
  const onResizeDown = useCallback(
    (e: React.PointerEvent) => {
      e.stopPropagation()
      // The card is only as tall as its rows, up to the stored height, so a vertical drag
      // starts from the height on screen; one that only widens keeps the stored height.
      const height = panelRef.current?.getBoundingClientRect().height || size.height
      resize.current = {
        x: e.clientX,
        y: e.clientY,
        width: size.width,
        height,
        stored: size.height,
      }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    [size],
  )
  const onResizeMove = useCallback(
    (e: React.PointerEvent) => {
      if (!resize.current) return
      const maxW = window.innerWidth - pos.x - 8
      const maxH = window.innerHeight - pos.y - 8
      const width = Math.max(
        MIN_WIDTH,
        Math.min(maxW, resize.current.width + e.clientX - resize.current.x),
      )
      const dy = e.clientY - resize.current.y
      const height =
        dy === 0
          ? resize.current.stored
          : Math.max(MIN_HEIGHT, Math.min(maxH, resize.current.height + dy))
      setResizing(dy !== 0)
      setSize({ width, height })
    },
    [pos],
  )
  const onResizeUp = useCallback(
    (e: React.PointerEvent) => {
      if (!resize.current) return
      resize.current = null
      setResizing(false)
      e.currentTarget.releasePointerCapture(e.pointerId)
      persistGeometry()
    },
    [persistGeometry],
  )

  return (
    // A named <section> is a region landmark, so a screen reader can jump to the card.
    // z-[45]: above the z-40 click-catchers of an open menu, under the z-50 modals, menus
    // and toasts, so a dialog covers the card instead of the card floating over its blur.
    <section
      data-testid="activity-panel"
      data-bare={keyed}
      ref={panelRef}
      aria-label={tr('activity.title')}
      className="animate-pop-flat fixed flex origin-top-right flex-col overflow-hidden rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-panel)] shadow-[var(--shadow-float)]"
      style={{
        left: pos.x,
        top: pos.y,
        width: size.width,
        // While the grip drags it, the card takes the height for real so it follows the
        // pointer; at rest the height is only the most it grows to.
        ...(resizing ? { height: size.height } : { maxHeight: size.height }),
        zIndex: LAYER.activityPanel,
      }}
    >
      <header
        data-testid="activity-panel-handle"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        className="flex shrink-0 cursor-grab items-center gap-2 border-b border-[var(--color-line)] px-3 py-2 active:cursor-grabbing"
      >
        <ActivityIcon className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden="true" />
        <span className="flex-1 select-none text-xs font-medium text-fg">
          {tr('activity.title')}
        </span>
        <button
          type="button"
          data-testid="activity-copy"
          aria-label={tr('activity.copy')}
          disabled={rows.length === 0}
          onClick={copy}
          className="press flex h-6 w-6 items-center justify-center rounded-md text-fg-muted enabled:hover:bg-[var(--color-hover)] enabled:hover:text-fg disabled:opacity-40"
        >
          {copied ? (
            <Check
              data-testid="activity-copied"
              className="h-3.5 w-3.5 text-good"
              aria-hidden="true"
            />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          data-testid="activity-clear"
          aria-label={tr('activity.clear')}
          onClick={onClear}
          className="press flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          data-testid="activity-close"
          aria-label={tr('common.close')}
          onClick={onClose}
          className="press flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </header>
      {rows.length === 0 ? (
        <p className="flex-1 px-3 py-6 text-center text-xs text-fg-muted">{tr('activity.empty')}</p>
      ) : (
        // pb-4: the corner grip's height, so it never lies over the last row's link button.
        <ul data-testid="activity-list" className="min-h-0 flex-1 overflow-auto pb-4">
          {rows.map((row) => {
            const here = visited?.id === row.id
            return (
              <Row key={here ? `${row.id} ${visited.count}` : row.id} row={row} visited={here} />
            )
          })}
        </ul>
      )}
      {/* Corner grip: drags both width and height at once. Its own pointer capture is
          kept separate from the header's so resizing never moves the card. */}
      <div
        data-testid="activity-resize"
        onPointerDown={onResizeDown}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeUp}
        className="absolute bottom-0 right-0 h-4 w-4 cursor-nwse-resize"
        style={{
          background:
            'linear-gradient(135deg, transparent 50%, var(--color-line-strong) 50%, var(--color-line-strong) 60%, transparent 60%, transparent 75%, var(--color-line-strong) 75%, var(--color-line-strong) 85%, transparent 85%)',
        }}
      />
    </section>
  )
}
