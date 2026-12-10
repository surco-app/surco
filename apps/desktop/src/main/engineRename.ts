import log from 'electron-log/main'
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
// library's queue, so it waits five seconds at most, enough for PowerShell to compile.
const ASK_AGAIN_AFTER_MS = 10 * 60_000
const ANSWER_WITHIN_MS = 5_000
const askedAt = new Map<string, number>()

export async function renameEngineDatabase(tmp: string, dbPath: string): Promise<void> {
  try {
    await renameWithRetry(tmp, dbPath)
  } catch (err) {
    const asked = askedAt.get(dbPath) ?? Number.NEGATIVE_INFINITY
    if (isFileInUseError(err) && Date.now() - asked >= ASK_AGAIN_AFTER_MS) {
      askedAt.set(dbPath, Date.now())
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ANSWER_WITHIN_MS)
      })
      const answer = await Promise.race([Promise.all([whoHolds(dbPath), whoHolds(tmp)]), late])
      clearTimeout(timer)
      if (answer === null)
        log.warn(`Engine DJ library ${dbPath} held by: unknown, no answer in time`)
      else if (answer[0] !== null)
        log.warn(`Engine DJ library ${dbPath} held by: ${answer[0]}; its temp by: ${answer[1]}`)
    }
    throw err
  }
}
