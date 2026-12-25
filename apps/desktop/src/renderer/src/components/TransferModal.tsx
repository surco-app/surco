import type { TFunction } from 'i18next'
import {
  Check,
  ChevronRight,
  Circle,
  CircleAlert,
  CirclePause,
  ListMusic,
  Loader2,
  type LucideIcon,
  Plus,
  RefreshCw,
} from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ALL_TRACKS_ID } from '../../../shared/allTracks'
import type { DjProgram } from '../../../shared/djProgram'
import type { AddRefusal, TransferPlan, TransferRequest } from '../../../shared/transferPlan'
import type { SourceNode } from '../../../shared/types'
import { baseName } from '../lib/baseName'
import { PRIMARY_BUTTON } from '../lib/buttons'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import {
  closeTransfer,
  type TransferStore,
  transferStore,
  useTransferState,
} from '../lib/transferStore'
import { CheckTree } from './CheckTree'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'

// Each plan reads both libraries in main, so it waits until the ticking has paused, and a late
// answer to an old selection is dropped.
const SETTLE_MS = 300

interface Answer {
  key: string
  plan: TransferPlan | null
  error: string | null
}

function useTransferPlan(req: TransferRequest | null): Answer & { loading: boolean } {
  const key = req ? JSON.stringify(req) : ''
  const [answer, setAnswer] = useState<Answer>({ key: '', plan: null, error: null })
  useEffect(() => {
    if (!key) return
    let live = true
    const timer = setTimeout(() => {
      void window.api.transfer.plan(JSON.parse(key) as TransferRequest).then(
        (r) => {
          if (!live) return
          setAnswer(
            'error' in r ? { key, plan: null, error: r.error } : { key, plan: r, error: null },
          )
        },
        () => {
          if (live) setAnswer({ key, plan: null, error: 'error' })
        },
      )
    }, SETTLE_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [key])
  return { ...answer, loading: key !== '' && answer.key !== key }
}

function failureText(reason: string, to: DjProgram, tr: TFunction, landed = 0): string {
  const program = LIBRARY_NAME[to]
  // Under a headline that says how many went in, «could not take them» would deny it. A write
  // whose outcome is unknown keeps the plain line, as its notice keeps its own.
  if (landed > 0 && reason !== 'write-unknown' && reason !== 'discarded')
    return tr('transfer.failed.rest')
  switch (reason) {
    case 'busy':
      return tr('transfer.failed.busy')
    case 'discarded':
      return tr('transfer.failed.discarded')
    case 'unreadable':
      return tr('transfer.failed.unreadable', { program })
    case 'not-on-windows':
      return tr('transfer.failed.notOnWindows', { program })
    default:
      return tr('transfer.failed.other', { program })
  }
}

const REFUSALS: AddRefusal[] = [
  'unknownDisk',
  'networkPath',
  'readOnlyDisk',
  'formatRefused',
  'silentDisk',
]

const LISTED = [
  'missing',
  'unreadable',
  'ambiguous',
  'unknownDisk',
  'networkPath',
  'readOnlyDisk',
  'formatRefused',
  'silentDisk',
  'unmeasuredFrom',
  'unmeasuredTo',
  'noGrid',
] as const
// Both lists of files on a clock still to measure read the same, each naming its program.
const KEY_OF: Partial<Record<(typeof LISTED)[number], string>> = {
  unmeasuredFrom: 'unmeasured',
  unmeasuredTo: 'unmeasured',
}
const COUNTED = [
  ['calls', 'callsIn'],
  ['slots', 'slotsIn'],
  ['repeats', 'repeatsIn'],
] as const

type Warnings = TransferPlan['warnings']

function Line({
  icon: Icon,
  tone,
  children,
  testId,
}: {
  icon: LucideIcon
  tone: string
  children: React.ReactNode
  testId?: string
}): React.JSX.Element {
  return (
    <p
      data-testid={testId}
      className="flex items-center gap-2 text-section tabular-nums text-fg-muted"
    >
      <Icon size={14} aria-hidden="true" className={`shrink-0 ${tone}`} />
      {children}
    </p>
  )
}

// Every list the plan or the result holds back folds the same way: the chevron sits where the
// plan's line icons sit, and the names line up with the text.
function Folded({
  summary,
  names,
  open = false,
  tone = 'text-fg-faint',
  testId,
}: {
  summary: string
  names: string[]
  open?: boolean
  tone?: string
  testId?: string
}): React.JSX.Element {
  return (
    <details open={open} data-testid={testId} className="group">
      <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <ChevronRight
          size={14}
          aria-hidden="true"
          className={`shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none ${tone}`}
        />
        {summary}
      </summary>
      <ul className="mt-1 pl-[22px]">
        {names.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </details>
  )
}

// The tracks the destination has not analysed arrive without cues: amber, as the replacement
// line, since it is the other line where the DJ does not get all he took.
function Unanalysed({ paths, program }: { paths: string[]; program: string }) {
  const { t: tr } = useTranslation()
  if (paths.length === 0) return null
  return (
    <div className="text-section tabular-nums text-fg-muted">
      <Folded
        testId="transfer-warning-unanalysed"
        tone="text-warn"
        summary={tr('transfer.warnings.unanalysed', { count: paths.length, program })}
        names={paths.map(baseName)}
      />
    </div>
  )
}

function WarningList({
  warnings,
  from,
  to,
  children,
}: {
  warnings: Warnings
  from: DjProgram
  to: DjProgram
  children?: React.ReactNode
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const program = LIBRARY_NAME[to]
  return (
    <ul className="mt-4 flex flex-col gap-1.5 text-xs text-fg-faint">
      {children}
      {LISTED.filter((kind) => warnings[kind].length > 0).map((kind) => (
        <li key={kind}>
          <Folded
            testId={`transfer-warning-${kind}`}
            summary={tr(`transfer.warnings.${KEY_OF[kind] ?? kind}`, {
              count: warnings[kind].length,
              program: kind === 'unmeasuredFrom' ? LIBRARY_NAME[from] : program,
            })}
            names={warnings[kind].map(baseName)}
          />
        </li>
      ))}
      {COUNTED.filter(([kind]) => warnings[kind] > 0).map(([kind, tracks]) => (
        <li key={kind}>
          <Folded
            testId={`transfer-warning-${kind}`}
            summary={tr(`transfer.warnings.${kind}`, { count: warnings[kind], program })}
            names={warnings[tracks].map(baseName)}
          />
        </li>
      ))}
    </ul>
  )
}

function Summary({
  plan,
  from,
  to,
  playlists,
}: {
  plan: TransferPlan
  from: DjProgram
  to: DjProgram
  playlists: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const program = LIBRARY_NAME[to]
  const { counts, warnings } = plan
  // With no track to write, the playlists lead: «0 pistas» would read as nothing to take.
  const listsLead = counts.tracks === 0 && playlists && counts.playlists > 0
  return (
    <>
      <div className="flex flex-col gap-2">
        <p role="status" className="text-xl tabular-nums">
          {listsLead
            ? tr('transfer.playlists', { count: counts.playlists })
            : tr('transfer.tracks', { count: counts.tracks })}
        </p>
        {counts.existing > 0 && (
          <Line icon={RefreshCw} tone="text-warn">
            {tr('transfer.existing', { count: counts.existing })}
          </Line>
        )}
        {counts.added > 0 && (
          <Line icon={Plus} tone="text-good">
            {tr('transfer.added', { count: counts.added, program })}
          </Line>
        )}
        <Unanalysed paths={warnings.unanalysed} program={program} />
        {playlists && counts.playlists > 0 && !listsLead && (
          <Line icon={ListMusic} tone="text-fg-faint" testId="transfer-plan-playlists">
            {tr('transfer.playlists', { count: counts.playlists })}
          </Line>
        )}
      </div>
      <WarningList warnings={warnings} from={from} to={to} />
    </>
  )
}

const BUTTON = 'press rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-40'
const PLAIN = `${BUTTON} hover:bg-[var(--color-hover)]`
// The bottom-right button of every view, in the one place they take turns.
const RIGHT_LABELS = ['transfer.start', 'transfer.background', 'transfer.close'] as const

export function TransferModal({
  request,
  nodes,
  onClose,
  onUndone,
  store = transferStore,
}: {
  request: TransferRequest
  nodes: SourceNode[]
  onClose: () => void
  // The library is back as it was: what the queue said of the transfer's writes is gone too.
  onUndone?: () => void
  store?: TransferStore
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const live = useTransferState((s) => s, store)
  // Idle after a transfer only comes as the modal closes (Cerrar, Deshacer): it keeps showing
  // that transfer while it fades out instead of flashing the choice back.
  const [shown, setShown] = useState(live)
  if (live !== shown && live.phase !== 'idle') setShown(live)
  const state = live.phase === 'idle' && shown.phase !== 'idle' ? shown : live
  // Started here, the tree stays beside the steps; reopened on a transfer under way, it shows
  // nothing of that transfer's choice.
  const [startedHere, setStartedHere] = useState(false)
  const [checked, setChecked] = useState<Set<string>>(
    () => new Set('playlistIds' in request ? request.playlistIds : []),
  )
  const undoing = state.undoing
  const [undoFailed, setUndoFailed] = useState(false)
  const tree = 'playlistIds' in request
  // Sorted, so the plan's settle key does not change with the order of the ticks.
  const ticked = [...checked].sort()
  const req: TransferRequest | null = !tree
    ? request
    : ticked.length > 0
      ? { from: request.from, to: request.to, playlistIds: ticked }
      : null
  // Reopened on a transfer under way or finished, the modal shows that one and plans nothing.
  const { plan, error, loading } = useTransferPlan(state.phase === 'idle' ? req : null)
  const from = state.from ?? request.from
  const to = state.to ?? request.to
  // main keeps what this modal's plans read only while it is open.
  useEffect(
    () => () => {
      void window.api.transfer.forget()
    },
    [],
  )

  const start = (): void => {
    if (!req || !plan) return
    setStartedHere(true)
    store.dispatch({
      phase: 'reading',
      from: request.from,
      to: request.to,
      tracks: plan.counts.tracks,
      playlists: tree ? plan.counts.playlists : 0,
    })
    void window.api.transfer.start(req).then(
      (r) => {
        if (!r.ok) store.dispatch({ phase: 'failed', reason: r.reason })
      },
      () => store.dispatch({ phase: 'failed', reason: 'error' }),
    )
  }
  // Closing mid-restore would hide whether the way back worked.
  const close = (): void => {
    if (closeTransfer(store)) onClose()
  }
  // Cancelar while waiting and Deshacer after: main cancels what is not written yet and
  // restores the backup otherwise.
  const undo = async (): Promise<void> => {
    store.dispatch({ phase: 'undoing', on: true })
    setUndoFailed(false)
    const r = await window.api.transfer.undo().catch(() => ({ ok: false }) as const)
    store.dispatch({ phase: 'undoing', on: false })
    if (!r.ok) {
      setUndoFailed(true)
      return
    }
    store.dispatch({ phase: 'idle' })
    onUndone?.()
    onClose()
  }

  // Every label the place may hold sizes it, so the button beside it never moves.
  const rightLabel = (key: (typeof RIGHT_LABELS)[number]): React.JSX.Element => (
    <span data-testid="transfer-button-slot" className="grid justify-items-center">
      {RIGHT_LABELS.filter((k) => k !== key).map((k) => (
        <span key={k} aria-hidden="true" className="invisible col-start-1 row-start-1">
          {tr(k)}
        </span>
      ))}
      <span className="col-start-1 row-start-1">{tr(key)}</span>
    </span>
  )

  const undoError = undoFailed && (
    <p role="alert" className="text-xs text-danger">
      {tr('transfer.undoFailed')}
    </p>
  )

  const frame = (content: React.ReactNode, buttons: React.ReactNode): React.JSX.Element => (
    <>
      <div data-testid="transfer-scroll" className="min-h-0 flex-1 overflow-y-auto">
        {content}
      </div>
      <div className="mt-4 flex shrink-0 justify-end gap-2">{buttons}</div>
    </>
  )

  const step = (
    icon: LucideIcon,
    tone: string,
    text: string,
    spin = false,
    testId?: string,
  ): React.JSX.Element => {
    const Icon = icon
    return (
      <p
        data-testid={testId}
        data-done={testId ? String(icon === Check) : undefined}
        className="flex items-center gap-2 text-section text-fg-muted"
      >
        <Icon
          size={14}
          aria-hidden="true"
          className={`shrink-0 ${tone} ${spin ? 'animate-spin motion-reduce:animate-none' : ''}`}
        />
        {text}
      </p>
    )
  }

  // With no track to write, the playlists lead, as in the plan and the result.
  const headline =
    state.tracks === 0 && state.playlists > 0
      ? tr('transfer.playlists', { count: state.playlists })
      : tr('transfer.tracks', { count: state.tracks })

  const progress = (): React.JSX.Element => {
    const reading = state.phase === 'reading'
    const fromName = LIBRARY_NAME[from]
    const toName = LIBRARY_NAME[to]
    return frame(
      <div className="flex flex-col gap-3.5">
        <p className="text-xl tabular-nums">{headline}</p>
        {reading
          ? step(
              Loader2,
              'text-fg-faint',
              tr('transfer.steps.reading', { program: fromName }),
              true,
            )
          : step(Check, 'text-good', tr('transfer.steps.read', { program: fromName }))}
        {state.copied
          ? step(
              Check,
              'text-good',
              tr('transfer.steps.backup', { program: toName }),
              false,
              'transfer-step-backup',
            )
          : step(
              Circle,
              'text-fg-faint',
              tr('transfer.steps.backup', { program: toName }),
              false,
              'transfer-step-backup',
            )}
        {state.phase === 'waiting'
          ? step(CirclePause, 'text-warn', tr('transfer.steps.write', { program: toName }))
          : state.phase === 'writing'
            ? step(Loader2, 'text-accent', tr('transfer.steps.writing', { program: toName }), true)
            : step(Circle, 'text-fg-faint', tr('transfer.steps.toWrite', { program: toName }))}
        {undoError}
      </div>,
      <>
        <button
          type="button"
          data-testid="transfer-cancel"
          disabled={state.phase !== 'waiting' || undoing}
          onClick={() => void undo()}
          className={PLAIN}
        >
          {tr('transfer.cancel')}
        </button>
        <button
          type="button"
          data-testid="transfer-background"
          disabled={undoing}
          onClick={onClose}
          className={`${BUTTON} bg-[var(--color-hover)] px-4`}
        >
          {rightLabel('transfer.background')}
        </button>
      </>,
    )
  }

  const done = (): React.JSX.Element | null => {
    const d = state.done
    if (!d) return null
    const program = LIBRARY_NAME[d.to]
    const changed = [...d.refused.map(baseName), ...d.refusedPlaylists]
    const failed = [...d.failed.map(baseName), ...d.failedPlaylists]
    const busy = (d.busy ?? []).map(baseName)
    const landed = d.tracks > 0 || d.playlists > 0
    const listsLead = d.tracks === 0 && d.playlists > 0
    // A check over «could not write» reads as all done, and the DJ never reads the lines below.
    const shortOfIt =
      failed.length > 0 || busy.length > 0 || changed.length > 0 || d.incompletePlaylists.length > 0
    // A track whose file or cues could not be read while planning is as unread as one the run
    // could not read, and one the writer found on a disk it keeps no library on reads as the
    // plan's own line.
    const warnings = {
      ...d.warnings,
      unreadable: [...new Set([...d.warnings.unreadable, ...d.unreadable])],
    }
    for (const kind of REFUSALS)
      warnings[kind] = [...new Set([...d.warnings[kind], ...(d.cannotAdd[kind] ?? [])])]
    // Laid out as the plan, so the lines both show stay where they were when Llevar was pressed.
    return frame(
      <div className="flex flex-col gap-3.5">
        <div>
          <div className="flex flex-col gap-2">
            <p
              data-testid="transfer-done-tracks"
              className="flex items-center gap-2.5 text-xl tabular-nums"
            >
              {landed && !shortOfIt ? (
                <Check
                  data-testid="transfer-done-check"
                  size={20}
                  aria-hidden="true"
                  className="shrink-0 text-good"
                />
              ) : (
                <CircleAlert
                  data-testid="transfer-done-alert"
                  size={20}
                  aria-hidden="true"
                  className="shrink-0 text-warn"
                />
              )}
              {listsLead
                ? tr('transfer.playlists', { count: d.playlists })
                : tr('transfer.done.tracks', { count: d.tracks, program })}
            </p>
            {d.playlists > 0 && !listsLead && (
              <Line icon={ListMusic} tone="text-fg-faint" testId="transfer-done-playlists">
                {tr('transfer.playlists', { count: d.playlists })}
              </Line>
            )}
            <Unanalysed paths={warnings.unanalysed} program={program} />
          </div>
          <WarningList warnings={warnings} from={from} to={d.to}>
            {d.notFound.length > 0 && (
              <li>
                <Folded
                  open
                  testId="transfer-done-notFound"
                  summary={tr('transfer.done.notFound', { count: d.notFound.length })}
                  names={d.notFound.map(baseName)}
                />
              </li>
            )}
            {changed.length > 0 && (
              <li>
                <Folded
                  testId="transfer-done-refused"
                  summary={tr('transfer.done.refused', { count: changed.length, program })}
                  names={changed}
                />
              </li>
            )}
            {d.incompletePlaylists.length > 0 && (
              <li>
                <Folded
                  testId="transfer-done-incomplete"
                  summary={tr('transfer.done.incomplete', {
                    count: d.incompletePlaylists.length,
                    program,
                  })}
                  names={d.incompletePlaylists}
                />
              </li>
            )}
            {failed.length > 0 && (
              <li>
                <Folded
                  testId="transfer-done-failed"
                  summary={tr('transfer.done.failed', { count: failed.length, program })}
                  names={failed}
                />
              </li>
            )}
            {busy.length > 0 && (
              <li>
                <Folded
                  testId="transfer-done-busy"
                  summary={tr('transfer.done.busy', { count: busy.length })}
                  names={busy}
                />
              </li>
            )}
          </WarningList>
        </div>
        {undoError}
      </div>,
      <>
        <button
          type="button"
          data-testid="transfer-undo"
          disabled={undoing}
          onClick={() => void undo()}
          className={PLAIN}
        >
          {tr('transfer.undo')}
        </button>
        <button
          type="button"
          data-testid="transfer-close"
          disabled={undoing}
          onClick={close}
          className={PRIMARY_BUTTON}
        >
          {rightLabel('transfer.close')}
        </button>
      </>,
    )
  }

  const failed = (): React.JSX.Element =>
    frame(
      <div className="flex flex-col gap-3.5">
        <p data-testid="transfer-failed-tracks" className="text-xl tabular-nums">
          {state.landed > 0
            ? tr('transfer.done.tracks', { count: state.landed, program: LIBRARY_NAME[to] })
            : headline}
        </p>
        <p data-testid="transfer-failed-reason" role="alert" className="text-section text-danger">
          {failureText(state.reason ?? '', to, tr, state.landed)}
        </p>
        {undoError}
      </div>,
      <>
        {state.wrote && (
          <button
            type="button"
            data-testid="transfer-undo"
            disabled={undoing}
            onClick={() => void undo()}
            className={PLAIN}
          >
            {tr('transfer.undo')}
          </button>
        )}
        <button
          type="button"
          data-testid="transfer-close"
          disabled={undoing}
          onClick={close}
          className={PRIMARY_BUTTON}
        >
          {rightLabel('transfer.close')}
        </button>
      </>,
    )

  const choose = (): React.JSX.Element =>
    frame(
      <div data-testid="transfer-summary">
        {req && !plan && (loading || !error) && (
          <Loader2
            size={14}
            aria-label={tr('transfer.steps.reading', { program: LIBRARY_NAME[request.from] })}
            className="animate-spin text-fg-faint motion-reduce:animate-none"
          />
        )}
        {req && error && !loading && (
          <p className="text-section text-danger">{failureText(error, request.to, tr)}</p>
        )}
        {req && plan && (
          <div className={loading ? 'opacity-40' : undefined}>
            <Summary plan={plan} from={request.from} to={request.to} playlists={tree} />
          </div>
        )}
      </div>,
      <>
        <button type="button" data-testid="transfer-cancel" onClick={close} className={PLAIN}>
          {tr('transfer.cancel')}
        </button>
        <button
          type="button"
          data-testid="transfer-start"
          disabled={!plan || loading || (plan.counts.tracks === 0 && plan.counts.playlists === 0)}
          onClick={start}
          className={PRIMARY_BUTTON}
        >
          {rightLabel('transfer.start')}
        </button>
      </>,
    )

  const body =
    state.phase === 'idle'
      ? choose()
      : state.phase === 'done'
        ? done()
        : state.phase === 'failed'
          ? failed()
          : progress()

  return (
    <ModalShell
      onClose={close}
      backdropTestId="transfer-backdrop"
      dialogTestId="transfer-modal"
      labelledBy="transfer-title"
      className={`flex ${tree ? 'h-[62vh] w-[760px]' : 'h-[280px] w-[440px]'} max-w-[94vw] flex-col rounded-2xl bg-[var(--color-panel)]`}
    >
      {/* The window has no padding of its own: the tree and its column bring theirs. */}
      <div className="px-6 pt-6">
        <ModalHeader
          id="transfer-title"
          title={tr('transfer.title', { program: LIBRARY_NAME[to] })}
          flush
        >
          <ModalCloseButton testid="transfer-dismiss" onClose={close} />
        </ModalHeader>
      </div>
      {tree && (state.phase === 'idle' || startedHere) ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6 px-6 pt-4 pb-6">
          <div
            data-testid="transfer-tree"
            inert={state.phase !== 'idle'}
            className={`flex min-h-0 flex-col rounded-lg bg-[var(--color-field)] px-3 py-2 ${
              state.phase === 'idle' ? '' : 'opacity-60'
            }`}
          >
            <CheckTree
              nodes={nodes}
              checked={checked}
              onChange={setChecked}
              wholeId={ALL_TRACKS_ID}
            />
          </div>
          <div data-testid="transfer-column" className="flex min-h-0 flex-col">
            {body}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-6 pt-4 pb-6">{body}</div>
      )}
    </ModalShell>
  )
}
