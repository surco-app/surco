import { lstatSync } from 'node:fs'
import { join } from 'node:path'

// The drive under volumes a path lives on, as the known library roots spell it: macOS takes a
// disk's name in any case and Unicode form, and two spellings of one library file in a write
// would either cancel it or overwrite each other. path is the file spelled on that drive. The
// boot disk's entry in volumes is a link to /, no drive: its tracks belong to the home library.
export function macDriveOf(
  path: string,
  volumes: string,
  roots: readonly { root: string }[],
): { drive: string; known: boolean; path: string } | null {
  if (!path.startsWith(`${volumes}/`)) return null
  const name = path.slice(volumes.length + 1).split('/')[0]
  if (!name) return null
  const asked = join(volumes, name)
  if (lstatSync(asked, { throwIfNoEntry: false })?.isSymbolicLink()) return null
  const key = asked.normalize('NFC').toLowerCase()
  const drive = roots.find((r) => r.root.normalize('NFC').toLowerCase() === key)?.root
  return {
    drive: drive ?? asked,
    known: drive !== undefined,
    path: (drive ?? asked) + path.slice(asked.length),
  }
}
