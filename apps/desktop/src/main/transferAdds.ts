import { readFile } from 'node:fs/promises'
import type { DjProgram } from '../shared/djProgram'
import { type AddRefusal, addRefusal } from '../shared/transferPlan'
import { macDriveOf } from './macDrive'
import { seratoFileType } from './seratoDatabaseWrite'
import type { SeratoLibraryRoot } from './seratoLibrary'
import { traktorDriveLetters } from './traktorNml'
import type { VirtualdjRoot } from './virtualdjLibrary'

export interface AddsOnDeps {
  platform: string
  // Where the Mac mounts drives.
  volumes: string
  seratoRoots: () => SeratoLibraryRoot[]
  traktorNml: () => string
  engineLibraryDir: () => string
  virtualdjRoots: () => VirtualdjRoot[]
}

const letterOf = (path: string): string[] => {
  const letter = path.match(/^([A-Za-z]):/)?.[1]
  return letter ? [letter.toUpperCase()] : []
}

// The drives each Windows writer already knows, read as the writer reads them.
async function drivesOf(to: DjProgram, deps: AddsOnDeps): Promise<Set<string>> {
  if (to === 'traktor') {
    return traktorDriveLetters(await readFile(deps.traktorNml(), 'utf8').catch(() => ''))
  }
  if (to === 'engine') return new Set(letterOf(deps.engineLibraryDir()))
  if (to === 'virtualdj')
    return new Set(deps.virtualdjRoots().flatMap((r) => letterOf(r.root === '/' ? r.dir : r.root)))
  return new Set()
}

export function addsOnFor(
  deps: AddsOnDeps,
): (to: DjProgram) => Promise<(path: string) => AddRefusal | null> {
  return async (to) => {
    if (deps.platform === 'win32') {
      const drives = await drivesOf(to, deps)
      return (path) => addRefusal(to, path, deps.platform, drives)
    }
    // On a Mac Serato and VirtualDJ keep a drive's tracks on the drive itself; the others
    // keep every track at home.
    if (to !== 'serato' && to !== 'virtualdj') return () => null
    const roots = to === 'serato' ? deps.seratoRoots() : deps.virtualdjRoots()
    const scope = {}
    return (path) => {
      if (to === 'serato' && !seratoFileType(path)) return 'formatRefused'
      const on = macDriveOf(path, deps.volumes, roots, scope)
      return on && !on.writable ? 'readOnlyDisk' : null
    }
  }
}
