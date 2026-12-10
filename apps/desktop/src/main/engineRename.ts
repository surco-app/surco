import log from 'electron-log/main'
import { whoHolds } from './fileHolders'
import { isFileInUseError, renameWithRetry } from './renameRetry'

// Windows says only EPERM when another handle holds m.db, and a DJ with Engine DJ
// uninstalled was told for days that Engine was open. The log names who held it. Asking
// starts PowerShell and compiles a few lines of C#, seconds of work: it runs without the
// write waiting for it, at most once every ten minutes for each m.db, since a queue
// retries the write while it waits. The temp is asked about too, because Windows refuses
// the rename when either side is held and an antivirus scans the file just written.
const ASK_AGAIN_AFTER_MS = 10 * 60_000
const askedAt = new Map<string, number>()

// That DJ saw every write fail for twelve minutes on a 52 MB library on a pendrive.
// Giving up after renameWithRetry's three seconds made the queue write the whole library
// again into a new temp, which the antivirus scanned again, so the block never ended.
// The same temp keeps trying instead, inside the write lock, for as long as such a scan
// can take on a slow drive.
const KEEP_TRYING_MS = 30_000
const PAUSE_MS = 2_000

function askWhoHolds(tmp: string, dbPath: string): void {
  const asked = askedAt.get(dbPath) ?? Number.NEGATIVE_INFINITY
  if (Date.now() - asked < ASK_AGAIN_AFTER_MS) return
  askedAt.set(dbPath, Date.now())
  void Promise.all([whoHolds(dbPath), whoHolds(tmp)]).then(([db, temp]) => {
    if (db !== null) log.warn(`Engine DJ library ${dbPath} held by: ${db}; its temp by: ${temp}`)
  })
}

export async function renameEngineDatabase(
  tmp: string,
  dbPath: string,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<void> {
  const giveUpAt = Date.now() + KEEP_TRYING_MS
  for (let attempt = 0; ; attempt++) {
    try {
      return await renameWithRetry(tmp, dbPath)
    } catch (err) {
      if (!isFileInUseError(err)) throw err
      if (attempt === 0) askWhoHolds(tmp, dbPath)
      if (Date.now() >= giveUpAt) throw err
      await sleep(PAUSE_MS)
    }
  }
}
