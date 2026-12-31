import { ChevronDown, ChevronUp, FileAudio, RotateCcw, Search, X } from 'lucide-react'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LIBRARY_PROGRAMS, type LibraryProgram } from '../../../shared/djProgram'
import type {
  LibraryCopy,
  ProgramCopies,
  RestoreRefusal,
  RestoreResult,
  TrashEntry,
} from '../../../shared/types'
import { useFailureHere } from '../hooks/useFailureHere'
import { baseName } from '../lib/baseName'
import { PRIMARY_BUTTON_SMALL, SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { type ProgramState, programState } from '../lib/copiesView'
import { folderOf } from '../lib/filename'
import { useOpenSettings } from '../lib/openSettingsContext'
import { isWindows } from '../lib/platform'
import {
  countByReason,
  daysLeft,
  EXPIRING_SOON_DAYS,
  TRASH_FILTERS,
  type TrashFilter,
  visibleEntries,
} from '../lib/trashView'
import { ConfirmDialog } from './ConfirmDialog'
import { FailureNote } from './FailureNote'
import { ModalExit } from './ModalShell'
import { SOURCE_ICON } from './rail/Rail'
import { Tooltip } from './Tooltip'

export interface MusicFilesProps {
  entries: TrashEntry[]
  retentionDays: number
  maxBytes: number
  // Each answers why it failed, or null.
  onRestore: (entry: TrashEntry) => Promise<string | null>
  onRemove: (entry: TrashEntry) => Promise<string | null>
  onEmpty: () => Promise<string | null>
  onReveal: () => void
  // Opened from one track's backup mark: the search starts on that file's name, so the
  // section lands on its copies and clearing the box brings the whole list back.
  initialQuery?: string
}

interface Props {
  programs: ProgramCopies[]
  trash: MusicFilesProps
  openMusic?: boolean
  onRestore: (program: LibraryProgram, copyId: string) => Promise<RestoreResult>
  onReveal: () => void
}

type Outcome =
  | { ok: true; takenAt: number; skipped?: string[] }
  | { ok: false; reason: RestoreRefusal }

const PROGRAM_ORDER = LIBRARY_PROGRAMS

const CONFIRM_BODY: Partial<Record<LibraryCopy['reason'], string>> = {
  tracks: 'copies.confirm.bodyTracks',
  lists: 'copies.confirm.bodyLists',
}

const MUSIC_TOOLS_MIN = 9

const STATE_TONE: Record<ProgramState, string> = {
  ok: 'text-[var(--color-good)]',
  pending: 'text-[var(--color-warn)]',
  halted: 'text-[var(--color-danger)]',
  failed: 'text-[var(--color-danger)]',
  untouched: 'text-fg-faint',
}

const BUTTON = `${SECONDARY_BUTTON_SMALL} whitespace-nowrap`
const SECTION =
  'grid grid-cols-[44px_1fr_auto] items-center gap-x-3.5 border-t border-[var(--color-line)] py-4.5 first:border-t-0'
const BADGE =
  'flex h-11 w-11 items-center justify-center rounded-[10px] bg-[var(--color-hover)] text-fg-muted'
const LINE = 'mt-0.5 text-pretty text-section text-fg-faint'
const LIST = 'rounded-[10px] border border-[var(--color-line)] bg-[var(--color-ink)] px-3 py-1'

export function formatBytes(bytes: number, lng: string): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i++
  }
  const digits = i >= 2 ? 1 : 0
  return `${value.toLocaleString(lng, { maximumFractionDigits: digits })} ${units[i]}`
}

function daysBefore(days: number): string {
  const day = new Date()
  day.setDate(day.getDate() - days)
  return day.toDateString()
}

