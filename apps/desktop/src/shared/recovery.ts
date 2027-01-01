import type { DjProgram } from './djProgram'

// The parts of a library that a program keeps apart, each with its own copies.
export type LibraryStore = 'library' | 'database' | 'lists'

// One file, or one folder whole, that a write left neither saved nor undone, with whole paths: the
// copy is the one of that very write, since others may have been made after it.
export interface BrokenFile {
  path: string
  // None when it was not there before, so it only has to go.
  copy: string | null
  folder?: true
  // How that write left each file it got to, null when the disk did not answer. Whoever finds them
  // otherwise knows that somebody has put them right since.
  left: Record<string, string | null>
}

export interface BrokenStore {
  store: LibraryStore
  files: BrokenFile[]
  // Nobody kept what broke, nor whether it was this part, as in a hold of Surco 1.62.
  unknown?: true
}

export const storesOf = (program: DjProgram): LibraryStore[] =>
  program === 'virtualdj' ? ['database', 'lists'] : ['library']

// What to say broke when nobody kept it.
export const unknownStores = (program: DjProgram): BrokenStore[] =>
  storesOf(program).map((store) => ({ store, files: [], unknown: true }))

// A library on hold. Once nothing waits for it there is nothing to apply, only the hold to end.
export interface Hold {
  broke: BrokenStore[]
  waits: boolean
}
