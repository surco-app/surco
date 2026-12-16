import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { anlzFile, pqtzSection } from '../../main/anlzFixture'
import { encodePqt2 } from '../../main/anlzWrite'
import { rekordboxCueSource } from '../../main/rekordboxCueSource'
import {
  ORGANISE_FIXTURE,
  writeRekordboxPlaylistFixture,
} from '../../main/rekordboxPlaylistsFixture'
import type { GridAuditOf } from '../../main/sameClockGrid'
import { judgeAuto } from '../../renderer/src/lib/gridAdjust'
import { measuredCheckOf } from '../../renderer/src/lib/gridAuditCheck'
import { startDraft } from '../../shared/cueDraft'
import { MY_FLOW } from '../../shared/cueFlows'
import { editableGridOf } from '../../shared/gridEdit'

const ANLZ = '/PIONEER/USBANLZ/1/a/ANLZ0000.DAT'
const PERIOD_MS = 500
const DURATION_MS = 64 * PERIOD_MS
// Where rekordbox laid each beat: 0.9 ms past the millisecond PQTZ keeps.
const EXACT = Array.from({ length: 64 }, (_, i) => 100.9 + i * PERIOD_MS)
const STORED = EXACT.map(Math.floor)

async function collectionWith(ext: Buffer | null): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-rbheard-'))
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content: ORGANISE_FIXTURE.content.map((c) =>
      c.ID === '101' ? { ...c, AnalysisDataPath: ANLZ, FolderPath: join(dir, 'track.wav') } : c,
    ),
  })
  mkdirSync(join(dir, 'share/PIONEER/USBANLZ/1/a'), { recursive: true })
  writeFileSync(join(dir, 'share', ANLZ), anlzFile(pqtzSection(STORED, 120)))
  if (ext) writeFileSync(join(dir, 'share', ANLZ.replace('.DAT', '.EXT')), ext)
  return path
}

const pqt2Of = (beats: number[]) =>
  anlzFile(
    encodePqt2(
      beats.map((ms) => ({ ms, beat: 1 })),
      120,
    ),
  )

const rekordboxGrid = () => collectionWith(pqt2Of(EXACT))
const surcoGrid = () => collectionWith(pqt2Of(STORED))

function sourceOn(path: string, gridAudit: GridAuditOf) {
  return rekordboxCueSource({
    collection: () => path,
    queue: { enqueue: vi.fn(), cuesOp: vi.fn(() => undefined), drop: vi.fn() },
    applyQuietly: vi.fn(),
    beatGrid: async () => null,
    gridAudit,
    words: async () => null,
    ownAnalysed: () => false,
  })
}

async function heardOn(path: string, beats: number[], asWritten = false): Promise<number[]> {
  const gridAudit = vi.fn<GridAuditOf>(async () => null)
  await sourceOn(path, gridAudit).gridAudit('101', beats, 'low', asWritten)
  return gridAudit.mock.lastCall?.[1] ?? []
}

const expectClose = (heard: number[], beats: number[]) => {
  expect(heard).toHaveLength(beats.length)
  heard.forEach((ms, i) => {
    expect(ms).toBeCloseTo(beats[i], 6)
  })
}

describe('hearing the grid rekordbox stores', () => {
  // PQTZ floors each beat to the millisecond, so on it alone rekordbox's grid is heard up to a
  // millisecond early, and that moves the reading by as much near the tolerance.
  it('hears the stored grid with the microseconds rekordbox keeps for each beat', async () => {
    expectClose(await heardOn(await rekordboxGrid(), STORED), EXACT)
  })

  // The editor draws a track that starts mid-kick with one more beat at 0 before the stored ones.
  it('hears the stored grid with its fractions under the editor’s cut first beat too', async () => {
    expectClose(await heardOn(await rekordboxGrid(), [0, ...STORED]), [0, ...EXACT])
  })

  // Any other grid is one Surco would save, and a save writes whole milliseconds: heard with the
  // stored fractions it would read as a grid nobody will hold.
  it('hears any other grid on the beats asked', async () => {
    const path = await rekordboxGrid()
    const moved = STORED.map((ms, i) => (i === 10 ? ms + 1 : ms))
    expect(await heardOn(path, moved)).toEqual(moved)
    expect(await heardOn(path, STORED.slice(1))).toEqual(STORED.slice(1))
    const longer = [...STORED, STORED[63] + PERIOD_MS]
    expect(await heardOn(path, longer)).toEqual(longer)
    expect(await heardOn(path, [5, ...STORED])).toEqual([5, ...STORED])
  })

  // A grid Surco would write is written with every fraction at zero, so a fit that rounds to the
  // very milliseconds PQTZ keeps is heard on them, not on the fractions the save replaces.
  it('hears a grid Surco would write on the beats asked, even the stored milliseconds', async () => {
    expect(await heardOn(await rekordboxGrid(), STORED, true)).toEqual(STORED)
  })

  // Every reading of the stored grid before was kept under its whole milliseconds, and the list
  // shows that one until the grid is heard with its fractions.
  it('hands over the beats asked beside the beats heard, so the reading kept under them is found', async () => {
    const gridAudit = vi.fn<GridAuditOf>(async () => null)
    await sourceOn(await rekordboxGrid(), gridAudit).gridAudit('101', STORED, 'low')
    expect(gridAudit.mock.lastCall?.[4]).toEqual(STORED)
  })

  it('hears a grid Surco saved, all fractions zero, on the very milliseconds it stores', async () => {
    expect(await heardOn(await surcoGrid(), STORED)).toEqual(STORED)
    expect(await heardOn(await collectionWith(null), STORED)).toEqual(STORED)
  })
})

