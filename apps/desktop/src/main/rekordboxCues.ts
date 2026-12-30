import { randomInt, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type Database from 'better-sqlite3-multiple-ciphers'
import {
  type FlowPhrase,
  type PhraseSection,
  phraseKindOf,
  phraseLabelOf,
} from '../shared/cueFlows'
import { CUE_GRID_TOLERANCE } from '../shared/cueGrid'
import { type CueChangeSet, firstBeatOf, type StrongPart, strongParts } from '../shared/cueRules'
import { gridFingerprint } from '../shared/gridEdit'
import type { CueWaveColumn, TrackCueRow, TrackCues } from '../shared/types'
import {
  anlzSections,
  beatGrid,
  colorWave,
  colorWaveSpanMs,
  colorWaveWords,
  heardBeats,
  phrases,
  soundEndMs,
  soundStartMs,
  wavePreview,
} from './anlz'
import { insideShare } from './rekordboxDb'
import { rekordboxStamp, statementOf, takeLocalUsn, unusedRowId } from './rekordboxRows'

type Db = InstanceType<typeof Database>

export function cueFingerprint(cues: TrackCueRow[]): string {
  return cues
    .map((c) => `${c.id}|${c.kind}|${c.ms}|${c.color ?? ''}`)
    .sort()
    .join(';')
}

export function liveCuesQuery(db: Db): (contentId: string) => TrackCueRow[] {
  const statement = db.prepare(
    `SELECT ID, InMsec, OutMsec, Kind, ColorTableIndex FROM djmdCue
      WHERE ContentID = ? AND coalesce(rb_local_deleted, 0) = 0`,
  )
  return (contentId) =>
    (
      statement.all(contentId) as {
        ID: string
        InMsec: number
        OutMsec: number | null
        Kind: number
        ColorTableIndex: number | null
      }[]
    ).map((r) => ({
      id: String(r.ID),
      ms: r.InMsec,
      kind: r.Kind,
      color: r.ColorTableIndex,
      ...(r.OutMsec !== null && r.OutMsec !== -1 ? { loop: true } : {}),
    }))
}

export function liveCues(db: Db, contentId: string): TrackCueRow[] {
  return liveCuesQuery(db)(contentId)
}

export function readLiveCues(
  db: Db,
  contentId: string,
): { cues: TrackCueRow[]; fingerprint: string } | null {
  const row = db
    .prepare('SELECT 1 FROM djmdContent WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0')
    .get(contentId)
  if (!row) return null
  const cues = liveCues(db, contentId)
  return { cues, fingerprint: cueFingerprint(cues) }
}

// A cue this close to a beat is a cue on that beat, whatever tolerance the DJ picked.
const ON_BEAT_MS = Math.max(...CUE_GRID_TOLERANCE)

export function silentCues(
  db: Db,
  shareDir: string,
  contentIds: string[],
  // The cues a save still waiting in the queue will leave, for a track that has one: the DJ
  // who moved a cue out of the silence with rekordbox open must not be told it is still there.
  queuedOf: (
    contentId: string,
    live: TrackCueRow[],
  ) => { id?: string; ms: number }[] | undefined = () => undefined,
): Record<string, number> {
  const pathOf = db.prepare(
    `SELECT AnalysisDataPath FROM djmdContent WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0`,
  )
  const cuesOf = liveCuesQuery(db)
  const out: Record<string, number> = {}
  for (const id of contentIds) {
    // A file rekordbox is writing while this reads can be cut short: that track goes unread,
    // the others of the batch still are.
    try {
      const live = cuesOf(id)
      const loops = new Set(live.filter((c) => c.loop).map((c) => c.id))
      const cues = (queuedOf(id, live) ?? live).filter((c) => !(c.id && loops.has(c.id)))
      const path = (pathOf.get(id) as { AnalysisDataPath: string | null } | undefined)
        ?.AnalysisDataPath
      if (cues.length === 0 || !path) continue
      const dat = resolve(shareDir, `.${path}`)
      if (!insideShare(shareDir, dat)) continue
      const ext = read(dat.replace(/\.DAT$/, '.EXT'))
      const soundFromMs = (ext && soundStartMs(ext)) ?? undefined
      const file = soundFromMs === undefined ? null : read(dat)
      if (!file) continue
      const beats = beatGrid(file).map((b) => b.ms)
      if (beats.length === 0) continue
      const before = firstBeatOf({ beats, soundFromMs }) - Math.min(...cues.map((c) => c.ms))
      if (before > ON_BEAT_MS) out[id] = before
    } catch {}
  }
  return out
}

function read(path: string): Buffer | null {
  return existsSync(path) ? readFileSync(path) : null
}

// The EXT beside a track's analysis, never one outside the share folder.
export function analysisExtPath(shareDir: string, analysisPath: string | null): string | null {
  if (!analysisPath) return null
  const datPath = resolve(shareDir, `.${analysisPath}`)
  return insideShare(shareDir, datPath) ? datPath.replace(/\.DAT$/, '.EXT') : null
}

// The length the analysis was made on, as readTrackCues gives it in analysisMs, read from the
// EXT alone: a save checks it per track and must not parse grid, phrases and wave for it.
export function analysisSpanMs(shareDir: string, analysisPath: string | null): number | null {
  if (!analysisPath) return null
  const datPath = resolve(shareDir, `.${analysisPath}`)
  if (!insideShare(shareDir, datPath)) return null
  try {
    const ext = read(datPath.replace(/\.DAT$/, '.EXT'))
    return ext ? colorWaveSpanMs(ext) : null
  } catch {
    return null
  }
}

// The grid rekordbox stores is heard on the beats it laid, PQTZ with the fractions of PQT2, but
// only when the beats asked are that very grid, under the editor's cut first beat at 0 too. Any
// other grid is one a save would write in whole milliseconds, and is heard as asked. What
// identifies, compares or writes a grid never sees these beats.
export function heardStoredGrid(
  shareDir: string,
  analysisPath: string | null,
  beats: number[],
): number[] {
  if (!analysisPath) return beats
  const datPath = resolve(shareDir, `.${analysisPath}`)
  if (!insideShare(shareDir, datPath)) return beats
  // A file rekordbox removes or replaces between the check and the read fails to read: the grid is
  // heard as asked. One cut short reads as fewer beats than were asked, and is heard as asked too.
  try {
    const dat = read(datPath)
    if (!dat) return beats
    const stored = beatGrid(dat).map((b) => b.ms)
    const cut = beats.length === stored.length + 1 && beats[0] === 0 ? 1 : 0
    if (
      stored.length === 0 ||
      beats.length !== stored.length + cut ||
      stored.some((ms, i) => beats[i + cut] !== ms)
    )
      return beats
    return [...beats.slice(0, cut), ...heardBeats(dat, read(datPath.replace(/\.DAT$/, '.EXT')))]
  } catch {
    return beats
  }
}

interface Analysis {
  grid: { ms: number; beat: number }[]
  strong: StrongPart[]
  phrases: FlowPhrase[]
  sections: PhraseSection[]
  wave: CueWaveColumn[] | null
  spanMs: number | null
  soundFromMs?: number
  soundToMs?: number
}

function analyse(
  shareDir: string,
  analysisPath: string | null,
  withWave: boolean,
): Analysis | null {
  if (!analysisPath) return null
  const datPath = resolve(shareDir, `.${analysisPath}`)
  if (!insideShare(shareDir, datPath)) return null
  const dat = read(datPath)
  if (!dat) return null
  const grid = beatGrid(dat).map((b) => ({ ms: b.ms, beat: b.beat, bpm: b.bpm }))
  if (grid.length === 0) return null
  const ext = read(datPath.replace(/\.DAT$/, '.EXT'))
  const sections = ext ? phrases(ext) : null
  const strong = sections
    ? strongParts(
        sections.mood,
        sections.entries,
        grid.map((b) => b.ms),
      )
    : []
  const phraseList: FlowPhrase[] = sections
    ? sections.entries.flatMap((p) => {
        const kind = phraseKindOf(sections.mood, p.kind)
        const at = grid[p.beat - 1]
        return kind && at ? [{ ms: at.ms, kind }] : []
      })
    : []
  const sectionList: PhraseSection[] = sections
    ? sections.entries.flatMap((p) => {
        const kind = phraseKindOf(sections.mood, p.kind)
        const label = phraseLabelOf(sections.mood, p.kind)
        const at = grid[p.beat - 1]
        return kind && label && at ? [{ ms: at.ms, label, kind }] : []
      })
    : []
  const spanMs = ext ? colorWaveSpanMs(ext) : null
  const soundFromMs = (ext && soundStartMs(ext)) ?? undefined
  const soundToMs = (ext && soundEndMs(ext)) ?? undefined
  const found = {
    grid,
    strong,
    phrases: phraseList,
    sections: sectionList,
    spanMs,
    soundFromMs,
    soundToMs,
  }
  return { ...found, wave: withWave ? buildWave(dat, ext) : null }
}

function buildWave(dat: Buffer, ext: Buffer | null): CueWaveColumn[] | null {
  try {
    const preview = wavePreview(dat, 400)
    return (
      (ext ? colorWave(ext) : null) ?? (preview ? preview.map((h) => ({ h, rgb: null })) : null)
    )
  } catch {
    return null
  }
}

// The bit of Analysed rekordbox sets on a track whose grid the DJ locked.
export const GRID_LOCK = 0x80

// Surco saves a grid in whole milliseconds, so the fractions rekordbox keeps beside each beat
// (PQT2, in the EXT file) are all zero on a grid of Surco's. rekordbox's own analysis and a
// grid the DJ moved by hand leave fractions there. Null when the file keeps no fractions.
function wholeMilliseconds(ext: Buffer | null): boolean | null {
  const found = ext ? anlzSections(ext).find((s) => s.tag === 'PQT2') : undefined
  if (!ext || !found) return null
  const section = ext.subarray(found.start, found.start + found.length)
  if (section.length < 44) return null
  const from = section.readUInt32BE(4)
  const count = Math.min(section.readUInt32BE(40), Math.floor((section.length - from) / 2))
  if (count <= 0) return null
  for (let i = 0; i < count; i++) if (section.readUInt16BE(from + i * 2) !== 0) return false
  return true
}

// The grid itself says who wrote it where it can: the copy Surco leaves of the file it
// replaces is still there after the DJ puts their own grid back, and is not there on another
// Mac. It is asked only of an older analysis, which keeps no fractions to tell by.
function lockedByDj(
  shareDir: string,
  row: { AnalysisDataPath: string | null; Analysed: number | null },
  ownGrid: ((datPath: string) => boolean) | undefined,
): boolean {
  if (!ownGrid || !row.AnalysisDataPath || ((row.Analysed ?? 0) & GRID_LOCK) === 0) return false
  const dat = resolve(shareDir, `.${row.AnalysisDataPath}`)
  if (!insideShare(shareDir, dat)) return false
  const whole = wholeMilliseconds(read(dat.replace(/\.DAT$/, '.EXT')))
  return whole === null ? !ownGrid(dat) : !whole
}

export function readTrackCues(
  db: Db,
  shareDir: string,
  contentId: string,
  options: { wave?: boolean; ownGrid?: (datPath: string) => boolean } = {},
): TrackCues | null {
  const row = db
    .prepare(
      `SELECT AnalysisDataPath, Length, Analysed FROM djmdContent
        WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0`,
    )
    .get(contentId) as
    | { AnalysisDataPath: string | null; Length: number; Analysed: number | null }
    | undefined
  if (!row) return null
  const cues = liveCues(db, contentId)
  const base = { contentId, cues, durationMs: row.Length * 1000, fingerprint: cueFingerprint(cues) }
  let analysis: Analysis | null = null
  try {
    analysis = analyse(shareDir, row.AnalysisDataPath, options.wave !== false)
  } catch {
    analysis = null
  }
  if (!analysis)
    return {
      ...base,
      analysed: false,
      grid: [],
      gridFingerprint: '',
      strong: [],
      phrases: [],
      sections: [],
      wave: null,
    }
  const { spanMs, ...found } = analysis
  return {
    ...base,
    durationMs: spanMs ?? base.durationMs,
    ...(spanMs !== null ? { analysisMs: spanMs } : {}),
    analysed: true,
    ...found,
    gridFingerprint: gridFingerprint(found.grid),
    ...(lockedByDj(shareDir, row, options.ownGrid) ? { gridLockedByDj: true as const } : {}),
  }
}

export function readCueWaveDetail(db: Db, shareDir: string, contentId: string): Uint16Array | null {
  const row = db
    .prepare(
      `SELECT AnalysisDataPath FROM djmdContent
        WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0`,
    )
    .get(contentId) as { AnalysisDataPath: string | null } | undefined
  if (!row?.AnalysisDataPath) return null
  const datPath = resolve(shareDir, `.${row.AnalysisDataPath}`)
  if (!insideShare(shareDir, datPath)) return null
  try {
    const ext = read(datPath.replace(/\.DAT$/, '.EXT'))
    return ext ? colorWaveWords(ext) : null
  } catch {
    return null
  }
}

const CUE_JSON_KEYS = [
  'ID',
  'ContentID',
  'ContentUUID',
  'InMsec',
  'InFrame',
  'InMpegFrame',
  'InMpegAbs',
  'OutMsec',
  'OutFrame',
  'OutMpegFrame',
  'OutMpegAbs',
  'Kind',
  'Color',
  'UUID',
  'created_at',
  'updated_at',
] as const

const randomCueId = (): string => String(randomInt(100, 2 ** 32))

const isoOf = (stamp: unknown): unknown =>
  typeof stamp === 'string' ? stamp.replace(' ', 'T').replace(/ ([+-]\d\d:\d\d)$/, '$1') : stamp

function liveEntries(db: Db, contentId: string): Record<string, unknown>[] {
  return (
    statementOf(
      db,
      `SELECT ${CUE_JSON_KEYS.join(', ')} FROM djmdCue
          WHERE ContentID = ? AND coalesce(rb_local_deleted, 0) = 0`,
    ).all(contentId) as Record<string, unknown>[]
  ).map((e) => ({ ...e, created_at: isoOf(e.created_at), updated_at: isoOf(e.updated_at) }))
}

const frameOf = (ms: number): number => Math.floor((ms * 150) / 1000)

function changedEntries(
  cues: string | null,
  changes: CueChangeSet,
  inserted: Record<string, string | number | null>[],
  iso: string,
): Record<string, unknown>[] {
  const gone = new Set(changes.remove)
  const entries = (cues ? (JSON.parse(cues) as Record<string, unknown>[]) : []).filter(
    (e) => !gone.has(String(e.ID)),
  )
  for (const u of changes.update) {
    const e = entries.find((x) => String(x.ID) === u.id)
    if (e) {
      e.Kind = u.kind
      if ('ColorTableIndex' in e) e.ColorTableIndex = u.color
      if (u.ms !== undefined) {
        e.InMsec = u.ms
        e.InFrame = frameOf(u.ms)
        for (const k of ['InMpegFrame', 'InMpegAbs']) if (k in e) e[k] = 0
      }
      if (u.outMs !== undefined) {
        e.OutMsec = u.outMs
        e.OutFrame = frameOf(u.outMs)
        for (const k of ['OutMpegFrame', 'OutMpegAbs']) if (k in e) e[k] = 0
      }
      e.updated_at = iso
    }
  }
  for (const row of inserted)
    entries.push(
      Object.fromEntries(
        CUE_JSON_KEYS.map((k) => [k, k === 'created_at' || k === 'updated_at' ? iso : row[k]]),
      ),
    )
  return entries
}

interface CuePosition {
  InMsec: number
  OutMsec: number | null
}

function shifted<T extends CuePosition>(cue: T, deltaMs: number) {
  const inMs = Math.max(0, cue.InMsec + deltaMs)
  const loop = cue.OutMsec !== null && cue.OutMsec >= 0
  const outMs = loop ? (cue.OutMsec as number) + inMs - cue.InMsec : cue.OutMsec
  return { inMs, outMs, loop }
}

export function shiftCues(db: Db, contentId: string, deltaMs: number, ctx: { now: Date }): number {
  if (deltaMs === 0) return 0
  const cues = db
    .prepare(
      `SELECT ID, InMsec, OutMsec FROM djmdCue
        WHERE ContentID = ? AND coalesce(rb_local_deleted, 0) = 0`,
    )
    .all(contentId) as ({ ID: string } & CuePosition)[]
  if (cues.length === 0) return 0
  const stamp = rekordboxStamp(ctx.now)
  const iso = ctx.now.toISOString().replace('Z', '+00:00')
  const move = db.prepare(
    `UPDATE djmdCue SET InMsec = ?, InFrame = ?, InMpegFrame = 0, InMpegAbs = 0,
       OutMsec = ?, OutFrame = CASE WHEN ? THEN ? ELSE OutFrame END, OutMpegFrame = 0,
       OutMpegAbs = 0, rb_local_usn = ?, updated_at = ?
      WHERE ID = ? AND ContentID = ?`,
  )
  for (const cue of cues) {
    const { inMs, outMs, loop } = shifted(cue, deltaMs)
    move.run(
      inMs,
      frameOf(inMs),
      outMs,
      loop ? 1 : 0,
      loop ? frameOf(outMs as number) : null,
      takeLocalUsn(db, stamp),
      stamp,
      cue.ID,
      contentId,
    )
  }

  const cc = db.prepare('SELECT ID, Cues FROM contentCue WHERE ContentID = ?').get(contentId) as
    | { ID: string; Cues: string | null }
    | undefined
  if (cc?.Cues) {
    const entries = (JSON.parse(cc.Cues) as Record<string, unknown>[]).map((e) => {
      if (typeof e.InMsec !== 'number') return e
      const { inMs, outMs, loop } = shifted(
        { InMsec: e.InMsec, OutMsec: typeof e.OutMsec === 'number' ? e.OutMsec : null },
        deltaMs,
      )
      const next: Record<string, unknown> = { ...e, InMsec: inMs, InFrame: frameOf(inMs) }
      for (const k of ['InMpegFrame', 'InMpegAbs', 'OutMpegFrame', 'OutMpegAbs'])
        if (k in e) next[k] = 0
      if (loop) {
        next.OutMsec = outMs
        next.OutFrame = frameOf(outMs as number)
      }
      next.updated_at = iso
      return next
    })
    db.prepare('UPDATE contentCue SET Cues = ?, rb_local_usn = ?, updated_at = ? WHERE ID = ?').run(
      JSON.stringify(entries),
      takeLocalUsn(db, stamp),
      stamp,
      cc.ID,
    )
  }
  const track = db.prepare('SELECT CueUpdated FROM djmdContent WHERE ID = ?').get(contentId) as {
    CueUpdated: string | null
  }
  db.prepare(
    'UPDATE djmdContent SET CueUpdated = ?, rb_local_usn = ?, updated_at = ? WHERE ID = ?',
  ).run(
    String(Number(track.CueUpdated ?? 0) + cues.length),
    takeLocalUsn(db, stamp),
    stamp,
    contentId,
  )
  return cues.length
}

export function applyCueChanges(
  db: Db,
  contentId: string,
  asked: CueChangeSet,
  ctx: { now: Date; newCueId?: () => string },
): number {
  // rekordbox keeps whole milliseconds, and the save rounds the beats its cues sit on.
  const changes: CueChangeSet = {
    ...asked,
    insert: asked.insert.map((c) => ({ ...c, ms: Math.round(c.ms) })),
    update: asked.update.map((u) => ({
      ...u,
      ...(u.ms !== undefined && { ms: Math.round(u.ms) }),
      ...(u.outMs !== undefined && { outMs: Math.round(u.outMs) }),
    })),
  }
  const count = changes.insert.length + changes.update.length + changes.remove.length
  if (count === 0) return 0
  const stamp = rekordboxStamp(ctx.now)
  const iso = ctx.now.toISOString().replace('Z', '+00:00')
  const track = statementOf(db, 'SELECT UUID, CueUpdated FROM djmdContent WHERE ID = ?').get(
    contentId,
  ) as { UUID: string; CueUpdated: string | null }

  const inserted: Record<string, string | number | null>[] = []
  for (const c of changes.insert) {
    const row: Record<string, string | number | null> = {
      ID: unusedRowId(db, 'djmdCue', ctx.newCueId ?? randomCueId),
      ContentID: contentId,
      InMsec: c.ms,
      InFrame: frameOf(c.ms),
      InMpegFrame: 0,
      InMpegAbs: 0,
      OutMsec: -1,
      OutFrame: 0,
      OutMpegFrame: 0,
      OutMpegAbs: 0,
      Kind: c.kind,
      Color: -1,
      ColorTableIndex: c.color,
      ContentUUID: track.UUID,
      UUID: randomUUID(),
      rb_data_status: 0,
      rb_local_data_status: 0,
      rb_local_deleted: 0,
      rb_local_synced: 0,
      usn: null,
      rb_local_usn: null,
      created_at: stamp,
      updated_at: stamp,
    }
    const names = Object.keys(row)
    statementOf(
      db,
      `INSERT INTO djmdCue (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
    ).run(...Object.values(row))
    inserted.push(row)
  }
  const update = statementOf(
    db,
    `UPDATE djmdCue SET Kind = ?, ColorTableIndex = ?, rb_local_usn = ?, updated_at = ?
      WHERE ID = ? AND ContentID = ?`,
  )
  const move = statementOf(
    db,
    'UPDATE djmdCue SET InMsec = ?, InFrame = ?, InMpegFrame = 0, InMpegAbs = 0 WHERE ID = ? AND ContentID = ?',
  )
  const moveOut = statementOf(
    db,
    'UPDATE djmdCue SET OutMsec = ?, OutFrame = ?, OutMpegFrame = 0, OutMpegAbs = 0 WHERE ID = ? AND ContentID = ?',
  )
  for (const u of changes.update) {
    update.run(u.kind, u.color, takeLocalUsn(db, stamp), stamp, u.id, contentId)
    if (u.ms !== undefined) move.run(u.ms, frameOf(u.ms), u.id, contentId)
    if (u.outMs !== undefined) moveOut.run(u.outMs, frameOf(u.outMs), u.id, contentId)
  }
  const remove = statementOf(db, 'DELETE FROM djmdCue WHERE ID = ? AND ContentID = ?')
  for (const id of changes.remove) remove.run(id, contentId)

  const cc = statementOf(db, 'SELECT ID, Cues FROM contentCue WHERE ContentID = ?').get(
    contentId,
  ) as { ID: string; Cues: string | null } | undefined
  const entries = cc ? changedEntries(cc.Cues, changes, inserted, iso) : liveEntries(db, contentId)
  const ccUsn = takeLocalUsn(db, stamp)
  if (cc)
    statementOf(
      db,
      'UPDATE contentCue SET Cues = ?, rb_cue_count = ?, rb_local_usn = ?, updated_at = ? WHERE ID = ?',
    ).run(JSON.stringify(entries), entries.length, ccUsn, stamp, cc.ID)
  else
    statementOf(
      db,
      `INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count, UUID, rb_data_status,
         rb_local_data_status, rb_local_deleted, rb_local_synced, usn, rb_local_usn, created_at,
         updated_at) VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, NULL, ?, ?, ?)`,
    ).run(
      track.UUID,
      contentId,
      JSON.stringify(entries),
      entries.length,
      randomUUID(),
      ccUsn,
      stamp,
      stamp,
    )
  statementOf(
    db,
    'UPDATE djmdContent SET CueUpdated = ?, rb_local_usn = ?, updated_at = ? WHERE ID = ?',
  ).run(String(Number(track.CueUpdated ?? 0) + count), takeLocalUsn(db, stamp), stamp, contentId)
  return count
}
