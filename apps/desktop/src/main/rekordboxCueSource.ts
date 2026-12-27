import { existsSync } from 'node:fs'
import type { OtherAudioFormat } from '../shared/analysisShift'
import type { GridFit, GridFitPriority } from '../shared/gridEdit'
import type { AudioLengths } from '../shared/otherAudio'
import type { LiveCues } from '../shared/types'
import { analysisShiftOf, fileFormatOf } from './analysisShiftMeasure'
import { provisionalGrid, REKORDBOX_BEAT_AFTER_RISE_MS } from './beatGrid'
import type { CueQueue, CueSource } from './cueSource'
import { CUE_WAVE_FINE_PER_SECOND } from './cueWaveFine'
import { shiftedWords } from './cueWords'
import { backupOf } from './libraryBackups'
import { wavesDrawable } from './ownAnalysis'
import { rekordboxShareDir } from './rekordboxArtwork'
import { stampOf } from './rekordboxCollection'
import {
  analysisExtPath,
  analysisSpanMs,
  cueFingerprint,
  heardStoredGrid,
  liveCuesQuery,
  readCueWaveDetail,
  readTrackCues,
  silentCues,
} from './rekordboxCues'
import { keyOf, withCollection } from './rekordboxPlaylistsIpc'
import { queuedWanted } from './rekordboxPlaylistWrite'
import { rekordboxLeadOfFile, rekordboxShiftOfFile } from './rekordboxTimeline'
import { type BeatGridOf, type GridAuditOf, sameClockAudit, shiftedFit } from './sameClockGrid'

interface AudioRow {
  FolderPath: string
  SampleRate: number | null
  Length: number
  AnalysisDataPath: string | null
}

const readAudioRow = (
  db: Parameters<Parameters<typeof withCollection>[1]>[0],
  contentId: string,
): AudioRow | undefined =>
  db
    .prepare(
      `SELECT FolderPath, SampleRate, Length, AnalysisDataPath FROM djmdContent
          WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0`,
    )
    .get(contentId) as AudioRow | undefined

