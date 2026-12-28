import { lstatSync } from 'node:fs'
import { dirname } from 'node:path'
import log from 'electron-log/main'
import type { BackupPolicy } from '../shared/backupPolicy'
import type { LibraryHold } from '../shared/types'

export interface RetireDeps {
  usedByLibrary: (path: string) => Promise<boolean>
  exists: (path: string) => boolean
  isRegularFile: (path: string) => boolean
  keepsTrash: (path: string) => boolean
  policy: () => BackupPolicy
  trash: (path: string, permanentConfirmed: boolean) => Promise<unknown>
}

// Asked of the path itself, never of what a link points at: a link or a folder is no file
// a replacement left behind, whatever sits behind it.
export function isRegularFile(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false
}

// The automatic retirement of a file a format change superseded. Asked of every DJ library
// right before the file goes: a check that came back ok only covers the places the job
// touched, and one that cannot be read may still use it. A file already gone counts as
// retired only while its folder is there: a NAS that dropped for a moment leaves the row to
// the manual offer.
export async function retireSuperseded(
  path: string,
  deps: RetireDeps,
): Promise<'retired' | 'used'> {
  const gone = () => deps.exists(dirname(path)) && !deps.exists(path)
  if (gone()) return 'retired'
  if (!deps.exists(path)) return 'used'
  if (!deps.isRegularFile(path)) {
    log.warn(`retire: kept ${path}: not a regular file`)
    return 'used'
  }
  if (await deps.usedByLibrary(path).catch(() => true)) return 'used'
  try {
    await deps.trash(path, !deps.keepsTrash(path) && deps.policy() === 'never')
  } catch (error) {
    if (!gone()) throw error
  }
  return 'retired'
}

// The same question for a whole run of files, before Surco moves them on its own: each DJ
// library is read once for all of them (see librariesHolding), and so is Music, asked only for
// those no program holds. Whoever cannot answer may be using them.
export async function filesInUse(
  paths: string[],
  deps: {
    libraryHolds: (path: string) => Promise<LibraryHold>
    musicUses?: (paths: string[]) => Promise<boolean[]>
  },
): Promise<boolean[]> {
  const held = await Promise.all(
    paths.map((path) => deps.libraryHolds(path).catch((): LibraryHold => 'unverified')),
  )
  const loose = paths.filter((_, i) => !held[i])
  if (!deps.musicUses || loose.length === 0) return held.map(Boolean)
  const played = await deps.musicUses(loose).catch((err) => {
    log.warn('retire: Music could not say which files it uses', String(err))
    return []
  })
  const free = new Set(loose.filter((_, i) => played[i] === false))
  return paths.map((path) => !free.has(path))
}
