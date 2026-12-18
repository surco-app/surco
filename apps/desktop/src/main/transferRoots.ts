import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { RootLibraries } from './libraryFileUse'
import { bounded, DISK_PROBE, type DriveProbe } from './macDrive'
import { seratoLibraryRoots } from './seratoLibrary'
import { virtualdjDriveRoots } from './virtualdjLibrary'

// The Serato and VirtualDJ libraries on the Mac's disks, each disk asked off the main thread
// and for a short while: a sleeping NAS keeps no library in this plan, where a sync check per
// disk froze Surco. The same roots the sync reading finds otherwise.
export async function boundedRootLibraries({
  home,
  virtualdjDir,
  volumes,
  probe = DISK_PROBE,
}: {
  home: string
  virtualdjDir: string
  volumes: string
  probe?: Pick<DriveProbe, 'access' | 'timeoutMs'>
}): Promise<RootLibraries> {
  const names = await bounded(
    readdir(volumes).catch(() => [] as string[]),
    probe.timeoutMs,
  )
  const drives = names === 'timeout' ? [] : names.map((name) => join(volumes, name))
  const files = [
    join(home, 'Music', '_Serato_'),
    join(virtualdjDir, 'database.xml'),
    ...drives.flatMap((drive) => [
      join(drive, '_Serato_'),
      join(drive, 'VirtualDJ', 'database.xml'),
    ]),
  ]
  const there = await Promise.all(
    files.map((file) =>
      bounded(
        probe.access(file, 0).then(
          () => true,
          () => false,
        ),
        probe.timeoutMs,
      ),
    ),
  )
  const held = new Set(files.filter((_, i) => there[i] === true))
  const exists = (file: string): boolean => held.has(file)
  return {
    serato: seratoLibraryRoots(home, drives, exists),
    virtualdj: virtualdjDriveRoots(virtualdjDir, drives, exists),
  }
}
