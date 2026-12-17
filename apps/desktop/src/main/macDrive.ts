import { accessSync, constants, lstatSync, readlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'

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

function factsOf(drive: string, scope: object): DriveFacts {
  let drives = asked.get(scope)
  if (!drives) {
    drives = new Map()
    asked.set(scope, drives)
  }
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
export function macDriveOf(
  path: string,
  volumes: string,
  roots: readonly { root: string }[],
  scope: object,
): { drive: string; path: string; access: DriveAccess } | null {
  if (!path.startsWith(`${volumes}/`)) return null
  const name = path.slice(volumes.length + 1).split('/')[0]
  if (!name) return null
  const spelled = join(volumes, name)
  const key = spelled.normalize('NFC').toLowerCase()
  const drive = roots.find((r) => r.root.normalize('NFC').toLowerCase() === key)?.root ?? spelled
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
