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

export interface GroupingFillDeps {
  enabled: () => boolean
  musicRunning: () => Promise<boolean>
  readMusic: () => Promise<MusicGrouping[]>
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
}

// The mounted volume a file lives on; null for the startup disk, which is always there.
const volumeOf = (path: string): string | null => /^\/Volumes\/[^/]+/.exec(path)?.[0] ?? null

const MAX_FAILURES = 2
const TOLD_EVERY = 10

// One round reads Music's whole library at once and then goes file by file, each step only
// once the DJ is idle. A file is settled once for the grouping Music holds: written, found
// with a grouping of its own, or with no place for one. It is looked at again only when
// Music's grouping for it changes.
export function createGroupingFill(deps: GroupingFillDeps): { round: () => Promise<string[]> } {
  const settled = new Map<string, string>()
  const failures = new Map<string, number>()
  const open = (row: MusicGrouping): boolean =>
    settled.get(nfc(row.path)) !== row.grouping.trim() &&
    (failures.get(nfc(row.path)) ?? 0) < MAX_FAILURES

  const round = async (): Promise<string[]> => {
    if (!deps.enabled() || !(await deps.musicRunning())) return []
    const rows = (await deps.readMusic()).filter(open)
    // A Music that quit while the library was read may have been quit to edit it elsewhere.
    if (!(await deps.musicRunning())) return []
    const fileGrouping = new Map<string, string>()
    const gone = new Set<string>()
    for (const row of rows) {
      const key = nfc(row.path)
      const volume = volumeOf(row.path)
      if (fileGrouping.has(key) || (volume && gone.has(volume))) continue
      await deps.idle()
      if (!deps.enabled()) return []
      if (deps.busy(row.path)) continue
      const own = await deps.readGrouping(row.path).catch(() => null)
      // A whole share that went away waits for the next round without counting against its
      // files; a file that could not be read on a volume that answers counts like a failed
      // write, so a dead file is not asked for on every round of the session.
      if (own === null) {
        if (volume && !(await deps.reachable(volume))) gone.add(volume)
        else failures.set(key, (failures.get(key) ?? 0) + 1)
        continue
      }
      fileGrouping.set(key, own)
      if (own.trim()) settled.set(key, row.grouping.trim())
    }
    const written: string[] = []
    let untold: string[] = []
    const tell = (): void => {
      if (untold.length === 0) return
      deps.forget(untold)
      deps.sync(untold)
      untold = []
    }
    for (const { path, grouping } of groupingWrites(rows, fileGrouping)) {
      const key = nfc(path)
      await deps.idle()
      if (!deps.enabled()) break
      if (deps.busy(path)) continue
      try {
        if (!(await deps.writable(path))) {
          settled.set(key, grouping)
          continue
        }
        const outcome = await deps.write(path, grouping)
        if (outcome === 'busy') continue
        if (outcome === 'written') {
          written.push(path)
          untold.push(path)
          if (untold.length >= TOLD_EVERY) tell()
        }
        settled.set(key, grouping)
      } catch {
        failures.set(key, (failures.get(key) ?? 0) + 1)
      }
    }
    tell()
    return written
  }
  return { round }
}
