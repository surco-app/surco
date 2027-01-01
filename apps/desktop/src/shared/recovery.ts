import type { DjProgram } from './djProgram'

// The parts of a library that a program keeps apart, each with its own copies.
export type LibraryStore = 'library' | 'database' | 'lists'

// What puts back a part of a library that a write left neither saved nor undone, with whole paths:
// the copy is the one of that very write, since others may have been made after it.
export type RecoveryStep =
  | { do: 'aside'; paths: [string, string] }
  | { do: 'file'; from: string; to: string }
  | { do: 'folder'; from: string; to: string }
  // Into a folder with more in it than what the write touched, which stays.
  | { do: 'inside'; from: string; to: string }
  | { do: 'remove'; paths: string[] }

export interface BrokenStore {
  store: LibraryStore
  // None when nobody knows whether this was the part that broke, as in a hold of Surco 1.62.
  steps: RecoveryStep[]
}

export const storesOf = (program: DjProgram): LibraryStore[] =>
  program === 'virtualdj' ? ['database', 'lists'] : ['library']
