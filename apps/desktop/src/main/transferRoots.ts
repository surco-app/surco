import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { RootLibraries } from './libraryFileUse'
import { askDisk, bounded, DISK_PROBE, type DriveProbe } from './macDrive'
import type { FileAnswer } from './missingFiles'
import { seratoLibraryRoots } from './seratoLibrary'
import { virtualdjDriveRoots } from './virtualdjLibrary'

// The Serato and VirtualDJ libraries on the Mac's disks, each disk asked off the main thread
// and for a short while: a sleeping NAS keeps no library in this plan, where a sync check per
// disk froze Surco. The same roots the sync reading finds otherwise. A caller that must not take
// a silent disk for one without a library asks to fail instead. On Windows the disks are the
// letters given, asked only when VirtualDJ is on this computer.
export async function boundedRootLibraries({
  home,
  virtualdjDir,
  volumes,
  letters,
  silent = 'skip',
  probe = DISK_PROBE,
  note = () => {},
}: {
  home: string
  virtualdjDir: string
  volumes?: string
  letters?: readonly string[]
  silent?: 'skip' | 'fail'
  probe?: Pick<DriveProbe, 'access' | 'timeoutMs'>
  // Told what each disk answered, even once it is too late for this reading.
  note?: (file: string, answer: FileAnswer) => void
}): Promise<RootLibraries> {
  const unanswered = (disk: string): void => {
    if (silent === 'fail') throw new Error(`disk not answering: ${disk}`)
  }
  const answerOf = (file: string): Promise<FileAnswer> =>
    probe.access(file, 0).then(
      () => 'there',
      (e: NodeJS.ErrnoException) =>
        e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'missing' : 'unsure',
    )
  const has = async (file: string): Promise<boolean> => (await answerOf(file)) === 'there'
  const hasNoted = async (file: string): Promise<boolean> => {
    const answer = await answerOf(file)
    note(file, answer)
    return answer === 'there'
  }
  const held = new Set<string>()
  const homeSerato = join(home, 'Music', '_Serato_')
  const homeVirtualdj = join(virtualdjDir, 'database.xml')
  const askHome = () =>
    Promise.all(
      [homeSerato, homeVirtualdj].map(async (file) => {
        const there = await bounded(has(file), probe.timeoutMs)
        if (there === 'timeout') unanswered(file)
        else if (there) held.add(file)
      }),
    )
  if (letters) await askHome()
  const lettered = letters && held.has(homeVirtualdj) ? [...letters] : []
  const drives = letters ? lettered : await mounted(volumes, probe.timeoutMs, unanswered)
  await Promise.all([
    letters ? undefined : askHome(),
    // A disk's two files are asked one after the other, as one question to that disk.
    ...drives.map(async (drive) => {
      const files = [join(drive, '_Serato_'), join(drive, 'VirtualDJ', 'database.xml')]
      const there = await askDisk(
        drive,
        async () => [await hasNoted(files[0]), await hasNoted(files[1])],
        probe.timeoutMs,
      )
      if (there === 'timeout') return unanswered(drive)
      files.forEach((file, i) => {
        if (there[i]) held.add(file)
      })
    }),
  ])
  const exists = (file: string): boolean => held.has(file)
  return {
    serato: seratoLibraryRoots(home, letters ? [] : drives, exists),
    virtualdj:
      letters && !exists(homeVirtualdj) ? [] : virtualdjDriveRoots(virtualdjDir, drives, exists),
  }
}

async function mounted(
  volumes: string | undefined,
  ms: number,
  unanswered: (disk: string) => void,
): Promise<string[]> {
  if (!volumes) return []
  const names = await bounded(
    readdir(volumes).catch(() => [] as string[]),
    ms,
  )
  if (names === 'timeout') {
    unanswered(volumes)
    return []
  }
  return names.map((name) => join(volumes, name))
}
