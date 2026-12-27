import { realpathSync } from 'node:fs'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import log from 'electron-log/main'
import type { Database } from 'sql.js'
import { HOT_KINDS, validWantedSet, type WantedCue } from '../shared/cueRules'
import { engineTrackId } from '../shared/engineContent'
import { GRID_BPM_MAX, GRID_BPM_MIN, SAME_CLOCK_FILE } from '../shared/gridEdit'
import { hotCueArgb, nearestHotCueColor } from '../shared/rekordboxCueColors'
import type { RekordboxQueueNotice, TrackCueRow, TrackCues } from '../shared/types'
import { loadSqlJs } from './engine'
import {
  decodeQuickCues,
  deflateEngineBlob,
  type EngineQuickCues,
  encodeAdjustedGrid,
  encodeQuickCues,
  inflateEngineBlob,
  quickCueSlotBytes,
} from './engineBlobs'
import { type EnginePerformance, engineCuesOf } from './engineCues'
import { applyEngineEdit, type EngineEditDone } from './engineEdits'
import {
  assertEngineClosed,
  engineOpened,
  foldLeftJournal,
  writeEngineDatabase,
} from './engineLibrary'
import { engineDatabasePath } from './enginePlaylists'
import { renameEngineDatabase } from './engineRename'
import { planEngineTrackPlaylists } from './engineTrackPlaylists'
import { backupOf } from './libraryBackups'
import { pathKey } from './libraryPathKey'
import type { BatchResult, CuesOp, OpOutcome, QueueOp } from './rekordboxQueueOps'
import { writeBackup } from './rekordboxSessionBackup'

const NO_MAIN_CUE = Buffer.from('bff000000000000000bff0000000000000', 'hex')

export interface EngineCuesWriteDeps {
  ensureClosed: () => Promise<boolean>
  sessionBackup: (dbPath: string) => Promise<void>
  stillQueued?: (id: string) => boolean
  pause?: () => Promise<void>
}

const OPS_PER_PAUSE = 100
const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

// The library is a copy in memory until one rename replaces the file, and Surco's Engine
// writers take turns, so the rest of the app runs between groups of ops: a batch of
// thousands held Surco still for seconds. A playlist edit reads the whole library to find its
// tracks, so it gets a turn of its own.
function turns(pause: () => Promise<void>): (op: QueueOp) => Promise<void> {
  let done = 0
  return async (op) => {
    const weight = op.kind === 'edit' ? OPS_PER_PAUSE : 1
    if (done > 0 && done + weight > OPS_PER_PAUSE) {
      await pause()
      done = 0
    }
    done += weight
  }
}

function currentQuickCues(blob: Uint8Array | null): EngineQuickCues {
  const empty = (): EngineQuickCues => ({
    slots: HOT_KINDS.map(() => ({ bytes: quickCueSlotBytes(null), cue: null })),
    tail: NO_MAIN_CUE,
  })
  const decoded = blob && blob.length > 4 ? decodeQuickCues(inflateEngineBlob(blob)) : null
  if (!decoded) return empty()
  const missing = Math.max(0, HOT_KINDS.length - decoded.slots.length)
  return {
    ...decoded,
    slots: [...decoded.slots, ...empty().slots.slice(0, missing)],
  }
}

// Engine calls a pad «Cue 1» to «Cue 8» after its number until the DJ names it. A cue saved
// without a name showed an empty pad there, and one moved with its old number, two alike.
const PAD_NAME = /^Cue [1-8]$/

function padLabel(label: string | undefined, pad: number): string {
  return label && !PAD_NAME.test(label) ? label : `Cue ${pad}`
}

function withHotCues(
  stored: EngineQuickCues,
  read: TrackCueRow[],
  wanted: WantedCue[],
  sampleRate: number,
): Buffer {
  const slots = stored.slots.map((slot, i) => {
    if (i >= HOT_KINDS.length) return slot.bytes
    const w = wanted.find((c) => c.kind === HOT_KINDS[i])
    if (!w) return slot.cue ? quickCueSlotBytes(null) : slot.bytes
    const was = read.find((c) => c.id === w.id)
    const from = was ? stored.slots[Number(was.id)]?.cue : null
    if (was && from && was.id === String(i) && was.ms === w.ms && was.color === w.color)
      return slot.bytes
    const color = w.color ?? nearestHotCueColor(hotCueArgb(null))
    return quickCueSlotBytes({
      label: padLabel(from?.label, i + 1),
      sample: was && from && was.ms === w.ms ? from.sample : (w.ms / 1000) * sampleRate,
      argb: from && nearestHotCueColor(from.argb) === color ? from.argb : hotCueArgb(color),
    })
  })
  return encodeQuickCues(slots, stored.tail)
}

