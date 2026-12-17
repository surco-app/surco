import type { TFunction } from 'i18next'
import {
  ArrowRightLeft,
  Check,
  Circle,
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
import type { TransferPlan, TransferRequest } from '../../../shared/transferPlan'
import type { SourceNode } from '../../../shared/types'
import { baseName } from '../lib/baseName'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import {
  closeTransfer,
  type TransferStore,
  transferStore,
  useTransferState,
} from '../lib/transferStore'
import { CheckTree } from './CheckTree'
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

function failureText(reason: string, to: DjProgram, tr: TFunction): string {
  const program = LIBRARY_NAME[to]
  const [kind, of] = reason.split(':')
  if (kind === 'unmeasured-clock')
    return tr('transfer.failed.unmeasuredClock', {
      program: LIBRARY_NAME[of as DjProgram] ?? program,
    })
  switch (reason) {
    case 'busy':
      return tr('transfer.failed.busy')
    case 'discarded':
      return tr('transfer.failed.discarded')
    case 'unreadable':
    case 'destination-unreadable':
      return tr('transfer.failed.unreadable', { program })
    default:
      return tr('transfer.failed.other', { program })
  }
}

const LISTED = ['missing', 'unreadable', 'ambiguous', 'noGrid'] as const
const COUNTED = ['calls', 'slots'] as const

function Line({
  icon: Icon,
  tone,
  children,
}: {
  icon: LucideIcon
  tone: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <p className="flex items-center gap-2 text-section tabular-nums text-fg-muted">
      <Icon size={14} aria-hidden="true" className={`shrink-0 ${tone}`} />
      {children}
    </p>
  )
}

function Folded({
  summary,
  names,
  open = false,
}: {
  summary: string
  names: string[]
  open?: boolean
}): React.JSX.Element {
  return (
    <details open={open}>
      <summary className="cursor-pointer">{summary}</summary>
      <ul className="mt-1 pl-3.5">
        {names.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </details>
  )
}

function Summary({
  plan,
  to,
  playlists,
}: {
  plan: TransferPlan
  to: DjProgram
  playlists: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const program = LIBRARY_NAME[to]
  const { counts, warnings } = plan
  return (
    <>
      <div className="flex flex-col gap-2">
        <p role="status" className="text-xl tabular-nums">
          {tr('transfer.tracks', { count: counts.tracks })}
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
        {playlists && counts.playlists > 0 && (
          <Line icon={ListMusic} tone="text-fg-faint">
            {tr('transfer.playlists', { count: counts.playlists })}
          </Line>
        )}
      </div>
      <ul className="mt-4 flex flex-col gap-1.5 text-xs text-fg-faint">
        {LISTED.filter((kind) => warnings[kind].length > 0).map((kind) => (
          <li key={kind} data-testid={`transfer-warning-${kind}`}>
            <Folded
              summary={tr(`transfer.warnings.${kind}`, { count: warnings[kind].length, program })}
              names={warnings[kind].map(baseName)}
            />
          </li>
        ))}
        {COUNTED.filter((kind) => warnings[kind] > 0).map((kind) => (
          <li key={kind} data-testid={`transfer-warning-${kind}`}>
            {tr(`transfer.warnings.${kind}`, { count: warnings[kind], program })}
          </li>
        ))}
      </ul>
    </>
  )
}

const BUTTON = 'press rounded-md px-3 py-1.5 text-section disabled:opacity-40'
const PLAIN = `${BUTTON} hover:bg-[var(--color-hover)]`
const PRIMARY = `${BUTTON} bg-[var(--color-accent)] px-4 text-[var(--color-on-accent)]`

export function TransferModal({
  request,
  nodes,
  onClose,
  store = transferStore,
}: {
  request: TransferRequest
  nodes: SourceNode[]
  onClose: () => void
  store?: TransferStore
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const state = useTransferState((s) => s, store)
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
    store.dispatch({
      phase: 'reading',
      from: request.from,
      to: request.to,
      tracks: plan.counts.tracks,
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
    if ('kept' in r && r.kept) {
      store.dispatch({ phase: 'cancelled', kept: r.kept })
      return
    }
    store.dispatch({ phase: 'idle' })
    onClose()
  }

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

  const progress = (): React.JSX.Element => {
    const reading = state.phase === 'reading'
    const fromName = LIBRARY_NAME[from]
    const toName = LIBRARY_NAME[to]
    return frame(
      <div className="flex flex-col gap-3.5">
        <p className="text-xl tabular-nums">{tr('transfer.tracks', { count: state.tracks })}</p>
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
            : step(Circle, 'text-fg-faint', tr('transfer.steps.write', { program: toName }))}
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
          className={`${BUTTON} bg-[var(--color-hover)]`}
        >
          {tr('transfer.background')}
        </button>
      </>,
    )
  }

  const done = (): React.JSX.Element | null => {
    const d = state.done
    if (!d) return null
    const program = LIBRARY_NAME[d.to]
    const refused = [...d.refused.map(baseName), ...d.refusedPlaylists]
    return frame(
      <div className="flex flex-col gap-3.5">
        <p className="flex items-center gap-2.5 text-xl tabular-nums">
          <Check size={20} aria-hidden="true" className="shrink-0 text-good" />
          {tr('transfer.done.tracks', { count: d.tracks, program })}
        </p>
        {d.playlists > 0 && (
          <p className="text-section tabular-nums text-fg-muted">
            {tr('transfer.playlists', { count: d.playlists })}
          </p>
        )}
        {d.notFound.length > 0 && (
          <div className="text-xs text-fg-faint">
            <Folded
              open
              summary={tr('transfer.done.notFound', { count: d.notFound.length })}
              names={d.notFound.map(baseName)}
            />
          </div>
        )}
        {d.unreadable.length > 0 && (
          <div className="text-xs text-fg-faint">
            <Folded
              summary={tr('transfer.warnings.unreadable', { count: d.unreadable.length })}
              names={d.unreadable.map(baseName)}
            />
          </div>
        )}
        {refused.length > 0 && (
          <div className="text-xs text-fg-faint">
            <Folded
              summary={tr('transfer.done.refused', { count: refused.length, program })}
              names={refused}
            />
          </div>
        )}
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
          className={PRIMARY}
        >
          {tr('transfer.close')}
        </button>
      </>,
    )
  }

  const failed = (): React.JSX.Element =>
    frame(
      <div className="flex flex-col gap-3.5">
        <p className="text-xl tabular-nums">{tr('transfer.tracks', { count: state.tracks })}</p>
        <p role="alert" className="text-section text-danger">
          {failureText(state.reason ?? '', to, tr)}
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
          className={PRIMARY}
        >
          {tr('transfer.close')}
        </button>
      </>,
    )

  const cancelled = (): React.JSX.Element =>
    frame(
      <p role="status" className="text-section tabular-nums text-fg-muted">
        {tr('transfer.kept', { count: state.kept })}
      </p>,
      <button type="button" data-testid="transfer-close" onClick={close} className={PRIMARY}>
        {tr('transfer.close')}
      </button>,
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
            <Summary plan={plan} to={request.to} playlists={tree} />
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
          disabled={!plan || loading || plan.counts.tracks === 0}
          onClick={start}
          className={PRIMARY}
        >
          {tr('transfer.start')}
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
          : state.phase === 'cancelled'
            ? cancelled()
            : progress()

  return (
    <ModalShell
      onClose={close}
      backdropTestId="transfer-backdrop"
      dialogTestId="transfer-modal"
      labelledBy="transfer-title"
      className={`flex ${tree ? 'h-[62vh] w-[760px]' : 'h-[280px] w-[440px]'} max-w-[94vw] flex-col rounded-2xl bg-[var(--color-panel)]`}
    >
      <h2 id="transfer-title" className="flex items-center gap-2 px-4 pt-4 text-base">
        <ArrowRightLeft size={16} aria-hidden="true" />
        {tr('transfer.title', { program: LIBRARY_NAME[to] })}
      </h2>
      {tree && state.phase === 'idle' ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6 p-4">
          <div
            data-testid="transfer-tree"
            className="flex min-h-0 flex-col rounded-lg bg-[var(--color-field)] px-3 py-2"
          >
            <CheckTree
              nodes={nodes}
              checked={checked}
              onChange={setChecked}
              wholeId={ALL_TRACKS_ID}
            />
          </div>
          <div className="flex min-h-0 flex-col">{body}</div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-4 pt-5 pb-4">{body}</div>
      )}
    </ModalShell>
  )
}
