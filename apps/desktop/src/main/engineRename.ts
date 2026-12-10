import log from 'electron-log/main'
import { whoHolds } from './fileHolders'
import { isFileInUseError, renameWithRetry } from './renameRetry'

// Windows says only EPERM when another handle holds m.db, and a DJ with Engine DJ
// uninstalled was told for days that Engine was open. The log names who held it. Asking
// starts PowerShell and compiles a few lines of C#, seconds of work: it runs after the
// failure is already reported and outside the write lock, at most once every ten minutes
// for each m.db, since a queue retries the write while it waits. The temp is asked about
// too: Windows refuses the rename when either side is held, and an antivirus scans the
// file Surco has just written, not m.db.
const ASK_AGAIN_AFTER_MS = 10 * 60_000
const askedAt = new Map<string, number>()

export async function renameEngineDatabase(tmp: string, dbPath: string): Promise<void> {
  try {
    await renameWithRetry(tmp, dbPath)
  } catch (err) {
    const asked = askedAt.get(dbPath) ?? Number.NEGATIVE_INFINITY
    if (isFileInUseError(err) && Date.now() - asked >= ASK_AGAIN_AFTER_MS) {
      askedAt.set(dbPath, Date.now())
      void Promise.all([whoHolds(dbPath), whoHolds(tmp)]).then(([db, temp]) => {
        if (db !== null)
          log.warn(`Engine DJ library ${dbPath} held by: ${db}; its temp by: ${temp}`)
      })
    }
    throw err
  }
}