// A list's place in the tree is the place before a sibling, which any other move, new list
// or delete of the batch can shift: a move that changes nothing on its own is written when
// one of those is.
const TREE = 'engine-tree'

interface Planned {
  op: QueueOp
  write: (db: Database) => EngineEditDone | undefined
  notices: RekordboxQueueNotice[]
  // The playlist of an edit, or the tree for a move, that tried on the library as it was
  // changes nothing.
  unchangedIn?: string
}

type Plan = { outcome: OpOutcome } | Planned

function row(db: Database, trackId: number): EnginePerformance | null {
  const statement = db.prepare(
    `SELECT t.length, p.trackData, p.beatData, p.quickCues, p.overviewWaveFormData
       FROM Track t LEFT JOIN PerformanceData p ON p.trackId = t.id WHERE t.id = ?`,
  )
  try {
    statement.bind([trackId])
    return statement.step() ? (statement.getAsObject() as unknown as EnginePerformance) : null
  } finally {
    statement.free()
  }
}

function plan(db: Database, op: QueueOp, libraryDir: string): Plan {
  if (op.kind === 'track') {
    const key = pathKey({ realPath: (p: string) => realpathSync(p) })
    const lists = planEngineTrackPlaylists(db, libraryDir, op, key)
    if (!lists)
      return {
        outcome: {
          id: op.id,
          applied: false,
          notices: [{ code: 'not-in-library', track: op.label }],
        },
      }
    if (!lists.write) return { outcome: { id: op.id, applied: true, notices: lists.notices } }
    const write = lists.write
    return {
      op,
      write: (target) => {
        write(target)
        return undefined
      },
      notices: lists.notices,
    }
  }
  if (op.kind === 'edit') {
    const key = pathKey({ realPath: (p: string) => realpathSync(p) })
    db.exec('SAVEPOINT engine_edit')
    let done: EngineEditDone
    try {
      done = applyEngineEdit(db, op.edit, libraryDir, key)
    } finally {
      db.exec('ROLLBACK TO engine_edit; RELEASE engine_edit')
    }
    if (!done.applied) return { outcome: { id: op.id, notices: [], ...done } }
    // Logged at the write only: the edit is also tried out while planning, twice when the
    // batch waits for Engine to quit.
    return {
      op,
      write: (target) => {
        const written = applyEngineEdit(target, op.edit, libraryDir, key)
        if (written.applied && written.unchanged) return { applied: true }
        if (!written.applied || !written.breaksLeftOut) return written
        log.warn(
          "Engine DJ: playlist written without separators: a playlist can't hold the same track twice, so the breaks between blocks were left out",
        )
        const { breaksLeftOut: _, ...kept } = written
        return kept
      },
      notices: [],
      ...(done.unchanged &&
        ('playlistId' in op.edit || op.edit.kind === 'sortNodes') && {
          unchangedIn:
            op.edit.kind === 'moveNode' || op.edit.kind === 'sortNodes' ? TREE : op.edit.playlistId,
        }),
    }
  }
  const refused = (code: 'cues-changed' | 'cues-invalid'): Plan => ({
    outcome: {
      id: op.id,
      applied: false,
      notices: [{ code, track: op.label }],
    },
  })
  if (op.kind !== 'cues') return refused('cues-invalid')
  const trackId = engineTrackId(op.contentId)
  const perf = trackId === null ? null : row(db, trackId)
  if (trackId === null || !perf) return refused('cues-changed')
  const read = engineCuesOf(op.contentId, perf, { wave: false })
  if (!read.analysed || read.fingerprint !== op.fingerprint) return refused('cues-changed')
  if (op.wanted === undefined) return refused('cues-invalid')
  const valid = validWantedSet(op.wanted, read.cues)
  if (!valid.ok) {
    log.warn(`Engine DJ cues: refused the queued set for ${op.contentId} (${valid.reason})`)
    return refused('cues-invalid')
  }
  const gridWrite = op.grid ? gridWriteOf(op, perf, read) : null
  if (gridWrite === 'refused') return refused('cues-changed')
  const hot = op.wanted.filter((c) => c.kind !== 0)
  const calls = op.wanted.filter((c) => c.kind === 0).map((c) => c.ms)
  const notices: RekordboxQueueNotice[] =
    calls.length > 0 ? [{ code: 'cues-calls-dropped', track: op.label, calls }] : []
  const stored = currentQuickCues(perf.quickCues)
  const next = withHotCues(stored, read.cues, hot, sampleRateOf(perf))
  const before = encodeQuickCues(
    stored.slots.map((s) => s.bytes),
    stored.tail,
  )
  const cuesSame = perf.quickCues && next.equals(before)
  if (cuesSame && !gridWrite) return { outcome: { id: op.id, applied: true, notices } }
  const quickCues = deflateEngineBlob(next)
  return {
    op,
    write: (target) => {
      if (!cuesSame)
        target.run('UPDATE PerformanceData SET quickCues = ? WHERE trackId = ?', [
          quickCues,
          trackId,
        ])
      if (gridWrite) {
        target.run('UPDATE PerformanceData SET beatData = ? WHERE trackId = ?', [
          gridWrite.beatData,
          trackId,
        ])
        target.run(
          `UPDATE Track SET bpm = CASE WHEN bpm IS NULL THEN NULL ELSE ? END, bpmAnalyzed = ?,
             isBeatGridLocked = 1 WHERE id = ?`,
          [Math.round(gridWrite.bpm), gridWrite.bpm, trackId],
        )
      }
      return undefined
    },
    notices,
  }
}

