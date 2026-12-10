import log from 'electron-log/main'
import { whoHolds } from './fileHolders'
import { isFileInUseError, renameWithRetry } from './renameRetry'

// Windows says only EPERM when another handle holds m.db, and a DJ with Engine DJ
// uninstalled was told for days that Engine was open. The log names who held it. Asking
// starts PowerShell and compiles a few lines of C#, seconds of work: it runs after the
// failure is already reported and outside the write lock, at most once every ten minutes,
// since a queue retries the write while it waits.
const ASK_AGAIN_AFTER_MS = 10 * 60_000
let askedAt = Number.NEGATIVE_INFINITY

export async function renameEngineDatabase(tmp: string, dbPath: string): Promise<void> {
  try {
    await renameWithRetry(tmp, dbPath)
  } catch (err) {
    if (isFileInUseError(err) && Date.now() - askedAt >= ASK_AGAIN_AFTER_MS) {
      askedAt = Date.now()
      void whoHolds(dbPath).then((holders) => {
        if (holders !== null) log.warn(`Engine DJ library ${dbPath} held by: ${holders}`)
      })
    }
    throw err
  }
}