// The audio of the track: a kick `lateMs` after each beat as rekordbox laid it. Each window reads
// the kick nearest the beat it is asked about, as auditGrid does.
const kicksLate =
  (lateMs: number): GridAuditOf =>
  async (_file, beats) => {
    const windows = beats.map((ms) => {
      const kick = EXACT.reduce((a, b) => (Math.abs(b - ms) < Math.abs(a - ms) ? b : a)) + lateMs
      return { ms, offsetMs: kick - ms }
    })
    return { windows, total: windows.length, heardPerMinute: 30 }
  }

async function autoOn(path: string, lateMs: number) {
  const source = sourceOn(path, kicksLate(lateMs))
  const grid = editableGridOf(STORED.map((ms, i) => ({ ms, beat: (i % 4) + 1, bpm: 120 })))
  if (!grid) throw new Error('no grid')
  const fit = { bpm: 120, anchorMs: EXACT[0] + lateMs }
  const fitted = vi.fn(async () => ({ grid: fit, heardBpm: 120 }))
  const result = await judgeAuto({
    draft: { ...startDraft([], MY_FLOW.id, [], grid), grid },
    ctx: { beats: STORED, snapTo: STORED, strong: [], phrases: [], flows: [MY_FLOW] },
    was: STORED,
    stored: STORED,
    fitted,
    durationMs: DURATION_MS,
    toleranceMs: 10,
    wholeMs: true,
    checkOf: async (beats, kicks = STORED, asWritten = false) =>
      measuredCheckOf(await source.gridAudit('101', beats, 'high', asWritten), kicks),
  })
  return { result, fitted, fit }
}

describe('Auto on a grid rekordbox stores with its fractions', () => {
  // 9.7 ms off the kicks as rekordbox holds it, 10.6 ms on PQTZ's floored milliseconds: the DJ's
  // grid is within the tolerance, and Auto must not rewrite it for a millisecond PQTZ lost.
  it('leaves untouched a grid that reads on the kicks only with its fractions', async () => {
    const { result, fitted } = await autoOn(await rekordboxGrid(), 9.7)
    expect(result).toEqual({ kind: 'fine' })
    expect(fitted).not.toHaveBeenCalled()
  })

  it('still adjusts a grid off the kicks either way, telling how far off it really was', async () => {
    const withFractions = await autoOn(await rekordboxGrid(), 14)
    const onPqtz = await autoOn(await collectionWith(null), 14)
    expect(withFractions.result).toMatchObject({ kind: 'adjusted', beforeMs: 14, afterMs: 0 })
    expect(onPqtz.result).toMatchObject({ kind: 'adjusted', beforeMs: 15, afterMs: 0 })
    if (withFractions.result.kind !== 'adjusted' || onPqtz.result.kind !== 'adjusted') return
    expect(withFractions.result.draft.grid).toEqual(withFractions.fit)
    expect(onPqtz.result.draft.grid).toEqual(withFractions.fit)
  })

  // The DJ dragged the grid 30 ms late and Auto lays it back on PQTZ's very milliseconds. Saved, its
  // PQT2 goes to zero, so it is judged on those whole milliseconds (9.7 ms off the kicks, within
  // the tolerance) and not on the fractions it replaces (10.6 ms, off).
  it('judges a fit that rounds to the stored milliseconds as it will be written', async () => {
    const source = sourceOn(await rekordboxGrid(), kicksLate(-10.6))
    const dragged = { bpm: 120, anchorMs: STORED[0] + 30 }
    const draggedBeats = STORED.map((ms) => ms + 30)
    const fit = { bpm: 120, anchorMs: STORED[0] + 0.2 }
    const result = await judgeAuto({
      draft: { ...startDraft([], MY_FLOW.id, [], dragged), grid: dragged },
      ctx: { beats: draggedBeats, snapTo: draggedBeats, strong: [], phrases: [], flows: [MY_FLOW] },
      was: draggedBeats,
      fitted: async () => ({ grid: fit, heardBpm: 120 }),
      durationMs: DURATION_MS,
      toleranceMs: 10,
      wholeMs: true,
      checkOf: async (beats, kicks = STORED, asWritten = false) =>
        measuredCheckOf(await source.gridAudit('101', beats, 'high', asWritten), kicks),
    })
    expect(result).toMatchObject({ kind: 'adjusted', afterMs: 10 })
  })
})
