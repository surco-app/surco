import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DjProgram } from '../shared/djProgram'
import { addRefusal, type PlanRefusal } from '../shared/transferPlan'
import { macDriveOf, throughBootLink } from './macDrive'
import type { VolumeNames } from './macVolumeName'
import { seratoRootOf } from './seratoCrateFile'
import { seratoFileType } from './seratoDatabaseWrite'
import type { SeratoLibraryRoot } from './seratoLibrary'
import { traktorMountOf } from './traktorPlaylistEdit'
import { virtualdjEmptyDatabase } from './virtualdjDatabaseWrite'
import type { VirtualdjRoot } from './virtualdjLibrary'
import { virtualdjDatabaseOf } from './virtualdjLibraryWrite'
import { virtualdjRootFor } from './virtualdjTrackWrite'

export interface AddsOnDeps {
  platform: string
  // Where the Mac mounts drives.
  volumes: string
  seratoRoots: () => SeratoLibraryRoot[]
  // The volume names of the disks mounted at <volumes>/<mount>, every disk asked at once.
  volumeNames: (mounts: string[]) => Promise<VolumeNames>
  // The disks the Traktor collection lends an id to, read on the collection's thread.
  traktorDisks: () => Promise<{ letters: string[]; volumes: string[] }>
  engineLibraryDir: () => string
  virtualdjRoots: () => VirtualdjRoot[]
  // The boot disk's name, which Traktor writes for a track at home; empty when unread.
  bootVolume: () => string
}

const letterOf = (path: string): string[] => {
  const letter = path.match(/^([A-Za-z]):/)?.[1]
  return letter ? [letter.toUpperCase()] : []
}

// The drives each Windows writer already knows, read as the writer reads them.
async function drivesOf(to: DjProgram, deps: AddsOnDeps): Promise<Set<string>> {
  if (to === 'traktor') {
    return new Set((await collectionDisks(deps)).letters)
  }
  if (to === 'engine') return new Set(letterOf(deps.engineLibraryDir()))
  if (to === 'virtualdj')
    return new Set(deps.virtualdjRoots().flatMap((r) => letterOf(r.root === '/' ? r.dir : r.root)))
  return new Set()
}

// The plan's words for a drive the writers refuse, told as they tell it.
const PLAN_REFUSAL = {
  'read-only': 'readOnlyDisk',
  missing: 'missing',
  silent: 'silentDisk',
} as const

const collectionDisks = (deps: AddsOnDeps) =>
  deps.traktorDisks().catch(() => ({ letters: [] as string[], volumes: [] as string[] }))

export function addsOnFor(
  deps: AddsOnDeps,
): (to: DjProgram, paths: string[]) => Promise<(path: string) => PlanRefusal | null> {
  return async (to, paths) => {
    if (deps.platform === 'win32') {
      const drives = await drivesOf(to, deps)
      return (path) => addRefusal(to, path, deps.platform, drives)
    }
    // Traktor names a Mac disk by its volume name, read once per disk as its writer reads it.
    if (to === 'traktor') {
      const mounts = [...new Set(paths.map(traktorMountOf).filter((m) => m !== null))]
      const { names, silent } =
        mounts.length > 0 ? await deps.volumeNames(mounts) : { names: {}, silent: [] }
      const known = new Set(mounts.length > 0 ? (await collectionDisks(deps)).volumes : [])
      const boot = deps.bootVolume()
      return (path) => {
        const mount = traktorMountOf(path)
        if (mount === null) return boot ? null : 'unknownDisk'
        if (names[mount] || known.has(mount.normalize('NFC'))) return null
        return silent.includes(mount) ? 'silentDisk' : 'unknownDisk'
      }
    }
    if (to === 'serato') return seratoAdds(deps)
    if (to === 'virtualdj') return virtualdjAdds(deps)
    // rekordbox and Engine keep every track at home.
    return () => null
  }
}

// The Mac Serato writer's refusals, told the same: it makes a drive's library on the drive,
// and takes a track at home into the home library only when its database is there.
function seratoAdds(deps: AddsOnDeps): (path: string) => PlanRefusal | null {
  const roots = deps.seratoRoots()
  const scope = {}
  return (path) => {
    if (!seratoFileType(path)) return 'formatRefused'
    const on = macDriveOf(path, deps.volumes, roots, scope)
    if (on) return on.access === 'writable' ? null : PLAN_REFUSAL[on.access]
    const root = seratoRootOf(throughBootLink(path, deps.volumes, scope), roots)
    return root && existsSync(join(root.dir, 'database V2')) ? null : 'unknownDisk'
  }
}

// The Mac VirtualDJ writer's refusals, told the same: a new drive's database copies the home
// one's header, and a track at home goes into the home database.
function virtualdjAdds(deps: AddsOnDeps): (path: string) => PlanRefusal | null {
  const roots = deps.virtualdjRoots()
  const home = roots.find((r) => r.root === '/')
  const scope = {}
  let header: boolean | undefined
  const homeHeader = (): boolean => {
    if (header === undefined) {
      const xml = home ? readTextOrNull(virtualdjDatabaseOf(home)) : null
      header = xml !== null && virtualdjEmptyDatabase(xml) !== null
    }
    return header
  }
  return (path) => {
    const on = macDriveOf(path, deps.volumes, roots, scope)
    if (on && on.access !== 'writable') return PLAN_REFUSAL[on.access]
    if (on) return roots.some((r) => r.root === on.drive) || homeHeader() ? null : 'unknownDisk'
    const root = virtualdjRootFor(throughBootLink(path, deps.volumes, scope), roots)
    return root && existsSync(virtualdjDatabaseOf(root)) ? null : 'unknownDisk'
  }
}

function readTextOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}