function useWhen(): {
  when: (ms: number) => string
  whenInSentence: (ms: number) => string
} {
  const { t: tr, i18n } = useTranslation()
  const format = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const clock = new Intl.DateTimeFormat(i18n.language, { timeStyle: 'short' })
  const dayOf = (ms: number): 'today' | 'yesterday' | 'older' => {
    const day = new Date(ms).toDateString()
    if (day === daysBefore(0)) return 'today'
    if (day === daysBefore(1)) return 'yesterday'
    return 'older'
  }
  return {
    when: (ms) => {
      const day = dayOf(ms)
      if (day === 'today') return tr('copies.today', { time: clock.format(ms) })
      if (day === 'yesterday') return tr('copies.yesterday', { time: clock.format(ms) })
      return format.format(ms)
    },
    whenInSentence: (ms) => {
      const day = dayOf(ms)
      if (day === 'today') return tr('copies.inSentence.today', { time: clock.format(ms) })
      if (day === 'yesterday') return tr('copies.inSentence.yesterday', { time: clock.format(ms) })
      return tr('copies.inSentence.date', { date: format.format(ms) })
    },
  }
}

function Collapse({
  open,
  testId,
  children,
}: {
  open: boolean
  testId: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-testid={testId}
      data-open={open}
      inert={!open}
      className="copies-collapse col-span-2 col-start-2"
    >
      <div className="-mx-1 min-h-0 overflow-hidden px-1">
        <div className="pt-2">{children}</div>
      </div>
    </div>
  )
}

