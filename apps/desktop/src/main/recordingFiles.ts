import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { access, rename as fsRename, open, stat, unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { sanitizeOutputName } from '../shared/outputName'
import type { Recording } from '../shared/recorder'
import { releaseMediaFile } from './mediaStreams'
import { renameWithRetry } from './renameRetry'

export const EXT = '.wav'

export const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  )

export function recordingName(at: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0')
  const day = [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())].join('-')
  // Windows takes no colon in a file name.
  const time = [at.getHours(), at.getMinutes(), at.getSeconds()].map(two).join('.')
  return `${day} ${time}`
}

export function newRecordingPath(dir: string, at: Date): string {
  mkdirSync(dir, { recursive: true })
  const name = recordingName(at)
  let path = join(dir, name + EXT)
  for (let n = 2; existsSync(path); n++) path = join(dir, `${name} ${n}${EXT}`)
  return path
}

// Takes the name with an empty file of its own, which the recording then goes over: looked for and
// used in two steps, the name can be somebody else's by the second.
async function takeName(dir: string, name: string): Promise<string> {
  for (let n = 1; ; n++) {
    const path = join(dir, `${n === 1 ? name : `${name} ${n}`}${EXT}`)
    try {
      await (await open(path, 'wx')).close()
      return path
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
}

// How much a file has, null without one. Opened to ask it, as what a network disk remembers of a
// file can be from before the last thing done to it.
async function sizeOf(path: string): Promise<number | null> {
  try {
    const file = await open(path, 'r')
    try {
      return (await file.stat()).size
    } finally {
      await file.close()
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

// Whether the file there has nothing in it, which is then deleted.
export async function deletedEmpty(path: string): Promise<boolean> {
  if ((await sizeOf(path)) !== 0) return false
  await unlink(path)
  return true
}

// How the empty file that holds a name goes, for whoever has to take it away if Surco dies first.
export interface NameHolding {
  // Whoever asked for the name has gone on without it.
  late?: () => boolean
  took?: (path: string) => void
  gave?: (path: string) => void
}

// A network disk can rename a file and its answer get lost. The empty file that held the name goes
// only with the recording seen where it was: otherwise what is there can be the recording.
async function tookItAnyway(path: string, to: string, gave: NameHolding['gave']): Promise<boolean> {
  try {
    if ((await sizeOf(path)) === null) return ((await sizeOf(to)) ?? 0) > 0
    if (await deletedEmpty(to)) gave?.(to)
  } catch {
    // Whatever cannot be read stays as it is.
  }
  return false
}

// The last one of each folder. They go one after another, and a disk that does not answer holds
// back only its own.
const naming = new Map<string, Promise<unknown>>()

export async function renameRecording(
  path: string,
  name: string,
  { late, took, gave }: NameHolding = {},
): Promise<string> {
  // sanitizeOutputName reads a slash as a folder, and here it is only part of the name.
  const clean = sanitizeOutputName(name.replace(/\.wav$/i, '').replaceAll('/', '-'))
  if (!clean || clean === basename(path, EXT)) return path
  const dir = dirname(path)
  // A file that moves once it is in the list moves from under whatever is being done with it. Only
  // a rename the disk already has in hand can still do that.
  const inTime = (): void => {
    if (late?.()) throw new Error('its disk answered too late')
  }
  const rename = async (): Promise<string> => {
    inTime()
    const to = await takeName(dir, clean)
    took?.(to)
    try {
      // The DJ may have just been listening to it, and Windows renames no open file.
      await releaseMediaFile(path)
      await renameWithRetry(path, to, {
        rename: async (from, at) => {
          inTime()
          await fsRename(from, at)
        },
      })
    } catch (err) {
      if (await tookItAnyway(path, to, gave)) return to
      throw err
    }
    return to
  }
  const mine = (naming.get(dir) ?? Promise.resolve()).then(rename, rename)
  naming.set(dir, mine)
  try {
    return await mine
  } finally {
    if (naming.get(dir) === mine) naming.delete(dir)
  }
}

// Where surco-rec's own header keeps each thing (native/surco-rec/src/wav.rs). It brings the
// header up to date every second, so this is how much of a recording cut short can be played.
const HEADER = 80
const DS64_DATA_AT = 28
const RATE_AT = 60
const DATA_AT = 76
const FRAME_BYTES = 6

// A header and no sound, or not even that.
export async function isEmptyRecording(path: string): Promise<boolean> {
  const at = await stat(path).catch(() => null)
  return at?.isFile() === true && at.size <= HEADER
}

export async function readRecordingLength(
  path: string,
): Promise<{ rate: number; seconds: number } | null> {
  const head = Buffer.alloc(HEADER)
  try {
    const file = await open(path, 'r')
    try {
      if ((await file.read(head, 0, HEADER, 0)).bytesRead < HEADER) return null
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
  const kind = head.toString('latin1', 0, 4)
  const rate = head.readUInt32LE(RATE_AT)
  if ((kind !== 'RIFF' && kind !== 'RF64') || !rate) return null
  const data =
    kind === 'RF64' ? Number(head.readBigUInt64LE(DS64_DATA_AT)) : head.readUInt32LE(DATA_AT)
  return { rate, seconds: data / FRAME_BYTES / rate }
}

// One that is getting its name is listed under that one too, which until then is an empty file.
type Unsettled = Recording & { reserved?: true }

export interface UnsettledLog {
  list: () => Unsettled[]
  put: (recording: Unsettled) => void
  drop: (path: string) => void
}

export const unsettledFile = (userData: string): string => join(userData, 'recordings.json')

// The recordings nobody has kept nor discarded yet, on disk from the moment each one starts:
// after a crash or a power cut it is the only trace that leads Surco back to them.
export function createUnsettledLog(file: string): UnsettledLog {
  const list = (): Unsettled[] => {
    try {
      const data: unknown = JSON.parse(readFileSync(file, 'utf8'))
      return Array.isArray(data) ? data : []
    } catch {
      return []
    }
  }
  const save = (recordings: Unsettled[]): void => {
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(recordings))
    renameSync(tmp, file)
  }
  const others = (path: string): Unsettled[] => list().filter((r) => r.path !== path)
  return {
    list,
    put: (recording) => save([...others(recording.path), recording]),
    drop: (path) => save(others(path)),
  }
}
