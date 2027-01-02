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

// A track whose library took its new file while it was on hold: a copy put back is from before it.
export interface MovedTrack {
  path: string
  // The file was rewritten where it was, so it is its cues that may be off.
  inPlace?: true
}

// A library on hold. Once nothing waits for it there is nothing to apply, only the hold to end.
export interface Hold {
  broke: BrokenStore[]
  waits: boolean
  moved?: MovedTrack[]
}

export const holdOf = ({
  broke,
  moved,
  items,
}: {
  broke?: BrokenStore[]
  moved?: MovedTrack[]
  items: unknown[]
}): Hold | undefined => broke && { broke, waits: items.length > 0, ...(moved && { moved }) }
