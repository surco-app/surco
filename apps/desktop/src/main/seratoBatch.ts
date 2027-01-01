import log from 'electron-log/main'
import type { BrokenStore } from '../shared/recovery'
import { askDrives, type DriveProbe, trackPaths } from './macDrive'
import { type BatchResult, type OpOutcome, opRank, type QueueOp } from './rekordboxQueueOps'
import {
  applySeratoEdit,
  applySeratoTags,
  applySeratoTrack,
  SERATO_BREAKS_LEFT_OUT,
} from './seratoCrateEdits'
import { applySeratoCuesBatch } from './seratoCuesWrite'
import { commitSeratoDraft, createSeratoDraft, type SeratoCommitDeps } from './seratoLibraryWrite'

const OPS_PER_PAUSE = 100
const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

export async function applySeratoLibraryOps(
  ops: QueueOp[],
  deps: SeratoCommitDeps & {
    ensureClosed: () => Promise<boolean>
    stillQueued?: (id: string) => boolean
    pause?: () => Promise<void>
    // Where the Mac mounts drives, for a drive with no Serato library yet.
    volumes: string
    probe?: DriveProbe
  },
): Promise<BatchResult> {
  if (!(await deps.ensureClosed())) return { ok: false, reason: 'cancelled' }
  const draft = createSeratoDraft()
  const roots = deps.roots()
  await askDrives(trackPaths(ops), deps.volumes, roots, draft, deps.probe)
  const outcomes = new Map<string, OpOutcome>()
  const now = new Date()
  const rank = (op: QueueOp): number => (op.kind === 'edit' ? -1 : opRank(op))
  let breaksLeftOut = 0
  // The draft lives in memory and the commit refuses a file changed on disk meanwhile, so the
  // rest of the app runs between groups of ops: a batch of thousands held Surco still.
  for (const [i, op] of [...ops].sort((a, b) => rank(a) - rank(b)).entries()) {
    if (i > 0 && i % OPS_PER_PAUSE === 0) await (deps.pause ?? nextTurn)()
    if (deps.stillQueued && !deps.stillQueued(op.id))
      outcomes.set(op.id, { id: op.id, applied: false, reason: 'cancelled', notices: [] })
    else if (op.kind === 'edit') {
      const { breaksLeftOut: leftOut, ...outcome } = applySeratoEdit(draft, op, roots)
      if (leftOut) breaksLeftOut++
      outcomes.set(op.id, outcome)
    } else if (op.kind === 'track')
      outcomes.set(op.id, applySeratoTrack(draft, op, roots, now, deps.volumes))
    else if (op.kind === 'tags') outcomes.set(op.id, applySeratoTags(draft, op, roots))
    else outcomes.set(op.id, { id: op.id, applied: false, reason: 'write-failed', notices: [] })
  }
  const broke: BrokenStore[] = []
  const written = await commitSeratoDraft(draft, { ...deps, onBroken: (b) => broke.push(b) })
  if (written !== 'written' && written !== 'nothing')
    return { ok: false, reason: written, ...(broke.length > 0 && { broke }) }
  for (let i = 0; i < breaksLeftOut; i++) log.warn(SERATO_BREAKS_LEFT_OUT)
  return {
    ok: true,
    wrote: written === 'written',
    outcomes: ops.map((op) => outcomes.get(op.id) as OpOutcome),
  }
}

export async function applySeratoBatch(
  ops: QueueOp[],
  deps: SeratoCommitDeps & Parameters<typeof applySeratoCuesBatch>[1] & { volumes: string },
): Promise<BatchResult> {
  const library = ops.filter((op) => op.kind !== 'cues')
  const cues = ops.filter((op) => op.kind === 'cues')
  let first: BatchResult = { ok: true, wrote: false, outcomes: [] }
  if (cues.length > 0) first = await applySeratoCuesBatch(cues, deps)
  if (!first.ok || library.length === 0) return first
  const second = await applySeratoLibraryOps(library, deps)
  if (!second.ok) return second
  return {
    ok: true,
    wrote: first.wrote || second.wrote,
    outcomes: [...first.outcomes, ...second.outcomes],
  }
}
