import log from 'electron-log/main'
import { whoHolds } from './fileHolders'
import { isFileInUseError, renameWithRetry } from './renameRetry'

// Windows says only EPERM when another handle holds m.db, and a DJ with Engine DJ
// uninstalled was told for days that Engine was open. The log names who held it, once per
// holder, since a queue retries the write while it waits.
let lastHolders = ''

export async function renameEngineDatabase(tmp: string, dbPath: string): Promise<void> {
  try {
    await renameWithRetry(tmp, dbPath)
  } catch (err) {
    if (isFileInUseError(err)) {
      const holders = await whoHolds(dbPath)
      if (holders !== null && holders !== lastHolders)
        log.warn(`Engine DJ library ${dbPath} held by: ${holders}`)
      lastHolders = holders ?? ''
    }
    throw err
  }
}
