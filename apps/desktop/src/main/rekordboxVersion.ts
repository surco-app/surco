import type Database from 'better-sqlite3-multiple-ciphers'

type Db = InstanceType<typeof Database>

// Only rekordbox 7 was seen taking an analysis it did not write; LangPath is the one row of
// agentRegistry read here, since the table also holds the account's credentials. Only the macOS
// form of LangPath was measured; the Windows one has not been, so on Windows this is false and
// nothing is written until it is.
export function isRekordbox7(db: Db): boolean {
  try {
    const row = db
      .prepare(`SELECT str_1 FROM agentRegistry WHERE registry_id = 'LangPath'`)
      .get() as { str_1: string | null } | undefined
    return typeof row?.str_1 === 'string' && row.str_1.includes('/rekordbox 7/')
  } catch {
    return false
  }
}
