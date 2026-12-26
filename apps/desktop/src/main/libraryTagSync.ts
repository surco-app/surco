import type { ReachProgram } from '../shared/djProgram'
import { programsInOrder } from '../shared/djProgram'
import type { LibraryTagSync, LibraryTagSyncReport } from '../shared/types'
import type { FlushResult } from './libraryRepointFlush'

const LIBRARY_ORDER = programsInOrder(['traktor', 'rekordbox', 'engine', 'serato', 'virtualdj'])

export interface LibraryTagFlushers extends Record<ReachProgram, () => Promise<LibraryTagSync>> {
  warn: (library: string, error: unknown) => void
  begin?: () => void
}

export function tagSyncOf(result: FlushResult, runningReason: string): LibraryTagSync {
  if (result.blocked === runningReason) return { outcome: 'open' }
  if (result.blocked === 'collection-missing') return { outcome: 'missing' }
  if (result.blocked) return { outcome: 'failed' }
  const left = result.skipped.filter((s) => s.reason === 'changed').length
  return landedOf(result.written, left + (result.keptInPart ?? 0))
}

export function landedOf(count: number, left = 0): LibraryTagSync {
  const kept = left > 0 ? { kept: left } : {}
  return count > 0 ? { outcome: 'updated', count, ...kept } : { outcome: 'nothing', ...kept }
}

let flushChain: Promise<unknown> = Promise.resolve()
let beforeFlush: (() => Promise<unknown>) | undefined

export function beforeEachLibraryFlush(run: () => Promise<unknown>): () => void {
  beforeFlush = run
  return () => {
    beforeFlush = undefined
  }
}

// One library write at a time across the app: a conversion run's flush and a review's
// sync touch the same databases, and Engine's m.db is rewritten outside engineLibrary's
// own queue, under the same temp names.
export function serialLibraryFlush<T>(task: () => Promise<T>): Promise<T> {
  const before = beforeFlush
  const turn = before ? () => before().then(task, task) : task
  const run = flushChain.then(turn, turn)
  flushChain = run.catch(() => undefined)
  return run
}

// The libraries are independent and the files are already correct by now, so one throwing
// (a failed Activity row, an SQL error mid-write) must neither skip the next nor reject
// back to the renderer. Each library's outcome goes back instead, failure included.
export function syncLibraryTags(flushers: LibraryTagFlushers): Promise<LibraryTagSyncReport> {
  return serialLibraryFlush(async () => {
    flushers.begin?.()
    const report = {} as LibraryTagSyncReport
    for (const library of LIBRARY_ORDER) {
      try {
        report[library] = await flushers[library]()
      } catch (error) {
        flushers.warn(library, error)
        report[library] = { outcome: 'failed' }
      }
    }
    return report
  })
}