function ProgramSection({
  entry,
  outcome,
  restoring,
  onAsk,
}: {
  entry: ProgramCopies
  outcome?: Outcome
  restoring: boolean
  onAsk: (copy: LibraryCopy) => void
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const { when, whenInSentence } = useWhen()
  const [open, setOpen] = useState(false)
  const { program, copies } = entry
  const name = tr(`sources.${program}`)
  const state = programState(entry)
  const Icon = SOURCE_ICON[program]
  const listed = entry.restore ? [entry.restore, ...copies] : copies

  return (
    <section data-testid={`copies-section-${program}`} className={SECTION}>
      <div className={BADGE}>
        <Icon size={22} />
      </div>
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-fg">{name}</h2>
        <p className={LINE}>
          <span data-testid={`copies-state-${program}`} className={STATE_TONE[state]}>
            {state === 'ok' ? (
              <>
                <span
                  data-testid={`copies-state-ok-${program}`}
                  aria-hidden="true"
                  className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--color-good)] align-middle"
                />
                <span className="sr-only">{tr('copies.state.ok')}</span>
              </>
            ) : (
              tr(`copies.state.${state}`, { count: entry.pending, program: name })
            )}
          </span>
          {listed.length > 0 && (
            <>
              {' · '}
              <span data-testid={`copies-last-${program}`}>
                {tr('copies.lastBackup', {
                  when: whenInSentence(Math.max(...listed.map((c) => c.takenAt))),
                })}
              </span>
              {' · '}
              <span data-testid={`copies-kept-${program}`}>
                {[
                  copies.length > 0 && tr('copies.savedCount', { count: copies.length }),
                  entry.restore && tr('copies.reason.restore'),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </>
          )}
        </p>
      </div>
      <div className="flex gap-2">
        {listed.length > 0 && (
          <button
            type="button"
            data-testid={`copies-toggle-${program}`}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className={BUTTON}
          >
            {tr(open ? 'copies.hide' : 'copies.show')}
            {open ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        )}
        {copies.length > 0 && (
          <button
            type="button"
            data-testid={`copies-restore-${program}`}
            disabled={restoring}
            onClick={() => onAsk(copies[0])}
            className={`whitespace-nowrap ${PRIMARY_BUTTON_SMALL}`}
          >
            {tr('copies.restore')}
          </button>
        )}
      </div>
      {outcome?.ok === false && (
        <p
          role="status"
          data-testid={`copies-refused-${program}`}
          className="copies-feedback col-span-2 col-start-2 mt-2 text-section text-[var(--color-danger)]"
        >
          {tr(`copies.refused.${outcome.reason}`, { program: name })}
        </p>
      )}
      {outcome?.ok && (
        <p
          role="status"
          data-testid={`copies-restored-${program}`}
          className="copies-feedback col-span-2 col-start-2 mt-2 text-section text-[var(--color-good)]"
        >
          {tr('copies.restored', { program: name, when: whenInSentence(outcome.takenAt) })}
        </p>
      )}
      {outcome?.ok && outcome.skipped && (
        <p
          role="status"
          data-testid={`copies-skipped-${program}`}
          className="copies-feedback col-span-2 col-start-2 mt-1 text-section text-fg-faint"
        >
          {tr('copies.skipped', {
            count: outcome.skipped.length,
            drives: new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(
              outcome.skipped,
            ),
          })}
        </p>
      )}
      {listed.length > 0 && (
        <Collapse open={open} testId={`copies-list-${program}`}>
          <ul className={LIST}>
            {listed.map((c) => (
              <li
                key={c.id}
                data-testid={`copies-item-${c.id}`}
                className="flex items-center justify-between gap-3 border-t border-[var(--color-line)] py-2.5 first:border-t-0"
              >
                <div>
                  <div className="text-section text-fg">{when(c.takenAt)}</div>
                  <div className="text-section text-fg-faint">
                    {tr(`copies.reason.${c.reason}`)}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid={`copies-restore-item-${c.id}`}
                  disabled={restoring}
                  onClick={() => onAsk(c)}
                  className={BUTTON}
                >
                  {tr('copies.restoreThis')}
                </button>
              </li>
            ))}
          </ul>
        </Collapse>
      )}
    </section>
  )
}

// A failure drawn over the line it takes the place of, which goes on holding its room.
function InPlaceOf({
  failure,
  testid,
  children,
}: {
  failure: string | undefined
  testid: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="relative text-section">
      <div style={{ visibility: failure ? 'hidden' : undefined }}>{children}</div>
      {failure && (
        <div className="absolute inset-x-0 top-0 flex">
          <FailureNote text={failure} testid={testid} />
        </div>
      )}
    </div>
  )
}

function MusicFiles({
  entries,
  retentionDays,
  maxBytes,
  onRestore,
  onRemove,
  onEmpty,
  onReveal,
  initialQuery = '',
  open,
  failures,
}: Omit<MusicFilesProps, 'onRestore' | 'onRemove' | 'onEmpty'> & {
  onRestore: (entry: TrashEntry) => void
  onRemove: (entry: TrashEntry) => void
  onEmpty: () => void
  open: boolean
  failures: ReturnType<typeof useFailureHere>['failures']
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const lng = i18n.language
  const [confirmEmpty, setConfirmEmpty] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  const [filter, setFilter] = useState<TrashFilter>('all')
  const [query, setQuery] = useState(initialQuery)
  const counts = countByReason(entries)
  const tools = entries.length >= MUSIC_TOOLS_MIN || initialQuery !== ''
  if (counts[filter] === 0 && filter !== 'all') setFilter('all')
  const rows = tools ? visibleEntries(entries, filter, query) : entries
  const confirming = confirmEmpty || confirmRemove !== null

  useEffect(() => {
    if (open) return
    setConfirmEmpty(false)
    setConfirmRemove(null)
  }, [open])

  useEffect(() => {
    if (!confirming) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setConfirmEmpty(false)
      setConfirmRemove(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [confirming])

  return (
    <div className="flex flex-col gap-2">
      {tools && (
        <div className="flex flex-wrap items-center gap-2">
          {TRASH_FILTERS.filter((id) => id === 'all' || counts[id] > 0).map((id) => (
            <button
              key={id}
              type="button"
              data-testid={`trash-filter-${id}`}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={`press rounded-full border px-2.5 py-0.5 text-xs ${
                filter === id
                  ? 'border-transparent bg-[var(--color-accent-soft)] text-fg'
                  : 'border-[var(--color-line-strong)] text-fg-muted hover:text-fg'
              }`}
            >
              {tr(`trash.filters.${id}`)}{' '}
              <span className="text-fg-faint tabular-nums">{counts[id]}</span>
            </button>
          ))}
          <div className="ml-auto flex w-60 items-center gap-2 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-field)] px-2.5 py-1.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--color-accent)]">
            <Search className="h-3.5 w-3.5 shrink-0 text-fg-faint" aria-hidden="true" />
            <input
              data-testid="trash-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={tr('trash.search')}
              placeholder={tr('trash.search')}
              className="min-w-0 flex-1 bg-transparent text-section text-fg outline-none focus-visible:shadow-none placeholder:text-fg-faint"
            />
          </div>
        </div>
      )}
      <div className={LIST}>
        {rows.length === 0 ? (
          <p data-testid="trash-no-matches" className="py-2.5 text-section text-fg-faint">
            {tr('trash.noMatches')}
          </p>
        ) : (
          <ul data-testid="trash-list">
            {rows.map((entry) => {
              const left = daysLeft(entry, retentionDays)
              const replacement = entry.outputPath ? baseName(entry.outputPath) : null
              const failure = failures[entry.id]
              return (
                <li
                  key={entry.id}
                  data-testid="trash-row"
                  className="flex items-center gap-3 border-t border-[var(--color-line)] py-2.5 first:border-t-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-1.5">
                      <span className="truncate text-section text-fg">
                        <Tooltip label={entry.name} />
                        {entry.name}
                      </span>
                      <span className="shrink-0 text-section text-fg-faint tabular-nums">
                        · {formatBytes(entry.bytes, lng)}
                      </span>
                    </div>
                    {/* What happened, and to what. The entry has carried the replacement's
                      path all along; without it the row makes the user open the folder
                      to find out which file took the original's place. */}
                    <InPlaceOf failure={failure?.short} testid="trash-failure">
                      <div
                        data-testid="trash-reason"
                        className="text-pretty text-section text-fg-faint first-letter:uppercase"
                      >
                        {replacement && entry.reason === 'renamed'
                          ? tr('copies.music.renamedTo', { name: replacement })
                          : replacement && entry.reason === 'moved'
                            ? tr('copies.music.movedTo', { name: replacement })
                            : replacement && replacement !== entry.name
                              ? tr('copies.music.replacedBy', { name: replacement })
                              : tr(`trash.reason.${entry.reason}`)}
                      </div>
                    </InPlaceOf>
                    <div className="truncate text-xs text-fg-faint">
                      <Tooltip label={folderOf(entry.originalPath)} />
                      {folderOf(entry.originalPath)}
                    </div>
                  </div>
                  {/* A lane of its own, held open on every row: the badge only shows on
                    the few about to be swept, and letting it push the buttons would
                    put Restore at a different x on each of them. */}
                  <div
                    data-testid="trash-expiring-lane"
                    className="flex w-[92px] shrink-0 justify-end"
                  >
                    {left <= EXPIRING_SOON_DAYS && (
                      <span
                        data-testid="trash-expiring"
                        className="whitespace-nowrap rounded-full bg-[color-mix(in_srgb,var(--color-warn)_12%,transparent)] px-2 py-0.5 text-xs text-[var(--color-warn)]"
                      >
                        {tr('trash.expiring', { count: left })}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onRestore(entry)}
                    data-testid="trash-restore"
                    className={BUTTON}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    {tr('trash.restore')}
                  </button>
                  {confirmRemove === entry.id ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        // Same guard as Delete all: the confirm takes the X's place.
                        if (e.detail > 1) return
                        setConfirmRemove(null)
                        onRemove(entry)
                      }}
                      data-testid="trash-remove-confirm"
                      className="press shrink-0 whitespace-nowrap rounded-lg bg-[var(--color-danger)] px-2.5 py-1.5 text-section font-medium text-[var(--color-on-accent)]"
                    >
                      {tr('trash.removeConfirm')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(entry.id)}
                      data-testid="trash-remove"
                      aria-label={tr('trash.remove')}
                      className="press flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-faint hover:bg-[var(--color-hover)] hover:text-[var(--color-danger)]"
                    >
                      <Tooltip label={tr('trash.remove')} />
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        <div
          data-testid="trash-footer"
          className="flex items-center justify-between gap-4 border-t border-[var(--color-line)] pt-2.5 pb-1.5"
        >
          <span className="text-section text-fg-faint">
            {tr('copies.music.expires', { days: retentionDays, size: formatBytes(maxBytes, lng) })}
          </span>
          <span className="flex items-center gap-4.5">
            <button
              type="button"
              onClick={onReveal}
              data-testid="trash-reveal"
              className="press text-section text-[var(--color-accent)] hover:underline"
            >
              {tr('trash.reveal')}
            </button>
            {confirmEmpty ? (
              <button
                type="button"
                onClick={(e) => {
                  // The confirm takes the armed button's place, so a double-click's second
                  // click lands on it; only a fresh click confirms.
                  if (e.detail > 1) return
                  setConfirmEmpty(false)
                  onEmpty()
                }}
                data-testid="trash-empty-confirm"
                className="press whitespace-nowrap rounded-lg bg-[var(--color-danger)] px-2.5 py-1 text-section font-medium text-[var(--color-on-accent)]"
              >
                {tr('trash.emptyConfirm', { count: entries.length })}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmEmpty(true)}
                data-testid="trash-empty-button"
                className="press text-section text-[var(--color-danger)] hover:underline"
              >
                {tr('trash.empty')}
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  )
}

function MusicSection({
  trash,
  openMusic,
}: {
  trash: MusicFilesProps
  openMusic: boolean
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const { whenInSentence } = useWhen()
  const [open, setOpen] = useState(openMusic)
  const ref = useRef<HTMLElement>(null)
  const { entries } = trash
  const total = entries.reduce((sum, e) => sum + e.bytes, 0)
  const last = entries.reduce((max, e) => Math.max(max, e.trashedAt), 0)
  const { failure, failures, say, clear } = useFailureHere()
  // A row that went with the list read again has nowhere of its own to say it.
  const orphan = Object.entries(failures).find(([id]) => id && !entries.some((e) => e.id === id))
  const headerFailure = failure ?? orphan?.[1].text

  useEffect(() => {
    if (openMusic) ref.current?.scrollIntoView?.({ block: 'start' })
  }, [openMusic])
  useEffect(() => {
    if (headerFailure) ref.current?.firstElementChild?.scrollIntoView?.({ block: 'nearest' })
  }, [headerFailure])

  // What the header says is settled by any other try, as its own row or its list may be gone.
  const clearHeader = (): void => {
    clear()
    if (orphan) clear(orphan[0])
  }
  const attempt = async (
    entry: TrashEntry,
    act: (entry: TrashEntry) => Promise<string | null>,
    whole: string,
    short: string,
  ): Promise<void> => {
    clearHeader()
    clear(entry.id)
    const reason = await act(entry)
    if (reason === null) return
    say(tr(whole, { name: entry.name, reason }), { id: entry.id, short: tr(short, { reason }) })
  }
  const empty = async (): Promise<void> => {
    clearHeader()
    const reason = await trash.onEmpty()
    if (reason !== null) say(tr('trash.emptyFailed', { reason }))
  }

  return (
    <section ref={ref} data-testid="copies-section-music" className={SECTION}>
      <div className={BADGE}>
        <FileAudio className="h-5.5 w-5.5" strokeWidth={1.6} aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-fg">{tr('copies.music.title')}</h2>
        {(entries.length > 0 || headerFailure) && (
          <InPlaceOf failure={headerFailure} testid="copies-music-failure">
            {entries.length > 0 && (
              <p className={LINE}>
                <span data-testid="copies-state-music" className="text-[var(--color-good)]">
                  {tr('copies.music.state')}
                </span>
                {' · '}
                <span data-testid="copies-last-music">
                  {tr('copies.lastBackup', { when: whenInSentence(last) })}
                </span>
                {' · '}
                <span data-testid="copies-kept-music">
                  {tr('copies.music.summary', {
                    count: entries.length,
                    size: formatBytes(total, i18n.language),
                    max: formatBytes(trash.maxBytes, i18n.language),
                  })}
                </span>
              </p>
            )}
          </InPlaceOf>
        )}
      </div>
      <div className="flex gap-2">
        {entries.length > 0 && (
          <button
            type="button"
            data-testid="copies-toggle-music"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className={BUTTON}
          >
            {tr(open ? 'copies.music.hide' : 'copies.music.show')}
            {open ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        )}
      </div>
      {entries.length > 0 ? (
        <Collapse open={open} testId="copies-list-music">
          <MusicFiles
            {...trash}
            open={open}
            failures={failures}
            onRestore={(entry) =>
              void attempt(entry, trash.onRestore, 'trash.restoreFailed', 'trash.notRestored')
            }
            onRemove={(entry) =>
              void attempt(entry, trash.onRemove, 'trash.removeFailed', 'trash.notDeleted')
            }
            onEmpty={() => void empty()}
          />
        </Collapse>
      ) : (
        <p
          data-testid="copies-music-empty"
          className="col-span-2 col-start-2 mt-2 text-pretty text-section text-fg-faint"
        >
          {tr('trash.emptyBody')}
        </p>
      )}
    </section>
  )
}

export function CopiesScreen({
  programs,
  trash,
  openMusic = false,
  onRestore,
  onReveal,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { whenInSentence } = useWhen()
  const openSettings = useOpenSettings()
  const [asking, setAsking] = useState<{ program: LibraryProgram; copyId: string } | null>(null)
  const [outcomes, setOutcomes] = useState<Partial<Record<LibraryProgram, Outcome>>>({})
  const [restoring, setRestoring] = useState(0)
  const sorted = PROGRAM_ORDER.flatMap((p) => programs.filter((e) => e.program === p))
  const askedEntry = asking && programs.find((e) => e.program === asking.program)
  const askedCopy =
    askedEntry && [askedEntry.restore, ...askedEntry.copies].find((c) => c?.id === asking?.copyId)

  useEffect(() => {
    if (asking && !askedCopy) setAsking(null)
  }, [asking, askedCopy])

  useEffect(() => {
    if (!asking && restoring === 0) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setAsking(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [asking, restoring])

  const settle = (program: LibraryProgram, outcome: Outcome | undefined): void =>
    setOutcomes((o) => ({ ...o, [program]: outcome }))

  const restore = async (program: LibraryProgram, copy: LibraryCopy): Promise<void> => {
    settle(program, undefined)
    setRestoring((n) => n + 1)
    try {
      const result = await onRestore(program, copy.id)
      settle(
        program,
        result.ok ? { ok: true, takenAt: copy.takenAt, skipped: result.skipped } : result,
      )
    } catch {
      settle(program, { ok: false, reason: 'failed' })
    } finally {
      setRestoring((n) => n - 1)
    }
  }

  const confirmText = (entry: ProgramCopies, copy: LibraryCopy): string => {
    const name = tr(`sources.${entry.program}`)
    return [
      tr(CONFIRM_BODY[copy.reason] ?? 'copies.confirm.body', { program: name }),
      entry.pending > 0 ? tr('copies.confirm.queue', { count: entry.pending, program: name }) : '',
      tr('copies.confirm.safety'),
    ]
      .filter(Boolean)
      .join(' ')
  }

  return (
    <div
      data-testid="copies-screen"
      className="h-full overflow-y-auto bg-[var(--color-panel)] px-6.5 py-5.5"
    >
      <div className="max-w-[920px]">
        <header>
          <h1 className="text-base font-semibold text-fg">{tr('copies.title')}</h1>
          <p className="mt-0.5 text-section text-fg-faint">{tr('copies.intro')}</p>
        </header>
        <div className="mt-2.5">
          {sorted.map((entry) => (
            <ProgramSection
              key={entry.program}
              entry={entry}
              outcome={outcomes[entry.program]}
              restoring={restoring > 0}
              onAsk={(copy) => setAsking({ program: entry.program, copyId: copy.id })}
            />
          ))}
          <MusicSection trash={trash} openMusic={openMusic} />
        </div>
        <footer className="mt-1.5 flex items-center justify-between gap-4 border-t border-[var(--color-line)] pt-3.5">
          <span className="text-section text-fg-faint">
            {tr('copies.footer', { days: trash.retentionDays })}
          </span>
          <span className="flex shrink-0 gap-4">
            <button
              type="button"
              data-testid="copies-settings"
              onClick={() => openSettings('programs')}
              className="press whitespace-nowrap text-section text-[var(--color-accent)] hover:underline"
            >
              {tr('copies.changeInSettings')}
            </button>
            <button
              type="button"
              data-testid="copies-reveal"
              onClick={onReveal}
              className="press whitespace-nowrap text-section text-[var(--color-accent)] hover:underline"
            >
              {tr(isWindows() ? 'copies.revealWin' : 'copies.reveal')}
            </button>
          </span>
        </footer>
      </div>
      <ModalExit>
        {askedEntry && askedCopy && (
          <ConfirmDialog
            title={tr('copies.confirm.title', {
              program: tr(`sources.${askedEntry.program}`),
              when: whenInSentence(askedCopy.takenAt),
            })}
            message={confirmText(askedEntry, askedCopy)}
            confirmLabel={tr('copies.confirm.ok')}
            onConfirm={() => void restore(askedEntry.program, askedCopy)}
            onClose={() => setAsking(null)}
          />
        )}
      </ModalExit>
    </div>
  )
}
