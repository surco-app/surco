import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { RootLibraries } from './libraryFileUse'
import { askDisk, bounded, DISK_PROBE, type DriveProbe } from './macDrive'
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
  const has = (file: string): Promise<boolean> =>
    probe.access(file, 0).then(
      () => true,
      () => false,
    )
  const held = new Set<string>()
  await Promise.all([
    ...[join(home, 'Music', '_Serato_'), join(virtualdjDir, 'database.xml')].map(async (file) => {
      if ((await bounded(has(file), probe.timeoutMs)) === true) held.add(file)
    }),
    // A disk's two files are asked one after the other, as one question to that disk.
    ...drives.map(async (drive) => {
      const files = [join(drive, '_Serato_'), join(drive, 'VirtualDJ', 'database.xml')]
      const there = await askDisk(
        drive,
        async () => [await has(files[0]), await has(files[1])],
        probe.timeoutMs,
      )
      if (there === 'timeout') return
      files.forEach((file, i) => {
        if (there[i]) held.add(file)
      })
    }),
  ])
  const exists = (file: string): boolean => held.has(file)
  return {
    serato: seratoLibraryRoots(home, drives, exists),
    virtualdj: virtualdjDriveRoots(virtualdjDir, drives, exists),
  }
}
