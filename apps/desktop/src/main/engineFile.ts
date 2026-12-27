import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import Database from 'better-sqlite3-multiple-ciphers'

const WAL_HEADER = 2
const ROLLBACK_HEADER = 1

export function openEngineFile(file: string): Database.Database {
  if (existsSync(`${file}-wal`)) return new Database(file, { readonly: true, fileMustExist: true })
  const bytes = readFileSync(file)
  if (bytes[18] !== WAL_HEADER || bytes[19] !== WAL_HEADER)
    return new Database(file, { readonly: true, fileMustExist: true })
  bytes[18] = ROLLBACK_HEADER
  bytes[19] = ROLLBACK_HEADER
  return new Database(bytes, { readonly: true })
}

const CHANGE_COUNTER_AT = 24
// Copied again for every read, so a library too big for that to be quick is read in place.
const LARGEST_COPY = 256 * 1024 ** 2

function changeCounter(file: string): Buffer {
  const counter = Buffer.alloc(4)
  const handle = openSync(file, 'r')
  try {
    readSync(handle, counter, 0, 4, CHANGE_COUNTER_AT)
  } finally {
    closeSync(handle)
  }
  return counter
}

const journalHolds = (file: string): boolean =>
  (statSync(`${file}-journal`, { throwIfNoEntry: false })?.size ?? 0) > 0

// Windows refuses to replace m.db while a read has it open, and a read of a big library takes
// seconds: there it is read from a copy in memory, which lets go of the file at once. null when
// a copy would not do: changes still in a journal, or made while it was being copied, are only
// read whole through SQLite. Never elsewhere: closing a file drops the locks SQLite holds on it
// in the rest of the process, and nothing there needs it let go of.
export function openEngineCopy(file: string): Database.Database | null {
  if (process.platform !== 'win32') return null
  const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0
  if (size === 0 || size > LARGEST_COPY) return null
  // Read before looking at the journal: a change under way writes its journal first, so either
  // the journal or the count gives it away.
  const before = changeCounter(file)
  if (journalHolds(file)) return null
  const bytes = readFileSync(file)
  if (bytes[18] !== ROLLBACK_HEADER || bytes[19] !== ROLLBACK_HEADER) return null
  const copied = bytes.subarray(CHANGE_COUNTER_AT, CHANGE_COUNTER_AT + 4)
  if (journalHolds(file) || !before.equals(copied) || !before.equals(changeCounter(file)))
    return null
  return new Database(bytes, { readonly: true })
}

// The first three are Windows' own answer, the others what SQLite makes of it.
const BEING_REPLACED = /^(EPERM|EBUSY|EACCES|SQLITE_CANTOPEN|SQLITE_BUSY)/
const TRY_AGAIN_MS = [20, 50, 100, 200]

// Windows also refuses to open m.db for the instant a save is putting the new one in its place.
// Synchronous, for the thread that reads the library, which has nothing else to do meanwhile.
export function pastTheSwap<T>(open: () => T): T {
  for (const wait of TRY_AGAIN_MS) {
    try {
      return open()
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException
      if (process.platform !== 'win32' || !BEING_REPLACED.test(code ?? '')) throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait)
    }
  }
  return open()
}
