import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { type DiskutilInfo, parsePlist } from './usbVolumes'

const run = promisify(execFile)
// A disk asleep or a share gone keeps diskutil waiting; the plan and the batch go on without
// it after this long, and say so.
const TIMEOUT_MS = 3000

type Answer<T> = T | null | 'timeout'

export interface VolumeNameDeps {
  info: (mount: string) => Promise<Answer<DiskutilInfo>>
  // What mount(8) prints.
  mounts: () => Promise<Answer<string>>
}

const timedOut = (e: unknown): boolean => (e as { killed?: boolean }).killed === true

export const DARWIN_VOLUME_NAMES: VolumeNameDeps = {
  info: (mount) =>
    run('diskutil', ['info', '-plist', mount], { timeout: TIMEOUT_MS }).then(
      (r) => {
        const info = parsePlist(r.stdout) as DiskutilInfo | null
        return info && info.Error !== true ? info : null
      },
      (e) => (timedOut(e) ? 'timeout' : null),
    ),
  mounts: () =>
    run('/sbin/mount', [], { timeout: TIMEOUT_MS }).then(
      (r) => r.stdout,
      (e) => (timedOut(e) ? 'timeout' : null),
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
): Promise<Answer<string>> {
  const info = await deps.info(mount)
  if (info === 'timeout') return 'timeout'
  const name = info?.VolumeName
  if (typeof name === 'string' && name) return name.normalize('NFC')
  const text = await deps.mounts()
  if (text === 'timeout') return 'timeout'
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

// names: the volume name of each mount folder that has one. silent: the folders whose disk
// did not answer in time, told apart from a disk with no name.
export interface VolumeNames {
  names: Record<string, string>
  silent: string[]
}

// Every disk is asked at once, and mount(8) is read once for all of them.
export async function macVolumeNames(
  volumes: string,
  mounts: string[],
  deps: VolumeNameDeps = DARWIN_VOLUME_NAMES,
): Promise<VolumeNames> {
  let listed: Promise<Answer<string>> | undefined
  const once: VolumeNameDeps = {
    info: deps.info,
    mounts: () => {
      listed ??= deps.mounts()
      return listed
    },
  }
  const answers = await Promise.all(
    mounts.map(async (m) => [m, await macVolumeName(join(volumes, m), once)] as const),
  )
  const out: VolumeNames = { names: {}, silent: [] }
  for (const [mount, name] of answers)
    if (name === 'timeout') out.silent.push(mount)
    else if (name) out.names[mount] = name
  return out
}
