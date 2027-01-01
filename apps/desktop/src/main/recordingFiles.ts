import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { access, open, stat } from 'node:fs/promises'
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

export async function renameRecording(path: string, name: string): Promise<string> {
  // sanitizeOutputName reads a slash as a folder, and here it is only part of the name.
  const clean = sanitizeOutputName(name.replace(/\.wav$/i, '').replaceAll('/', '-'))
  if (!clean || clean === basename(path, EXT)) return path
  let to = join(dirname(path), clean + EXT)
  for (let n = 2; await exists(to); n++) to = join(dirname(path), `${clean} ${n}${EXT}`)
  // The DJ may have just been listening to it, and Windows renames no open file.
  await releaseMediaFile(path)
  await renameWithRetry(path, to)
  return to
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

export interface UnsettledLog {
  list: () => Recording[]
  put: (recording: Recording) => void
  drop: (path: string) => void
}

// The recordings nobody has kept nor discarded yet, on disk from the moment each one starts:
// after a crash or a power cut it is the only trace that leads Surco back to them.
export function createUnsettledLog(file: string): UnsettledLog {
  const list = (): Recording[] => {
    try {
      const data: unknown = JSON.parse(readFileSync(file, 'utf8'))
      return Array.isArray(data) ? data : []
    } catch {
      return []
    }
  }
  const save = (recordings: Recording[]): void => {
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(recordings))
    renameSync(tmp, file)
  }
  const others = (path: string): Recording[] => list().filter((r) => r.path !== path)
  return {
    list,
    put: (recording) => save([...others(recording.path), recording]),
    drop: (path) => save(others(path)),
  }
}
