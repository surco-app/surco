import { existsSync, readFileSync } from 'node:fs'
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
