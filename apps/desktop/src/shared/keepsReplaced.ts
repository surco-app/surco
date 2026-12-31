import type { LibraryProgram } from './djProgram'

export const KEEPS_REPLACED: Record<LibraryProgram, boolean> = {
  rekordbox: true,
  engine: false,
  traktor: false,
  // The merge deletes the removed copy's entry when Serato holds both copies.
  serato: false,
  virtualdj: false,
}
