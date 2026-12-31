import { extname } from 'node:path'
import type { Settings } from '../shared/types'
import { runInWorker } from './worker'

const FILLED_EXTS = new Set(['.mp3', '.wav', '.aif', '.aiff', '.flac', '.m4a'])

// Only a file whose own tag can hold the grouping: ID3 for MP3, AIFF and WAV, a Vorbis comment
// for FLAC, an ilst for M4A. A WAV with nothing but an INFO list gets a new ID3 chunk that
// mirrors the list, so a program reading the chunk before the list loses none of it.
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
  // The tracks already looked at, kept from one session to the next: every launch read a library
  // of thousands from the NAS again. Null where nothing is kept or it cannot be read.
  recall: () => string | null
  remember: (text: string) => void
  log: { info: (message: string) => void; warn: (message: string) => void }
}

// The mounted volume a file lives on; null for the startup disk, which is always there.
const volumeOf = (path: string): string | null => /^\/Volumes\/[^/]+/.exec(path)?.[0] ?? null

const MAX_FAILURES = 2
const TOLD_EVERY = 10
const LOCATE_EVERY = 25
// A round cut short by quitting on a slow NAS keeps what it had looked at so far.
const REMEMBER_EVERY = 8

// What a track was when it was looked at: any change of it in Music has it looked at again.
type Looked = Record<string, { grouping: string; modified: string }>

function lookedIn(text: string | null): Looked {
  if (text === null) return {}
  try {
    const kept: unknown = JSON.parse(text)
    return typeof kept === 'object' && kept !== null && !Array.isArray(kept) ? (kept as Looked) : {}
  } catch {
    return {}
  }
}

type FileRow = MusicGrouping & { persistentId: string; modified: string }

// One round reads Music's whole library at once, then locates a few tracks at a time and reads
// and writes their files before locating the next few, each step only once the DJ is idle. A
// track is settled once for the grouping Music holds: its file written, found with a grouping of
// its own, or with no place for one. It is looked at again only when Music's grouping for it
// changes.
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
  // Read at the first round, not at launch.
  let looked: Looked | null = null
  let unsaved = false
  const keep = (): void => {
    if (!unsaved || !looked) return
    try {
      deps.remember(JSON.stringify(looked))
      unsaved = false
    } catch (err) {
      deps.log.warn(`grouping from Music, tracks looked at not kept: ${String(err)}`)
    }
  }
  const failed = (key: string): void => {
    failures.set(key, (failures.get(key) ?? 0) + 1)
  }

  const round = async (): Promise<string[]> => {
    if (!live() || !(await deps.musicRunning())) return []
    const music = (await deps.readMusic()).filter((row) => row.grouping.trim())
    looked ??= lookedIn(deps.recall())
    const earlier = looked
    const rows = music.filter((row) => {
      const before = earlier[row.persistentId]
      return (
        settled.get(row.persistentId) !== row.grouping.trim() &&
        fileless.get(row.persistentId) !== row.modified &&
        !(before?.grouping === row.grouping.trim() && before.modified === row.modified)
      )
    })
    // A Music that quit while the library was read may have been quit to edit it elsewhere.
    if (!(await deps.musicRunning())) return []
    deps.log.info(
      `grouping from Music: ${music.length} tracks with a grouping, ${rows.length} to check`,
    )
    const count = { written: 0, had: 0, unreachable: 0, busy: 0, failed: 0 }
    const written: string[] = []
    let untold: string[] = []
    const tell = (): void => {
      if (untold.length === 0) return
      deps.forget(untold)
      deps.sync(untold)
      untold = []
    }
    const gone = new Set<string>()
    const seen = new Set<string>()
    // Each file is read and written right away, a batch of tracks located at a time: on a slow
    // NAS a round reading every file first showed nothing for many minutes.
    const fill = async (rowsAt: FileRow[]): Promise<boolean> => {
      const { path } = rowsAt[0]
      const key = nfc(path)
      // Every track on the file is settled for its own grouping.
      const settle = (): void => {
        for (const { persistentId, grouping } of rowsAt) settled.set(persistentId, grouping)
      }
      const settleForGood = (): void => {
        settle()
        for (const { persistentId, grouping, modified } of rowsAt)
          earlier[persistentId] = { grouping, modified }
        unsaved = true
      }
      const volume = volumeOf(path)
      if (volume && gone.has(volume)) {
        count.unreachable++
        return true
      }
      await deps.idle()
      if (!live()) return false
      if (deps.busy(path)) {
        count.busy++
        return true
      }
      const own = await deps.readGrouping(path).catch(() => null)
      // A whole share that went away waits for the next round without counting against its
      // files; a file that could not be read on a volume that answers counts like a failed
      // write, so a dead file is not asked for on every round of the session.
      if (own === null) {
        if (volume && !(await deps.reachable(volume))) gone.add(volume)
        else failed(key)
        count.unreachable++
        return true
      }
      if (own.trim()) {
        settleForGood()
        count.had++
        return true
      }
      const [fillWith] = groupingWrites(rowsAt, new Map([[key, own]]))
      if (!fillWith) return true
      await deps.idle()
      if (!live()) return false
      if (deps.busy(path)) {
        count.busy++
        return true
      }
      try {
        if (!(await deps.stillAt(rowsAt[0].persistentId, path))) return true
        if (!(await deps.writable(path))) {
          // For this session only: tagging the file later gives it a place, and Music's date for
          // the track does not move with that.
          settle()
          return true
        }
        const write = deps.write(path, fillWith.grouping)
        landing = write
        const outcome = await write.finally(() => {
          landing = null
        })
        if (outcome === 'busy') {
          count.busy++
          return true
        }
        if (outcome === 'written') {
          count.written++
          deps.log.info(`grouping from Music written: ${path}`)
          written.push(path)
          untold.push(path)
          if (untold.length >= TOLD_EVERY) tell()
        }
        settleForGood()
      } catch (err) {
        failed(key)
        count.failed++
        deps.log.warn(`grouping from Music not written: ${path}: ${String(err)}`)
      }
      return true
    }
    chunks: for (let at = 0; at < rows.length; at += LOCATE_EVERY) {
      const some = rows.slice(at, at + LOCATE_EVERY)
      await deps.idle()
      if (!live()) break
      const paths = await deps.locate(some)
      // Two entries in Music on one file are decided together, from the file's own rows.
      const atFile = new Map<string, FileRow[]>()
      for (const row of some) {
        const path = paths.get(row.persistentId)
        if (!path) fileless.set(row.persistentId, row.modified)
        else if ((failures.get(nfc(path)) ?? 0) < MAX_FAILURES && !seen.has(nfc(path)))
          atFile.set(nfc(path), [
            ...(atFile.get(nfc(path)) ?? []),
            {
              persistentId: row.persistentId,
              path,
              grouping: row.grouping.trim(),
              modified: row.modified,
            },
          ])
      }
      for (const [key, rowsAt] of atFile) {
        seen.add(key)
        if (!(await fill(rowsAt))) break chunks
      }
      if ((at / LOCATE_EVERY) % REMEMBER_EVERY === REMEMBER_EVERY - 1) keep()
    }
    tell()
    keep()
    deps.log.info(
      `grouping from Music round ended: ${count.written} written, ${count.had} already had one, ${count.unreachable} unreachable, ${count.busy} busy, ${count.failed} failed`,
    )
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
