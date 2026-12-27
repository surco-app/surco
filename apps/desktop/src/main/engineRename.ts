import { statSync } from 'node:fs'
import log from 'electron-log/main'
import { errorWithKey } from '../shared/errorKeys'
import { engineReadUnderWay, READS_BRIEF_WAIT_MS, whileNobodyReadsEngine } from './engineReadGate'
import { whoHolds } from './fileHolders'
import { isFileInUseError, renameWithRetry } from './renameRetry'

// Windows says only EPERM when another handle holds m.db, and a DJ with Engine DJ
// uninstalled was told for days that Engine was open. The log names who held it. Asking
// starts PowerShell and compiles a few lines of C#, seconds of work, so it runs at most
// once every ten minutes for each m.db, since a queue retries the write while it waits.
// The temp is asked about too: Windows refuses the rename when either side is held, and
// an antivirus scans the file Surco has just written, not m.db. The failure waits for the
// answer, because every caller deletes the temp as soon as it gets the error, and a temp
// already gone is held by «nobody». Every other Engine write waits behind it in the
// library's queue, so it waits five seconds at most, enough for PowerShell to compile;
// an answer that comes later is still logged, marked as late, since by then the temp is
// gone and its «nobody» says nothing.
const ASK_AGAIN_AFTER_MS = 10 * 60_000
const ANSWER_WITHIN_MS = 5_000
const askedAt = new Map<string, number>()

function versionOf(path: string): string | null {
  const found = statSync(path, { throwIfNoEntry: false })
  return found ? `${found.mtimeMs}:${found.size}` : null
}

export async function renameEngineDatabase(
  tmp: string,
  dbPath: string,
  stillClosed: () => Promise<void>,
): Promise<void> {
  // Engine opened, changed and closed within the wait passes `stillClosed`, and the temp was
  // made from the library as it was before.
  const asItWas = versionOf(dbPath)
  const swap = () => renameWithRetry(tmp, dbPath)
  const unchanged = async () => {
    await stillClosed()
    if (versionOf(dbPath) !== asItWas) throw errorWithKey('engineDjOpen')
  }
  try {
    await whileNobodyReadsEngine(swap, unchanged, READS_BRIEF_WAIT_MS).catch((err) => {
      if (!isFileInUseError(err) || !engineReadUnderWay()) throw err
      return whileNobodyReadsEngine(swap, unchanged)
    })
  } catch (err) {
    const asked = askedAt.get(dbPath) ?? Number.NEGATIVE_INFINITY
    if (isFileInUseError(err) && Date.now() - asked >= ASK_AGAIN_AFTER_MS) {
      askedAt.set(dbPath, Date.now())
      let late = false
      const asking = whoHolds(dbPath, tmp).then((holders) => {
        if (holders === null) return
        const after = late ? ' (answered late: the temp was already deleted)' : ''
        log.warn(`Engine DJ library ${dbPath} held, ${holders}${after}`)
      })
      let timer: ReturnType<typeof setTimeout> | undefined
      const deadline = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          late = true
          resolve()
        }, ANSWER_WITHIN_MS)
      })
      await Promise.race([asking, deadline])
      clearTimeout(timer)
    }
    throw err
  }
}
