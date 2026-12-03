import log from 'electron-log/main'
import type { DjProgram } from '../shared/djProgram'
import { PROGRAM_CAN } from '../shared/djProgram'
import type { QueueStore } from './rekordboxQueue'

export interface PendingMark {
  path: string
  program: DjProgram
  addedAt: number
  opId?: string
}

export interface AutoMarkPending {
  all(): PendingMark[]
  of(program: DjProgram): PendingMark[]
  add(marks: Omit<PendingMark, 'opId'>[]): void
  queued(path: string, program: DjProgram, opId: string): void
  release(path: string, program: DjProgram): void
  byOp(opId: string): PendingMark | undefined
  remove(path: string, program: DjProgram): void
  clearWaiting(): void
}

function isPendingMark(value: unknown): value is PendingMark {
  if (typeof value !== 'object' || value === null) return false
  const m = value as Record<string, unknown>
  return (
    typeof m.path === 'string' &&
    typeof m.program === 'string' &&
    Object.hasOwn(PROGRAM_CAN, m.program) &&
    typeof m.addedAt === 'number' &&
    (m.opId === undefined || typeof m.opId === 'string')
  )
}

export function createAutoMarkPending(store: QueueStore): AutoMarkPending {
  let entries: PendingMark[] = []
  try {
    const text = store.read()
    if (text) entries = (JSON.parse(text) as { entries: unknown[] }).entries.filter(isPendingMark)
  } catch (err) {
    log.warn(`auto mark pending list unreadable, starting empty: ${String(err)}`)
    entries = []
  }
  const save = () => store.write(JSON.stringify({ version: 1, entries }))
  const same = (m: PendingMark, path: string, program: DjProgram) =>
    m.path === path && m.program === program
  return {
    all: () => entries,
    of: (program) => entries.filter((m) => m.program === program),
    add(marks) {
      for (const mark of marks) {
        if (!entries.some((m) => same(m, mark.path, mark.program))) entries = [...entries, mark]
      }
      save()
    },
    queued(path, program, opId) {
      entries = entries.map((m) => (same(m, path, program) ? { ...m, opId } : m))
      save()
    },
    release(path, program) {
      entries = entries.map((m) => {
        if (!same(m, path, program)) return m
        const { opId: _, ...waiting } = m
        return waiting
      })
      save()
    },
    byOp: (opId) => entries.find((m) => m.opId === opId),
    remove(path, program) {
      entries = entries.filter((m) => !same(m, path, program))
      save()
    },
    clearWaiting() {
      entries = entries.filter((m) => m.opId)
      save()
    },
  }
}
