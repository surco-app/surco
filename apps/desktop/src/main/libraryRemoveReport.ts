import type { LibraryRemoveOutcome } from '../shared/types'

// What a writer did with one file, plus the reason it gave when it refused. The reason is what
// lets the shared flush tell "the app is open" from "the backup failed" or "two entries match".
// `wrote` is false for a file the library had but where nothing needed changing.
export interface LibraryRemoveReport {
  outcome: LibraryRemoveOutcome
  reason?: string
  wrote?: boolean
}
