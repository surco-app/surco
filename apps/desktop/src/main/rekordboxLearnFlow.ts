import type Database from 'better-sqlite3-multiple-ciphers'
import { autoCue, type TasteTrack } from '../shared/autoCue'
import { findDrops } from '../shared/cueRules'
import type { LearnTrack } from '../shared/learnFlow'
import { refusalTrackOf } from '../shared/proposalRefusals'
import { rekordboxShareDir } from './rekordboxArtwork'
import { readCueWaveDetail, readTrackCues } from './rekordboxCues'
import { openRekordboxDb } from './rekordboxDb'
import { keyOf } from './rekordboxPlaylistsIpc'
import { markedIds } from './rekordboxReads'
import { rekordboxStampMs, statementOf } from './rekordboxRows'
import { readRekordbox } from './worker'

type Db = InstanceType<typeof Database>

export interface CollectionMarks {
  learn: LearnTrack[]
  taste: TasteTrack[]
}

// The newest change rekordbox made to a track's cues. Each row carries its own offset, so
// they are compared as instants, not as text. Deleted cue rows count too: taking a drop away
// is a change, and a row kept as deleted may be its only trace.
function cuesChangedAt(db: Db, contentId: string): string | undefined {
  const stamps = (
    statementOf(db, 'SELECT updated_at FROM djmdCue WHERE ContentID = ?').all(contentId) as {
      updated_at: string | null
    }[]
  ).map((r) => r.updated_at)
  try {
    const list = statementOf(db, 'SELECT updated_at FROM contentCue WHERE ContentID = ?').all(
      contentId,
    ) as { updated_at: string | null }[]
    stamps.push(...list.map((r) => r.updated_at))
  } catch {
    // Reading the marks never needed this table: a collection without it is still read, dated
    // by its cue rows alone.
  }
  const newest = Math.max(0, ...stamps.map((s) => rekordboxStampMs(s ?? '')))
  return newest > 0 ? new Date(newest).toISOString() : undefined
}

export async function readCollectionMarks(
  db: Db,
  shareDir: string,
  pause: () => Promise<void>,
  queued: (contentId: string) => boolean = () => false,
): Promise<CollectionMarks> {
  const out: CollectionMarks = { learn: [], taste: [] }
  for (const contentId of markedIds(db)) {
    await pause()
    const read = readTrackCues(db, shareDir, contentId, { wave: false })
    if (!read?.analysed) continue
    out.learn.push({
      beats: read.grid.map((b) => b.ms),
      cues: read.cues.map(({ ms, kind, color }) => ({ ms, kind, color })),
      strong: read.strong,
      phrases: read.phrases,
      soundFromMs: read.soundFromMs,
    })
    // A memory loop is kept apart in the editor and never read as a drop there: a lesson from
    // rekordbox must say what an edit of the same cues would.
    const drops = findDrops(
      read.cues.filter((c) => c.kind === 0 && !c.loop).map((c) => c.ms),
      read.cues.filter((c) => c.kind !== 0).map((c) => c.ms),
    )
    const words = drops.length > 0 ? readCueWaveDetail(db, shareDir, contentId) : null
    const lesson =
      words && autoCue.tasteTrackOf({ grid: read.grid, phrases: read.phrases, words }, drops)
    if (!lesson) continue
    // Named as the editor names its edits, from the same read length, so the reading meets the
    // edit of the same track whatever its key.
    const track = { ...lesson, track: refusalTrackOf(contentId, read.durationMs) }
    // A save of Surco still waiting in the queue is newer than any change rekordbox made
    // meanwhile: undated, the reading loses to the edit, as the save will land over it.
    out.taste.push(
      queued(contentId) ? track : { ...track, changedAt: cuesChangedAt(db, contentId) },
    )
  }
  return out
}

export function markedTracks(path: string, key?: string): Promise<number> {
  return readRekordbox(path, key, 'marked', undefined)
}

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

export async function readCollectionMarksAt(
  path: string,
  rest: () => Promise<void> = async () => {},
  queued?: (contentId: string) => boolean,
): Promise<CollectionMarks | null> {
  if (!path) return null
  const key = await keyOf(path)
  const db = openRekordboxDb(path, key ? { readonly: true, key } : { readonly: true })
  if (!db) return null
  try {
    return await readCollectionMarks(
      db,
      rekordboxShareDir(path),
      async () => {
        await nextTurn()
        await rest()
      },
      queued,
    )
  } finally {
    db.close()
  }
}
