// Windows refuses to rename over m.db while any handle has it open, Surco's own included, so
// there the swap waits for the reads under way and the ones that come meanwhile wait for the
// swap. Elsewhere the file is replaced under an open reader, and nobody waits.
//
// A read stuck on a drive that went away must not keep every later write waiting: past this
// the swap is tried anyway, and fails as it would have.
export const READS_WAIT_MS = 30_000

// Most reads copy the library into memory and let go of it (engineFile.ts), and one counts
// from when it is asked for, even while its thread is busy with another program's: a save
// gives them only this at first, and waits for them in full when m.db turns out to be held.
export const READS_BRIEF_WAIT_MS = 500

const reads = new Set<Promise<unknown>>()
const swaps = new Set<Promise<unknown>>()

function tracked<T>(running: Set<Promise<unknown>>, task: Promise<T>): Promise<T> {
  const settled = task.then(
    () => {},
    () => {},
  )
  running.add(settled)
  void settled.then(() => running.delete(settled))
  return task
}

export async function engineReading<T>(read: () => Promise<T>): Promise<T> {
  while (swaps.size > 0) await Promise.all(swaps)
  return tracked(reads, read())
}

export const engineReadUnderWay = (): boolean => reads.size > 0

async function readsOver(waitMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, waitMs)
  })
  await Promise.race([Promise.all(reads), deadline])
  clearTimeout(timer)
}

// `stillClosed` throws when Engine DJ was opened during the wait, whose changes the swap would
// throw away; the caller has just checked when there is nothing to wait for.
export function whileNobodyReadsEngine<T>(
  swap: () => Promise<T>,
  stillClosed: () => Promise<void> = async () => {},
  waitMs = READS_WAIT_MS,
): Promise<T> {
  if (process.platform !== 'win32') return swap()
  return tracked(swaps, reads.size > 0 ? readsOver(waitMs).then(stillClosed).then(swap) : swap())
}
