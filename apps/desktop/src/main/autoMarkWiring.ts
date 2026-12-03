import log from 'electron-log/main'
import type { DjProgram } from '../shared/djProgram'
import { type AutoMarkDeps, forgetWhileOff, markPending, settleMarks } from './autoMarkNew'
import type { QueueApply } from './rekordboxQueue'
import type { ReplacedStore } from './replacedStore'
import type { FlushOutcome } from './verifyRegistry'

export interface AutoMarker {
  mark(program: DjProgram): Promise<void>
  afterFlush(added: FlushOutcome['added']): Promise<void>
  settled(program: DjProgram, result: QueueApply | 'threw'): Promise<void>
  discarded(program: DjProgram, opIds: string[]): void
  waiting(program: DjProgram): boolean
}

export function createAutoMarker(
  deps: AutoMarkDeps & {
    review: Pick<ReplacedStore, 'markedFor'>
    // The window keeps To review until told it changed.
    listed: () => void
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
      try {
        for (const [program, paths] of programs)
          pending.add(paths.map((path) => ({ path, program, addedAt: now() })))
      } catch (err) {
        log.warn(`auto mark could not keep the new tracks waiting: ${String(err)}`)
        return
      }
      // The watch only sees a program close while it runs, and the track may wait for the DJ
      // to analyse it there.
      for (const [program] of programs) deps.poke(program)
      await Promise.all(programs.map(([program]) => mark(program)))
    },
    async settled(program, result) {
      if (result === 'threw' || result.status !== 'applied') return
      try {
        if (settleMarks(program, result.outcomes, { pending, review: deps.review })) deps.listed()
      } catch (err) {
        log.warn(`auto mark could not settle in ${program}: ${String(err)}`)
      }
      const waiting = new Set(pending.of(program).flatMap((m) => (m.opId ? [] : [m.path])))
      if (result.written.some((w) => waiting.has(w.path))) await mark(program)
    },
    // Discarding the queue throws Surco's marks away with it: the track is not marked again.
    discarded(program, opIds) {
      try {
        for (const id of opIds) {
          const mark = pending.byOp(id)
          if (mark?.program === program) pending.remove(mark.path, program)
        }
      } catch (err) {
        log.warn(`auto mark could not forget the discarded marks in ${program}: ${String(err)}`)
      }
    },
    waiting(program) {
      // The setting may be turned off on another Mac, through synced settings, without the
      // save that clears the list here.
      if (!deps.enabled()) {
        try {
          forgetWhileOff(program, deps)
        } catch (err) {
          log.warn(`auto mark could not forget the waiting tracks: ${String(err)}`)
        }
      }
      return pending.of(program).length > 0
    },
  }
}