function gridWriteOf(
  op: CuesOp,
  perf: EnginePerformance,
  read: TrackCues,
): { beatData: Buffer; bpm: number } | 'refused' {
  const grid = op.grid
  if (
    !grid ||
    grid.zones ||
    !SAME_CLOCK_FILE.test(op.path) ||
    read.gridFingerprint !== op.gridFingerprint ||
    !Number.isFinite(grid.bpm) ||
    grid.bpm < GRID_BPM_MIN ||
    grid.bpm > GRID_BPM_MAX ||
    !Number.isFinite(grid.anchorMs) ||
    !perf.beatData
  )
    return 'refused'
  const raw = encodeAdjustedGrid(inflateEngineBlob(perf.beatData), grid, read.durationMs)
  return raw ? { beatData: deflateEngineBlob(raw), bpm: grid.bpm } : 'refused'
}

function sampleRateOf(perf: EnginePerformance): number {
  return perf.trackData ? inflateEngineBlob(perf.trackData).readDoubleBE(0) : 0
}

export function applyEngineCuesBatch(
  libraryDir: string,
  ops: QueueOp[],
  deps: EngineCuesWriteDeps,
): Promise<BatchResult> {
  if (!libraryDir) return Promise.resolve({ ok: false, reason: 'unreadable' })
  const dbPath = engineDatabasePath(libraryDir)
  return writeEngineDatabase(dbPath, () => writeEngineCuesBatch(dbPath, ops, deps))
}

async function openPlanned(
  dbPath: string,
  ops: QueueOp[],
  pause: () => Promise<void>,
): Promise<{ db: Database; outcomes: Map<string, OpOutcome>; planned: Planned[] } | null> {
  let db: Database
  try {
    const SQL = await loadSqlJs()
    db = new SQL.Database(await readFile(dbPath))
    db.exec('SELECT trackId FROM PerformanceData LIMIT 1')
  } catch (e) {
    log.warn(`Engine DJ cues: cannot read ${dbPath}: ${(e as Error).message}`)
    return null
  }
  const outcomes = new Map<string, OpOutcome>()
  const planned: Planned[] = []
  const turn = turns(pause)
  for (const op of ops) {
    await turn(op)
    const p = plan(db, op, dirname(dirname(dbPath)))
    if ('outcome' in p) outcomes.set(op.id, p.outcome)
    else planned.push(p)
  }
  // A drop onto a row's own place writes nothing, so it must not cost the DJ a closed Engine.
  // Each edit is tried alone on the library as it was, so one that only looks unchanged
  // because another edit of the batch changes the same playlist first is written all the same.
  const changed = new Set(
    planned.flatMap((p) => {
      if (p.unchangedIn !== undefined || p.op.kind !== 'edit') return []
      const edit = p.op.edit
      return [
        ...('playlistId' in edit ? [edit.playlistId] : []),
        ...(edit.kind === 'moveNode' ||
        edit.kind === 'sortNodes' ||
        edit.kind === 'create' ||
        edit.kind === 'delete'
          ? [TREE]
          : []),
      ]
    }),
  )
  const kept = planned.filter((p) => {
    if (p.unchangedIn === undefined || changed.has(p.unchangedIn)) return true
    outcomes.set(p.op.id, { id: p.op.id, applied: true, notices: [] })
    return false
  })
  return { db, outcomes, planned: kept }
}

