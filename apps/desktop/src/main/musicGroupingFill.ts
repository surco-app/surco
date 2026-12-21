import { extname } from 'node:path'
import type { Settings } from '../shared/types'
import { runInWorker } from './worker'

const FILLED_EXTS = new Set(['.mp3', '.wav', '.aif', '.aiff', '.flac', '.m4a'])

// Only a file whose own tag can hold the grouping: ID3 for MP3, AIFF and WAV, a Vorbis comment
// for FLAC, an ilst for M4A. A WAV with nothing but an INFO list would get a new chunk, which
// mirrors only the fields setTagFields knows: a program reading the chunk before the list would
// stop seeing the rest. A write nobody asked for leaves such a file alone.
export async function groupingFillWritable(path: string): Promise<boolean> {
  if (!FILLED_EXTS.has(extname(path).toLowerCase())) return false
  return runInWorker<boolean>({ type: 'groupingHome', file: path })
}

export interface MusicGrouping {
  path: string
  grouping: string
}

const nfc = (path: string): string => path.normalize('NFC')

// Music's grouping for each file whose own read came back empty. fileGrouping is keyed by the
// NFC path: Music and the disk may spell one name in different normal forms. A file missing
// from it was not read, and waits for a later round.
export function groupingWrites(
  rows: MusicGrouping[],
  fileGrouping: ReadonlyMap<string, string>,
): MusicGrouping[] {
  const byFile = new Map<string, MusicGrouping | null>()
  for (const row of rows) {
    const grouping = row.grouping.trim()
    if (!grouping) continue
    const key = nfc(row.path)
    const seen = byFile.get(key)
    if (seen === undefined) byFile.set(key, { path: row.path, grouping })
    // Two entries on one file disagreeing: neither says what the file is.
    else if (seen !== null && seen.grouping !== grouping) byFile.set(key, null)
  }
  return [...byFile].flatMap(([key, row]) =>
    row && fileGrouping.get(key)?.trim() === '' ? [row] : [],
  )
}

// Music is in the DJ's setup when it is one of the sources on the rail or the destination of
// conversions; otherwise its library is none of Surco's business.
export function groupingFillEnabled(
  platform: NodeJS.Platform,
  settings: Pick<Settings, 'hiddenSources' | 'addToAppleMusic'>,
): boolean {
  return (
    platform === 'darwin' &&
    (settings.addToAppleMusic || !settings.hiddenSources.includes('appleMusic'))
  )
}

export interface MusicTrackGrouping {
  persistentId: string
  grouping: string
  modified: string
}

export interface GroupingFillDeps {
  enabled: () => boolean
  musicRunning: () => Promise<boolean>
  // Every track of Music's with a grouping; no file is resolved here.
  readMusic: () => Promise<MusicTrackGrouping[]>
  // Where each of a few tracks' files is: asks the NAS, behind the DJ's own reads of Music.
  locate: (tracks: MusicTrackGrouping[]) => Promise<Map<string, string>>
  // A deck holds the file, or a conversion or another write is on it.
  busy: (path: string) => boolean
  writable: (path: string) => Promise<boolean>
  // The file's own grouping now, '' for none; null when the file could not be read.
  readGrouping: (path: string) => Promise<string | null>
  // busy: something took the file between the round's check and the write; tried next round.
  write: (path: string, grouping: string) => Promise<'written' | 'unchanged' | 'busy'>
  forget: (paths: string[]) => void
  sync: (paths: string[]) => void
  idle: () => Promise<void>
  // Whether a mounted volume answers at all, asked once a file on it could not be read.
  reachable: (volume: string) => Promise<boolean>
  // Whether Music still plays this file for the track, asked right before writing it.
  stillAt: (persistentId: string, path: string) => Promise<boolean>
}

// The mounted volume a file lives on; null for the startup disk, which is always there.
const volumeOf = (path: string): string | null => /^\/Volumes\/[^/]+/.exec(path)?.[0] ?? null

const MAX_FAILURES = 2
const TOLD_EVERY = 10
const LOCATE_EVERY = 25

