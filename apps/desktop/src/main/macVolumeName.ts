import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { type DiskutilInfo, diskutilInfo } from './usbVolumes'

const run = promisify(execFile)
const TIMEOUT_MS = 10_000

export interface VolumeNameDeps {
  info: (mount: string) => Promise<DiskutilInfo | null>
  // What mount(8) prints, or null when it could not be read.
  mounts: () => Promise<string | null>
}

export const DARWIN_VOLUME_NAMES: VolumeNameDeps = {
  info: (mount) => diskutilInfo(mount, TIMEOUT_MS),
  mounts: () =>
    run('/sbin/mount', [], { timeout: TIMEOUT_MS }).then(
      (r) => r.stdout,
      () => null,
    ),
}

export function parseMounts(text: string): Map<string, string> {
  const mounts = new Map<string, string>()
  for (const line of text.split('\n')) {
    const m = line.match(/^(.+?) on (.+) \([^()]*\)$/)
    if (m) mounts.set(m[2], m[1])
  }
  return mounts
}

// The name a Mac disk goes by, which Traktor writes as its VOLUME: macOS mounts a second disk
// of one name, or one behind a stale folder, as «USB 1» or «USB-1», never its name. diskutil
// knows a local disk's name; a network share is named by the share it mounts. Anything else,
// a share mounted below its root too, is not known for certain and names nothing.
export async function macVolumeName(
  mount: string,
  deps: VolumeNameDeps = DARWIN_VOLUME_NAMES,
): Promise<string | null> {
  const name = (await deps.info(mount))?.VolumeName
  if (typeof name === 'string' && name) return name.normalize('NFC')
  const text = await deps.mounts()
  const share =
    text &&
    parseMounts(text)
      .get(mount)
      ?.match(/^\/\/[^/]+\/([^/]+)$/)?.[1]
  if (!share) return null
  try {
    return decodeURIComponent(share).normalize('NFC')
  } catch {
    return null
  }
}