export function rekordboxCueSource(host: {
  collection: () => string
  queue: CueQueue
  applyQuietly: () => void
  beatGrid: BeatGridOf
  gridAudit: GridAuditOf
  words: (file: string, priority?: 'high' | 'low' | 'renew') => Promise<Uint16Array | null>
  fine?: (file: string) => Promise<Uint8Array | null>
  fileMs?: (file: string) => Promise<number | null>
  ownAnalysed: (collection: string, contentId: string) => boolean | Promise<boolean>
}): CueSource {
  // Kept while the collection stays as it was: checking the grids of a list asks for each
  // track's row again after reading its cues, and every opening of the collection waits on the
  // main process and rewrites the shared memory file beside master.db.
  let rows: { path: string; stamp: string; byId: Map<string, AudioRow | undefined> } | undefined
  const rowsOf = (path: string): Map<string, AudioRow | undefined> => {
    const stamp = stampOf(path)
    if (rows?.path !== path || rows.stamp !== stamp) rows = { path, stamp, byId: new Map() }
    return rows.byId
  }
  const audioRowOf = async (contentId: string): Promise<AudioRow | undefined> => {
    const path = host.collection()
    const key = await keyOf(path)
    const known = rowsOf(path)
    if (!known.has(contentId))
      known.set(
        contentId,
        withCollection(path, (db) => readAudioRow(db, contentId), undefined, key),
      )
    return known.get(contentId)
  }
  const gridFit = async (
    contentId: string,
    priority: GridFitPriority = 'high',
  ): Promise<GridFit | null> => {
    const row = await audioRowOf(contentId)
    if (!row) return null
    const fit = await host.beatGrid(row.FolderPath, priority)
    if (!fit) return null
    const lead =
      (await rekordboxShiftOfFile(row.FolderPath, row.SampleRate || 44100)) +
      REKORDBOX_BEAT_AFTER_RISE_MS
    return shiftedFit(fit, lead)
  }
  return {
    trackCues: async (contentId) => {
      const path = host.collection()
      const key = await keyOf(path)
      const known = rowsOf(path)
      const read = withCollection(
        path,
        (db) => {
          known.set(contentId, readAudioRow(db, contentId))
          return readTrackCues(db, rekordboxShareDir(path), contentId, {
            // Asked only of an analysis too old to tell by itself: every grid save leaves a
            // copy of the file it replaces, so with no copy Surco never wrote there.
            ownGrid: (dat) => existsSync(backupOf(dat, 'backup')),
          })
        },
        null,
        key,
      )
      if (!read) return read
      const own = (await host.ownAnalysed(path, contentId)) ? { ownAnalysed: true as const } : {}
      // Asked only where the analysis tells its own length: without it there is nothing to
      // hold the file against.
      const row = read.analysisMs !== undefined && host.fileMs ? known.get(contentId) : null
      const fileMs = row && host.fileMs ? await host.fileMs(row.FolderPath) : null
      const format = row
        ? {
            format: await fileFormatOf(row.FolderPath, {
              analysisMs: read.analysisMs,
              fileMs: fileMs ?? undefined,
            }),
          }
        : {}
      return { ...read, ...own, ...(fileMs ? { fileMs } : {}), ...format }
    },
    lengthsOf: async (contentIds) => {
      const path = host.collection()
      const fileMs = host.fileMs
      if (!fileMs) return {}
      const spans = withCollection(
        path,
        (db) => {
          const row = db.prepare(
            `SELECT FolderPath, AnalysisDataPath FROM djmdContent
                WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0`,
          )
          const share = rekordboxShareDir(path)
          return contentIds.flatMap((id) => {
            const found = row.get(id) as
              | { FolderPath: string; AnalysisDataPath: string | null }
              | undefined
            const analysisMs = found ? analysisSpanMs(share, found.AnalysisDataPath) : null
            return found && analysisMs !== null ? [{ id, file: found.FolderPath, analysisMs }] : []
          })
        },
        [],
        await keyOf(path),
      )
      // fileMs reads headers through its own short queue, so a crate does not run them at once.
      const lengths = await Promise.all(
        spans.map(
          async ({
            id,
            file,
            analysisMs,
          }): Promise<[string, AudioLengths & { format?: OtherAudioFormat }]> => {
            const ms = await fileMs(file).catch(() => null)
            if (!ms) return [id, { analysisMs }]
            return [
              id,
              {
                analysisMs,
                fileMs: ms,
                format: await fileFormatOf(file, { analysisMs, fileMs: ms }),
              },
            ]
          },
        ),
      )
      return Object.fromEntries(lengths)
    },
    liveCues: async (contentIds) => {
      const path = host.collection()
      return withCollection(
        path,
        (db) => {
          const exists = db.prepare(
            `SELECT 1 FROM djmdContent WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0`,
          )
          const cuesOf = liveCuesQuery(db)
          const out: Record<string, LiveCues> = {}
          for (const id of contentIds) {
            if (!exists.get(id)) continue
            const cues = cuesOf(id)
            out[id] = { cues, fingerprint: cueFingerprint(cues) }
          }
          return out
        },
        {},
        await keyOf(path),
      )
    },
    silentCues: async (contentIds) => {
      const path = host.collection()
      return withCollection(
        path,
        (db) =>
          silentCues(db, rekordboxShareDir(path), contentIds, (contentId) => {
            const op = host.queue.cuesOp(contentId)
            if (!op || (op.wanted === undefined && op.drops === undefined)) return undefined
            if (op.wanted) return op.wanted
            const read = readTrackCues(db, rekordboxShareDir(path), contentId, { wave: false })
            return read ? (queuedWanted(op, read) ?? read.cues) : undefined
          }),
        {},
        await keyOf(path),
      )
    },
    analysisShift: async (contentId, priority) => {
      const row = await audioRowOf(contentId)
      const ext = row && analysisExtPath(rekordboxShareDir(host.collection()), row.AnalysisDataPath)
      if (!row || !ext) return null
      const track = { file: row.FolderPath, ext, sampleRate: row.SampleRate || 44100 }
      const shift = await analysisShiftOf(track, priority, host.words)
      if (!shift?.sure) return shift
      // Recolocar writes today's wave under the moved cues: a file whose wave cannot be drawn
      // would have its save refused, so the editor offers Revisada instead.
      const fileMs = (await host.fileMs?.(row.FolderPath).catch(() => null)) ?? 0
      return (await wavesDrawable(row.FolderPath, fileMs))
        ? shift
        : { ...shift, relocatable: false }
    },
    waveDetail: async (contentId) => {
      const path = host.collection()
      return withCollection(
        path,
        (db) => readCueWaveDetail(db, rekordboxShareDir(path), contentId),
        null,
        await keyOf(path),
      )
    },
    fineWave: async (contentId) => {
      const row = await audioRowOf(contentId)
      const levels = row && host.fine ? await host.fine(row.FolderPath) : null
      if (!row || !levels) return null
      return {
        levels,
        perSecond: CUE_WAVE_FINE_PER_SECOND,
        startMs: await rekordboxShiftOfFile(row.FolderPath, row.SampleRate || 44100),
      }
    },
    dropInput: async () => null,
    auditionLead: async (contentId) => {
      const path = host.collection()
      const file = withCollection(
        path,
        (db) =>
          (
            db
              .prepare(
                `SELECT FolderPath FROM djmdContent WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0`,
              )
              .get(contentId) as { FolderPath: string } | undefined
          )?.FolderPath ?? null,
        null,
        await keyOf(path),
      )
      return file ? rekordboxLeadOfFile(file) : 0
    },
    deckLead: async (contentId) => {
      const row = await audioRowOf(contentId)
      return row ? rekordboxShiftOfFile(row.FolderPath, row.SampleRate || 44100) : 0
    },
    surcoGrid: async (contentId, priority) => {
      const row = await audioRowOf(contentId)
      if (!row) return null
      const fit = await host.beatGrid(row.FolderPath, priority)
      if (!fit) return null
      const shiftMs = await rekordboxShiftOfFile(row.FolderPath, row.SampleRate || 44100)
      const words = await host.words(row.FolderPath, priority)
      return {
        bpm: fit.bpm,
        grid: provisionalGrid(fit, shiftMs, row.Length * 1000),
        words: words && shiftedWords(words, shiftMs),
      }
    },
    gridFit: (contentId, priority) => gridFit(contentId, priority),
    gridAudit: async (contentId, beats, priority, asWritten = false) => {
      const row = await audioRowOf(contentId)
      if (!row) return null
      const leadMs = await rekordboxShiftOfFile(row.FolderPath, row.SampleRate || 44100)
      // A grid Surco would write goes in with every fraction at zero, so it is heard as asked even
      // where its beats are the stored milliseconds.
      const heard = asWritten
        ? beats
        : heardStoredGrid(rekordboxShareDir(host.collection()), row.AnalysisDataPath, beats)
      return sameClockAudit(row.FolderPath, heard, host.gridAudit, priority, leadMs, beats)
    },
    queuedWanted: async (contentId, op) => {
      const path = host.collection()
      const read = withCollection(
        path,
        (db) => readTrackCues(db, rekordboxShareDir(path), contentId, { wave: false }),
        null,
        await keyOf(path),
      )
      return read ? (queuedWanted(op, read) ?? read.cues) : []
    },
    queue: host.queue,
    applyQuietly: host.applyQuietly,
  }
}
