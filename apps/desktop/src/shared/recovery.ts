import type { DjProgram } from './djProgram'

// The parts of a library that a program keeps apart, each with its own copies.
export type LibraryStore = 'library' | 'database' | 'lists'

// One file, or one folder whole, that writes left neither saved nor undone, with whole paths: a copy
// per write that broke it, the first one first, and when it did. Null when it was not there.
export interface BrokenFile {
  path: string
  copies: { path: string | null; at: number }[]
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
  // All that waits went in already, and only a library put back needs it again.
  kept?: true
}

export const holdOf = ({
  broke,
  items,
  kept,
}: {
  broke?: BrokenStore[]
  kept?: true
  items: unknown[]
}): Hold | undefined => broke && { broke, waits: items.length > 0, ...(kept && { kept }) }
