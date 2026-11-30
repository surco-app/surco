import log from 'electron-log/main'
import { type DjProgram, isWritable, type WritableProgram } from '../shared/djProgram'
import type { Verification } from '../shared/verification'
import type { QueueApply } from './rekordboxQueue'

// The originals a conversion kept only because an open program had not followed it yet: its
// repoint waits in the program's queue until the program closes. The owner's rule (31/10) is
// that a converted original goes once no program remains on it, so each one is retired when
// the last program it waited on has applied its queue and nothing is still on the file. Kept
// for the session only: after a restart the original stays for the DJ to clean up.
export function createHeldOriginals(deps: {
  // The programs that would keep the original with every program closed: one that never
  // follows (sync off, Serato) keeps it for good, and then nothing here waits for it.
  keepingWhenClosed: (from: string, to: string) => Promise<DjProgram[]>
  // The programs still on the original, every synced one counted as if it were open.
  keeping: (from: string, to: string) => Promise<DjProgram[]>
  // Whether the conversion checked out tells how the original goes: for good under «Nunca»
  // only when it did, to Copias otherwise, as an immediate retire after a failed check.
  retire: (from: string, to: string, checkedOut: boolean) => Promise<void>
  retired: (from: string, to: string) => void
  // The verdict of the conversion from `from` to `to`, when it is known.
  verdict?: (from: string, to: string) => Verification['status'] | undefined
}) {
  const held = new Map<string, { to: string; waiting: Set<WritableProgram> }>()
  return {
    async consider(from: string, to: string, programs: DjProgram[]): Promise<void> {
      const waiting = programs.filter((p): p is WritableProgram => isWritable(p))
      if (waiting.length === 0) return
      // Registered before the libraries are read: a program that applies its queue meanwhile
      // finds the original waiting on it, where once it found nothing and the original stayed
      // all session. An apply that lands first retires nothing a program keeps for good, since
      // the check it runs then counts those programs too.
      const entry = { to, waiting: new Set(waiting) }
      held.set(from, entry)
      const forGood = await deps.keepingWhenClosed(from, to).catch(() => ['unreadable'])
      if (forGood.length > 0 && held.get(from) === entry) held.delete(from)
    },
    async applied(program: WritableProgram, result: QueueApply | 'threw'): Promise<void> {
      if (result === 'threw' || result.status !== 'applied') return
      for (const [from, entry] of [...held]) {
        if (!entry.waiting.delete(program) || entry.waiting.size > 0) continue
        held.delete(from)
        const still = await deps.keeping(from, entry.to).catch(() => ['unreadable'])
        if (still.length > 0) {
          log.info(`retire: kept ${from}: ${still.join(', ')} still play it`)
          continue
        }
        try {
          await deps.retire(from, entry.to, deps.verdict?.(from, entry.to) === 'ok')
          deps.retired(from, entry.to)
        } catch (e) {
          log.warn('could not retire the original once its programs followed', from, e)
        }
      }
    },
  }
}