// One round reads Music's whole library at once, then locates and reads the files a few at a
// time, each step only once the DJ is idle. A track is settled once for the grouping Music
// holds: its file written, found with a grouping of its own, or with no place for one. It is
// looked at again only when Music's grouping for it changes.
export interface GroupingFill {
  round: () => Promise<string[]>
  // A write is landing now.
  pending: () => boolean
  // No other write starts; resolves once the one landing now, if any, is done.
  stop: () => Promise<void>
}

export function createGroupingFill(deps: GroupingFillDeps): GroupingFill {
  let stopped = false
  let landing: Promise<unknown> | null = null
  const live = (): boolean => !stopped && deps.enabled()
  const settled = new Map<string, string>()
  const failures = new Map<string, number>()
  // Tracks that resolved to no file (streamed, or lost by Music), by the modified date they
  // had: asked again only once Music changes them.
  const fileless = new Map<string, string>()
  const failed = (key: string): void => {
    failures.set(key, (failures.get(key) ?? 0) + 1)
  }

  const round = async (): Promise<string[]> => {
    if (!live() || !(await deps.musicRunning())) return []
    const rows = (await deps.readMusic()).filter(
      (row) =>
        row.grouping.trim() &&
        settled.get(row.persistentId) !== row.grouping.trim() &&
        fileless.get(row.persistentId) !== row.modified,
    )
    // A Music that quit while the library was read may have been quit to edit it elsewhere.
    if (!(await deps.musicRunning())) return []
    const located: (MusicGrouping & { persistentId: string })[] = []
    for (let at = 0; at < rows.length; at += LOCATE_EVERY) {
      const some = rows.slice(at, at + LOCATE_EVERY)
      await deps.idle()
      if (!live()) return []
      const paths = await deps.locate(some)
      for (const row of some) {
        const path = paths.get(row.persistentId)
        if (!path) fileless.set(row.persistentId, row.modified)
        else if ((failures.get(nfc(path)) ?? 0) < MAX_FAILURES)
          located.push({ persistentId: row.persistentId, path, grouping: row.grouping.trim() })
      }
    }
    const atFile = new Map<string, typeof located>()
    for (const row of located)
      atFile.set(nfc(row.path), [...(atFile.get(nfc(row.path)) ?? []), row])
    // Every track on the file is settled for its own grouping.
    const settle = (key: string): void => {
      for (const row of atFile.get(key) ?? []) settled.set(row.persistentId, row.grouping)
    }
    const fileGrouping = new Map<string, string>()
    const gone = new Set<string>()
    for (const row of located) {
      const key = nfc(row.path)
      const volume = volumeOf(row.path)
      if (fileGrouping.has(key) || (volume && gone.has(volume))) continue
      await deps.idle()
      if (!live()) return []
      if (deps.busy(row.path)) continue
      const own = await deps.readGrouping(row.path).catch(() => null)
      // A whole share that went away waits for the next round without counting against its
      // files; a file that could not be read on a volume that answers counts like a failed
      // write, so a dead file is not asked for on every round of the session.
      if (own === null) {
        if (volume && !(await deps.reachable(volume))) gone.add(volume)
        else failed(key)
        continue
      }
      fileGrouping.set(key, own)
      if (own.trim()) settle(key)
    }
    const written: string[] = []
    let untold: string[] = []
    const tell = (): void => {
      if (untold.length === 0) return
      deps.forget(untold)
      deps.sync(untold)
      untold = []
    }
    for (const { path, grouping } of groupingWrites(located, fileGrouping)) {
      const key = nfc(path)
      await deps.idle()
      if (!live()) break
      if (deps.busy(path)) continue
      try {
        const owner = atFile.get(key)?.[0]?.persistentId
        if (!owner || !(await deps.stillAt(owner, path))) continue
        if (!(await deps.writable(path))) {
          settle(key)
          continue
        }
        const write = deps.write(path, grouping)
        landing = write
        const outcome = await write.finally(() => {
          landing = null
        })
        if (outcome === 'busy') continue
        if (outcome === 'written') {
          written.push(path)
          untold.push(path)
          if (untold.length >= TOLD_EVERY) tell()
        }
        settle(key)
      } catch {
        failed(key)
      }
    }
    tell()
    return written
  }
  return {
    round,
    pending: () => landing !== null,
    stop: async () => {
      stopped = true
      await landing?.catch(() => undefined)
    },
  }
}