async function writeEngineCuesBatch(
  dbPath: string,
  ops: QueueOp[],
  deps: EngineCuesWriteDeps,
): Promise<BatchResult> {
  // An op taken out of the queue after the queue handed it over (an undo) is left out, both
  // before asking Engine DJ to close and again once it has.
  const queuedNow = (): QueueOp[] =>
    ops.filter((op) => !deps.stillQueued || deps.stillQueued(op.id))
  const inOrder = (outcomes: Map<string, OpOutcome>): OpOutcome[] =>
    ops.map(
      (op) =>
        outcomes.get(op.id) ?? { id: op.id, applied: false, reason: 'cancelled', notices: [] },
    )
  const pause = deps.pause ?? nextTurn
  const first = await openPlanned(dbPath, queuedNow(), pause)
  if (!first) return { ok: false, reason: 'unreadable' }
  first.db.close()
  if (first.planned.length === 0)
    return { ok: true, wrote: false, outcomes: inOrder(first.outcomes) }

  if (!(await deps.ensureClosed())) return { ok: false, reason: 'cancelled' }
  await foldLeftJournal(dbPath)
  try {
    await assertEngineClosed(dbPath)
  } catch {
    return { ok: false, reason: 'rekordbox-running' }
  }
  // Engine DJ saves the library on its way out, so what was read above is out of date once
  // it quits: the batch is worked out again on what it left, which also catches pads the
  // DJ changed in Engine meanwhile.
  const fresh = await openPlanned(dbPath, queuedNow(), pause)
  if (!fresh) return { ok: false, reason: 'unreadable' }
  const { db, outcomes, planned } = fresh
  try {
    if (planned.length === 0) return { ok: true, wrote: false, outcomes: inOrder(outcomes) }
    try {
      await deps.sessionBackup(dbPath)
      await writeBackup(dbPath, backupOf(dbPath, 'backup'))
    } catch (e) {
      log.warn(`Engine DJ cues: backup failed: ${(e as Error).message}`)
      return { ok: false, reason: 'backup-failed' }
    }
    const done = new Map<string, EngineEditDone | undefined>()
    const turn = turns(pause)
    for (const p of planned) {
      await turn(p.op)
      // An edit can be refused halfway once the ops before it have changed the library (a new
      // list is already in the chain when its tracks are refused), and the file is written
      // whole: what it wrote before refusing must not reach Engine.
      db.exec('SAVEPOINT engine_write')
      const written = p.write(db)
      db.exec(
        written?.applied === false
          ? 'ROLLBACK TO engine_write; RELEASE engine_write'
          : 'RELEASE engine_write',
      )
      done.set(p.op.id, written)
    }
    try {
      await assertEngineClosed(dbPath)
    } catch {
      return { ok: false, reason: 'rekordbox-running' }
    }
    const tmp = `${dbPath}.surco-tmp`
    try {
      await writeFile(tmp, db.export())
      await renameEngineDatabase(tmp, dbPath, () => assertEngineClosed(dbPath))
    } catch (e) {
      log.warn(`Engine DJ cues: write failed: ${(e as Error).message}`)
      await unlink(tmp).catch(() => {})
      return { ok: false, reason: engineOpened(e) ? 'rekordbox-running' : 'write-failed' }
    }
    for (const p of planned)
      outcomes.set(p.op.id, {
        id: p.op.id,
        applied: true,
        notices: p.notices,
        ...done.get(p.op.id),
      })
    return { ok: true, wrote: true, outcomes: inOrder(outcomes) }
  } finally {
    db.close()
  }
}
