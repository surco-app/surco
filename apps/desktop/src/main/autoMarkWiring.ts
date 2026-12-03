import log from 'electron-log/main'
import type { DjProgram } from '../shared/djProgram'
import { type AutoMarkDeps, markPending, settleMarks } from './autoMarkNew'
import type { QueueApply } from './rekordboxQueue'
import type { ReplacedStore } from './replacedStore'
import type { FlushOutcome } from './verifyRegistry'

export interface AutoMarker {
  mark(program: DjProgram): Promise<void>
  afterFlush(added: FlushOutcome['added']): Promise<void>
  settled(program: DjProgram, result: QueueApply | 'threw'): Promise<void>
  waiting(program: DjProgram): boolean
}

export function createAutoMarker(
  deps: AutoMarkDeps & {
    review: Pick<ReplacedStore, 'markedFor'>
    poke: (program: DjProgram) => void
    now?: () => number
  },
): AutoMarker {
  const { pending } = deps
  const turns = new Map<DjProgram, Promise<void>>()
  // A flush and a queue settle can ask at once; run in turn, the second sees the op the first
  // queued and does not queue the track twice.
  const mark = (program: DjProgram): Promise<void> => {
    const turn = (turns.get(program) ?? Promise.resolve())
      .then(() => markPending(program, deps))
      .catch((err) => log.warn(`auto mark in ${program} failed: ${String(err)}`))
    turns.set(program, turn)
    return turn
  }
  return {
    mark,
    async afterFlush(added) {
      if (!deps.enabled()) return
      const now = deps.now ?? Date.now
      const programs = (Object.entries(added ?? {}) as [DjProgram, string[]][]).filter(
        ([, paths]) => paths.length > 0,
      )
      for (const [program, paths] of programs)
        pending.add(paths.map((path) => ({ path, program, addedAt: now() })))
      // The watch only sees a program close while it runs, and the track may wait for the DJ
      // to analyse it there.
      for (const [program] of programs) deps.poke(program)
      await Promise.all(programs.map(([program]) => mark(program)))
    },
    async settled(program, result) {
      if (result === 'threw' || result.status !== 'applied') return
      settleMarks(program, result.outcomes, { pending, review: deps.review })
      const waiting = new Set(pending.of(program).flatMap((m) => (m.opId ? [] : [m.path])))
      if (result.written.some((w) => waiting.has(w.path))) await mark(program)
    },
    waiting: (program) => pending.of(program).length > 0,
  }
}
