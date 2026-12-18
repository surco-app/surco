import { accessSync, constants, lstatSync, readlinkSync } from 'node:fs'
import { access, lstat, readlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { QueueOp } from './rekordboxQueueOps'

// missing: the disk is not mounted (unplugged since). silent: it did not answer.
export type DriveAccess = 'writable' | 'read-only' | 'missing' | 'silent'

interface DriveFacts {
  // Where the entry links to: macOS lists the boot disk in volumes as a link to /.
  link: string | null
  access: DriveAccess
}

// What a writer tells a track on a drive it cannot write on, by why.
export const DRIVE_NOTICE = {
  'read-only': 'disk-read-only',
  missing: 'file-missing',
  silent: 'disk-not-answering',
} as const

// Only these mean the disk is there and takes no write; any other failure is told as is.
export function accessOf(code: unknown): DriveAccess {
  if (code === 'EROFS' || code === 'EACCES' || code === 'EPERM') return 'read-only'
  return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'silent'
}

// Asked once per drive for each batch or plan (scope), not once per track: on a NAS every
// question is a round trip over the network.
const asked = new WeakMap<object, Map<string, DriveFacts>>()

const volumesOf = (drive: string): string => join(drive, '..')

function drivesOf(scope: object): Map<string, DriveFacts> {
  let drives = asked.get(scope)
  if (!drives) {
    drives = new Map()
    asked.set(scope, drives)
  }
  return drives
}

function factsOf(drive: string, scope: object): DriveFacts {
  const drives = drivesOf(scope)
  const known = drives.get(drive)
  if (known) return known
  const facts: DriveFacts = {
    link: lstatSync(drive, { throwIfNoEntry: false })?.isSymbolicLink()
      ? resolve(volumesOf(drive), readlinkSync(drive))
      : null,
    access: (() => {
      try {
        accessSync(drive, constants.W_OK)
        return 'writable'
      } catch (e) {
        return accessOf((e as NodeJS.ErrnoException).code)
      }
    })(),
  }
  drives.set(drive, facts)
  return facts
}

// The drive under volumes a path lives on, as the known library roots spell it: macOS takes a
// disk's name in any case and Unicode form, and two spellings of one library file in a write
// would either cancel it or overwrite each other. path is the file spelled on that drive. The
// boot disk's entry in volumes is a link to /, no drive: its tracks belong to the home library.
// access is read-only on a disk macOS mounts read-only (NTFS, a locked card, a read-only
// share), where no library can take a track.
function driveSpelled(
  path: string,
  volumes: string,
  roots: readonly { root: string }[],
): { drive: string; spelled: string } | null {
  if (!path.startsWith(`${volumes}/`)) return null
  const name = path.slice(volumes.length + 1).split('/')[0]
  if (!name) return null
  const spelled = join(volumes, name)
  const key = spelled.normalize('NFC').toLowerCase()
  const drive = roots.find((r) => r.root.normalize('NFC').toLowerCase() === key)?.root ?? spelled
  return { drive, spelled }
}

export interface DriveProbe {
  lstat: (path: string) => Promise<{ isSymbolicLink: () => boolean }>
  readlink: (path: string) => Promise<string>
  access: (path: string, mode: number) => Promise<void>
  timeoutMs: number
}

// A sleeping NAS or a share gone keeps a question waiting tens of seconds: the plan goes on
// without it after this long.
export const DISK_BOUND_MS = 3000
export const DISK_PROBE: DriveProbe = { lstat, readlink, access, timeoutMs: DISK_BOUND_MS }

// The disk a path is on, for asking it once: a mount under /Volumes, a Windows drive letter or
// network share, or the boot disk.
export function diskOfPath(path: string): string {
  return (
    path.match(/^\/Volumes\/[^/]+/)?.[0] ??
    path.match(/^[A-Za-z]:/)?.[0]?.toUpperCase() ??
    path.match(/^[\\/]{2}[^\\/]+[\\/][^\\/]+/)?.[0] ??
    '/'
  )
}

const waiting = new Map<string, Promise<unknown>>()

// One question at a time per disk, across plans and batches: a question a hung disk never
// answers holds one of libuv's four threads, and asking it again would soon hold them all,
// with every file read in Surco waiting behind them. A disk whose question still waits is
// told as not answering, unasked.
export async function askDisk<T>(
  disk: string,
  ask: () => Promise<T>,
  ms: number,
): Promise<T | 'timeout'> {
  // macOS and Windows take a disk's name in any case and Unicode form: one disk, one key.
  const key =
    process.platform === 'linux' ? disk.normalize('NFC') : disk.normalize('NFC').toLowerCase()
  const deadline = Date.now() + ms
  for (let before = waiting.get(key); before; before = waiting.get(key))
    if (
      (await bounded(
        before.catch(() => {}),
        deadline - Date.now(),
      )) === 'timeout'
    )
      return 'timeout'
  const asked = ask()
  waiting.set(key, asked)
  asked
    .finally(() => {
      if (waiting.get(key) === asked) waiting.delete(key)
    })
    .catch(() => {})
  return bounded(asked, deadline - Date.now())
}

// What the promise answers, or 'timeout' once ms passed without an answer.
export function bounded<T>(promise: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<'timeout'>((done) => {
    timer = setTimeout(() => done('timeout'), ms)
  })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

async function askedFacts(drive: string, probe: DriveProbe): Promise<DriveFacts> {
  const entry = await probe.lstat(drive).catch(() => null)
  const link = entry?.isSymbolicLink()
    ? resolve(volumesOf(drive), await probe.readlink(drive))
    : null
  const writable = await probe.access(drive, constants.W_OK).then(
    () => 'writable' as const,
    (e: NodeJS.ErrnoException) => accessOf(e.code),
  )
  return { link, access: writable }
}

// Asks every drive the paths live on at once, off the main thread, so that macDriveOf and
// throughBootLink answer them in this scope without touching a disk.
export async function askDrives(
  paths: readonly string[],
  volumes: string,
  roots: readonly { root: string }[],
  scope: object,
  probe: DriveProbe = DISK_PROBE,
): Promise<void> {
  const drives = drivesOf(scope)
  const spellings = new Map<string, Set<string>>()
  for (const path of paths) {
    const on = driveSpelled(path, volumes, roots)
    if (!on || drives.has(on.drive)) continue
    const names = spellings.get(on.drive) ?? new Set()
    spellings.set(on.drive, names.add(on.drive).add(on.spelled))
  }
  await Promise.all(
    [...spellings].map(async ([drive, names]) => {
      const answer = await askDisk(
        drive,
        () => askedFacts(drive, probe).catch((): DriveFacts => ({ link: null, access: 'silent' })),
        probe.timeoutMs,
      )
      const facts: DriveFacts = answer === 'timeout' ? { link: null, access: 'silent' } : answer
      for (const name of names) drives.set(name, facts)
    }),
  )
}

// The paths of a batch's tracks, added or only going into playlists, whose disks it asks
// before writing.
export const trackPaths = (ops: readonly QueueOp[]): string[] =>
  ops.flatMap((op) => (op.kind === 'track' ? [op.path] : []))

export function macDriveOf(
  path: string,
  volumes: string,
  roots: readonly { root: string }[],
  scope: object,
): { drive: string; path: string; access: DriveAccess } | null {
  const on = driveSpelled(path, volumes, roots)
  if (!on) return null
  const { drive, spelled } = on
  const facts = factsOf(drive, scope)
  if (facts.link !== null) return null
  return {
    drive,
    path: drive + path.slice(spelled.length),
    access: facts.access,
  }
}

// The path as the disk it lives on spells it: one reached through the boot disk's entry in
// volumes is the boot disk's own, which the home library stores from /.
export function throughBootLink(path: string, volumes: string, scope: object): string {
  if (!path.startsWith(`${volumes}/`)) return path
  const name = path.slice(volumes.length + 1).split('/')[0]
  if (!name) return path
  const link = factsOf(join(volumes, name), scope).link
  return link === null ? path : join(link, path.slice(volumes.length + 1 + name.length))
}
