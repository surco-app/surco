import type { Stats } from 'node:fs'
import { stat } from 'node:fs/promises'
import { parse } from 'node:path'

const MAX_IN_FLIGHT = 3

let inFlight = 0
const ahead: (() => void)[] = []
const waiting: (() => void)[] = []

// What is put ahead lets one of the others by every so often: a list of thousands of folders
// would otherwise hold back the files dropped meanwhile until its end.
const AHEAD_IN_A_ROW = 9
let inARow = 0

async function acquire(urgent: boolean): Promise<void> {
  if (inFlight < MAX_IN_FLIGHT) {
    inFlight++
    return
  }
  await new Promise<void>((resolve) => (urgent ? ahead : waiting).push(resolve))
}

function release(): void {
  // The last one put ahead goes first: it is what the DJ has just asked for.
  const first = inARow < AHEAD_IN_A_ROW || waiting.length === 0 ? ahead.pop() : undefined
  inARow = first ? inARow + 1 : 0
  const next = first ?? waiting.shift()
  if (next) next()
  else inFlight--
}

function volumeRoot(path: string): string {
  return /^\/Volumes\/[^/]+/.exec(path)?.[0] ?? parse(path).root
}

export async function isMissing(path: string, err: NodeJS.ErrnoException): Promise<boolean> {
  if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') return false
  return stat(volumeRoot(path)).then(
    () => true,
    () => false,
  )
}

// The system disk answers at once, so its files are asked directly: queued, the player's stat
// of a track in Music waited behind three on a share that did not answer. Every other volume
// (a share, a USB drive, another Windows drive) shares the one queue, so together they always
// leave a libuv thread free.
export function onSystemDisk(
  path: string,
  platform: NodeJS.Platform = process.platform,
  systemDrive = process.env.SystemDrive ?? 'C:',
): boolean {
  if (platform === 'win32') return path.slice(0, 2).toUpperCase() === systemDrive.toUpperCase()
  return !path.startsWith('/Volumes/')
}

// Any other question to the disk that holds this path, in the same queue as its stats.
export async function inDiskQueue<T>(
  path: string,
  ask: () => Promise<T>,
  { urgent = false } = {},
): Promise<T> {
  if (onSystemDisk(path)) return ask()
  await acquire(urgent)
  try {
    return await ask()
  } finally {
    release()
  }
}

export function sourceStat(path: string, options: { urgent?: boolean } = {}): Promise<Stats> {
  return inDiskQueue(path, () => stat(path), options)
}
