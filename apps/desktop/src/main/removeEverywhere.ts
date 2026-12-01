import type { WritableProgram } from '../shared/djProgram'
import type { LibraryRemoveOutcome, MusicEntryRef, TrashHold, TrashOutcome } from '../shared/types'
import { LIBRARY_ORDER } from './duplicateReplace'

export type RemovalStep = (paths: string[]) => Promise<LibraryRemoveOutcome[]>

export interface RemoveEverywhereDeps {
  // Only the libraries whose sync is on.
  libraries: Partial<Record<WritableProgram, RemovalStep>>
  deleteMusic: (persistentId: string, location: string) => Promise<string | null>
  holds: (paths: string[]) => Promise<TrashHold[]>
  trash: (path: string, permanentConfirmed: boolean) => Promise<TrashOutcome>
  serial: <T>(task: () => Promise<T>) => Promise<T>
  warn: (message: string, error: unknown) => void
}

interface RemovalFile {
  path: string
  permanentConfirmed: boolean
  music: MusicEntryRef
}

const KEPT: TrashOutcome = { where: 'kept', held: 'listed' }
const LETS_THROUGH = new Set<LibraryRemoveOutcome>(['removed', 'unlisted', 'none'])

// Order per file: DJ libraries, then Music, then the trash. A library that could not write
// stops its file before Music is touched, so a file is never trashed while an entry that
// names it is still alive anywhere.
export function removeEverywhere(
  files: RemovalFile[],
  deps: RemoveEverywhereDeps,
): Promise<TrashOutcome[]> {
  return deps.serial(async () => {
    const results: TrashOutcome[] = files.map(() => KEPT)
    let alive = files.map((_, index) => index)

    for (const library of LIBRARY_ORDER) {
      const step = deps.libraries[library]
      if (!step || alive.length === 0) continue
      const paths = alive.map((index) => files[index].path)
      let outcomes: LibraryRemoveOutcome[]
      try {
        outcomes = await step(paths)
      } catch (error) {
        deps.warn(`library:removeEverywhere ${library} failed`, error)
        outcomes = paths.map(() => 'failed')
      }
      alive = alive.filter((_, at) => LETS_THROUGH.has(outcomes[at]))
    }

    const unmusiced: number[] = []
    for (const index of alive) {
      const { path, music } = files[index]
      try {
        await deps.deleteMusic(music.persistentId, path)
        unmusiced.push(index)
      } catch (error) {
        deps.warn('library:removeEverywhere Music delete failed', error)
        results[index] = { where: 'failed' }
      }
    }
    if (unmusiced.length === 0) return results

    const holds = await deps.holds(unmusiced.map((index) => files[index].path))
    for (const [at, index] of unmusiced.entries()) {
      const hold = holds[at]
      if (hold) {
        results[index] = { where: 'kept', held: hold }
        continue
      }
      results[index] = await deps.trash(files[index].path, files[index].permanentConfirmed)
    }
    return results
  })
}
