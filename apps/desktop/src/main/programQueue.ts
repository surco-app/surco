import { DJ_CUE_QUEUE_APPLIED } from '../shared/djApi'
import { type CueProgram, isWritable, type LibraryProgram } from '../shared/djProgram'
import type { CopyReason } from '../shared/types'
import type { VerifyProgram } from '../shared/verification'
import type { RekordboxRepoint } from './rekordboxBatch'
import {
  createRekordboxQueue,
  type QueueApply,
  type QueueDeps,
  type QueuedRepoint,
  type RekordboxQueue,
} from './rekordboxQueue'
import { appliedNotice } from './rekordboxQueueIpc'
import type { QueueOp } from './rekordboxQueueOps'
import { stillWaiting, watchRekordboxQueue } from './rekordboxQueueWatch'

type Serial = <T>(task: () => Promise<T>) => Promise<T>

export interface ProgramQueueSpec<
  R extends QueuedRepoint = RekordboxRepoint,
  P extends CueProgram = CueProgram,
> {
  program: P
  queue: QueueDeps<R>
  alwaysWatch?: () => boolean
  onClosed?: () => void
  onStillClosed?: () => void
}

export interface ProgramQueueDeps {
  broadcast: (channel: string, payload: unknown) => void
  settled: (program: VerifyProgram, result: QueueApply | 'threw') => void
  discarded?: (program: CueProgram, ops: QueueOp[]) => void
  dropped?: (program: CueProgram, op: QueueOp) => void
  moments: { begin: (reason: CopyReason, programs?: readonly LibraryProgram[]) => void }
  serial: Serial
  processes: Record<CueProgram, { isRunning: () => Promise<boolean> }>
}

export interface ProgramQueue<
  R extends QueuedRepoint = RekordboxRepoint,
  P extends CueProgram = CueProgram,
> {
  program: P
  queue: RekordboxQueue<R>
  watch: { poke: () => void; stop: () => void }
  applyQuietly: (serial?: Serial) => void
  applyNow: (serial?: Serial) => Promise<QueueApply | 'threw'>
  // Done once every apply started so far has ended, written, refused or thrown. Starts none.
  settle: () => Promise<void>
  announceApplied: (result: QueueApply) => void
  // While held, applies write under the moment the holder opened instead of each opening its own.
  hold: (on: boolean) => void
}

export function createProgramQueue<
  R extends QueuedRepoint = RekordboxRepoint,
  P extends CueProgram = CueProgram,
>(spec: ProgramQueueSpec<R, P>, deps: ProgramQueueDeps): ProgramQueue<R, P> {
  const { program } = spec
  const collection = spec.queue.collection
  const queue = createRekordboxQueue<R>({
    ...spec.queue,
    onDiscard: (repoints, ops) => {
      spec.queue.onDiscard?.(repoints, ops)
      deps.discarded?.(program, ops)
    },
    onDrop: (op) => deps.dropped?.(program, op),
  })
  const settled = (result: QueueApply | 'threw'): void => {
    if (isWritable(program) || program === 'serato') deps.settled(program, result)
  }
  const announceApplied = (result: QueueApply): void => {
    const written = result.status === 'refused' && result.applied && appliedNotice(result.applied)
    if (written) deps.broadcast(DJ_CUE_QUEUE_APPLIED, { program, value: written })
    const notice = appliedNotice(result)
    if (notice) deps.broadcast(DJ_CUE_QUEUE_APPLIED, { program, value: notice })
    settled(result)
  }
  // Its own moment, opened inside the serial turn, so the write gets a dated copy of the
  // collection from just before it rather than reusing one taken long ago.
  let held = false
  const applyInMoment = (ensureClosed: () => Promise<boolean>): Promise<QueueApply> => {
    if (!queue.isEmpty() && !held) deps.moments.begin('queue', [program])
    return queue.apply(ensureClosed)
  }
  // Every apply going on, whoever started it: a cue save is checked on the track only once
  // they have ended, and the one the watcher starts when the program closes writes the same
  // queue as the one a save asks for.
  let attempts: Promise<void> = Promise.resolve()
  const tracked = <T>(attempt: Promise<T>): Promise<T> => {
    const ended = attempt.then(
      () => {},
      () => {},
    )
    attempts = attempts.then(() => ended)
    return attempt
  }
  const watch = watchRekordboxQueue({
    queue: {
      isEmpty: () => queue.isEmpty(),
      apply: (ensureClosed) => tracked(deps.serial(() => applyInMoment(ensureClosed))),
    },
    collection,
    isRunning: deps.processes[program].isRunning,
    onApplied: announceApplied,
    alwaysWatch: spec.alwaysWatch,
    onClosed: spec.onClosed,
    onStillClosed: spec.onStillClosed,
  })
  const attemptNow = (serial: Serial): Promise<QueueApply | 'threw'> => {
    if (!collection()) {
      watch.poke()
      return Promise.resolve(
        queue.isEmpty() ? { status: 'empty' } : { status: 'refused', reason: 'unreadable' },
      )
    }
    return serial(() =>
      applyInMoment(async () => !(await deps.processes[program].isRunning())),
    ).then(
      (result) => {
        announceApplied(result)
        if (stillWaiting(result)) watch.poke()
        return result
      },
      () => {
        settled('threw')
        return 'threw' as const
      },
    )
  }
  const applyNow = (serial = deps.serial): Promise<QueueApply | 'threw'> =>
    tracked(attemptNow(serial))
  const applyQuietly = (serial = deps.serial): void => {
    void applyNow(serial)
  }
  return {
    program,
    queue,
    watch,
    applyQuietly,
    applyNow,
    settle: () => attempts,
    announceApplied,
    hold: (on) => {
      held = on
    },
  }
}
