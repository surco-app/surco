import { type LibraryProgram, programsInOrder } from '../shared/djProgram'
import type { LibraryRemoveOutcome, MusicEntryRef, TrashHold, TrashOutcome } from '../shared/types'
import { LIBRARY_ORDER } from './duplicateReplace'

export interface RemovalStep {
  // Settles what could refuse the whole batch before any library writes: the prompt to close
  // a program that must close before it is read, and whether its collection is there. A
  // library that is not ready keeps every library from writing, so no file is left gone from
  // one DJ library while its Music entry and the others stay.
  ready: (paths: string[]) => Promise<boolean>
  run: (paths: string[]) => Promise<LibraryRemoveOutcome[]>
}

export interface RemoveEverywhereDeps {
  libraries: Partial<Record<LibraryProgram, RemovalStep>>
  // Read only: whether the Music entry still names this file, asked before any library is
  // written so a Music delete that would refuse never leaves the DJ libraries changed alone.
  checkMusic: (persistentId: string, location: string) => Promise<boolean>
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

// A library that refused or could not check never said whether it lists the file, so the
// trash notice says Surco couldn't check, not that a DJ program uses it.
const UNVERIFIED: TrashOutcome = { where: 'kept', held: 'unverified' }

// The answer the Music delete script would give before deleting: an entry Music no longer has
// lets the file through, and one at another file, or at none, stops it. Accents compare
// however they are composed, as the script's own string comparison does.
export function entryStillAt(entry: { label: string; path: string }, location: string): boolean {
  if (entry.label === '') return true
  return entry.path !== '' && entry.path.normalize('NFC') === location.normalize('NFC')
}
// rekordbox and Engine DJ only take the file out of playlists, and rekordbox can still refuse
// while writing (its prompt comes only then, and a held queue refuses too). Running them
// before Traktor, Serato and VirtualDJ, which delete the whole entry with its cues, means such
// a refusal stops the file before any entry is gone.
const RUN_ORDER = programsInOrder(['rekordbox', 'engine', 'traktor', 'serato', 'virtualdj'])
const LETS_THROUGH = new Set<LibraryRemoveOutcome>(['removed', 'unlisted', 'none'])

// Order per file: DJ libraries, then Music, then the trash. A library that could not write
// stops its file before Music is touched, so a file is never trashed while an entry that
// names it is still alive anywhere.
export function removeEverywhere(
  allFiles: RemovalFile[],
  deps: RemoveEverywhereDeps,
): Promise<TrashOutcome[]> {
  return deps.serial(async () => {
    // A path sent twice would otherwise find its Music entry gone on the second pass.
    const files = allFiles.filter(
      (file, index) => allFiles.findIndex((other) => other.path === file.path) === index,
    )
    const results: TrashOutcome[] = files.map(() => UNVERIFIED)
    let alive: number[] = []
    for (const [index, { path, music }] of files.entries()) {
      const there = await deps.checkMusic(music.persistentId, path).catch((error) => {
        deps.warn('library:removeEverywhere Music check failed', error)
        return false
      })
      if (there) alive.push(index)
      else results[index] = { where: 'failed' }
    }

    for (const library of LIBRARY_ORDER) {
      const step = deps.libraries[library]
      if (!step || alive.length === 0) continue
      const ready = await step.ready(alive.map((index) => files[index].path)).catch((error) => {
        deps.warn(`library:removeEverywhere ${library} readiness failed`, error)
        return false
      })
      if (ready) continue
      for (const index of alive) results[index] = UNVERIFIED
      alive = []
      break
    }

    for (const library of RUN_ORDER) {
      const step = deps.libraries[library]
      if (!step || alive.length === 0) continue
      const paths = alive.map((index) => files[index].path)
      let outcomes: LibraryRemoveOutcome[]
      try {
        outcomes = await step.run(paths)
      } catch (error) {
        deps.warn(`library:removeEverywhere ${library} failed`, error)
        outcomes = paths.map(() => 'failed')
      }
      if (outcomes.length !== paths.length)
        deps.warn(
          `library:removeEverywhere ${library} answered for the wrong number of files`,
          outcomes,
        )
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

    if (unmusiced.length > 0) {
      const holds = await deps.holds(unmusiced.map((index) => files[index].path)).catch((error) => {
        deps.warn('library:removeEverywhere holds failed', error)
        return null
      })
      // An answer that does not line up with the files cannot say any of them is free.
      if (!holds || holds.length !== unmusiced.length) {
        if (holds)
          deps.warn('library:removeEverywhere holds answered for the wrong number of files', holds)
        for (const index of unmusiced) results[index] = UNVERIFIED
      } else {
        for (const [at, index] of unmusiced.entries()) {
          const hold = holds[at]
          if (hold) {
            results[index] = { where: 'kept', held: hold }
            continue
          }
          try {
            results[index] = await deps.trash(files[index].path, files[index].permanentConfirmed)
          } catch (error) {
            deps.warn('library:removeEverywhere trash failed', error)
            results[index] = { where: 'failed' }
          }
        }
      }
      // Music already lost these entries, so the Music tab drops their rows even where the
      // file stays.
      for (const index of unmusiced) {
        const result = results[index]
        if (result.where === 'kept' || result.where === 'failed')
          results[index] = { ...result, musicGone: true }
      }
    }

    return allFiles.map((file) => results[files.findIndex((f) => f.path === file.path)])
  })
}
