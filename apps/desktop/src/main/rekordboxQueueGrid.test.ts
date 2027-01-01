import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { editableGridOf, gridBeats, gridFingerprint } from '../shared/gridEdit'
import { anlzSections, beatGrid } from './anlz'
import { anlzFile, pqt2Section, pqtzSection } from './anlzFixture'
import { backupOf } from './libraryBackups'
import { openRekordboxDb } from './rekordboxDb'
import {
  ORGANISE_FIXTURE,
  TWIN_PATHS,
  writeRekordboxPlaylistFixture,
} from './rekordboxPlaylistsFixture'
import type { CuesOp } from './rekordboxQueueOps'
import { sectionOf } from './spikeAudioFixture'

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

import { applyRekordboxBatch } from './rekordboxPlaylistWrite'

const ANLZ = '/PIONEER/USBANLZ/1/a/ANLZ0000.DAT'
const BEATS = Array.from({ length: 600 }, (_, i) => i * 500)
const READ_GRID = BEATS.map((ms, i) => ({ ms, beat: (i % 4) + 1 }))
const MOVED = { bpm: 120.5, anchorMs: 40 }

async function collection({ ext = true, analysed = true, flags = 105 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'surco-rbqgrid-'))
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content: ORGANISE_FIXTURE.content.map((c) =>
      c.ID === '103' && analysed ? { ...c, AnalysisDataPath: ANLZ, Analysed: flags } : c,
    ),
  })
  mkdirSync(join(dir, 'share/PIONEER/USBANLZ/1/a'), { recursive: true })
  const dat = join(dir, 'share', ANLZ)
  writeFileSync(dat, anlzFile(pqtzSection(BEATS, 120)))
  if (ext) writeFileSync(dat.replace(/DAT$/, 'EXT'), anlzFile(pqt2Section(BEATS, 120)))
  return { path, dat, ext: dat.replace(/DAT$/, 'EXT') }
}

const deps = (over = {}) => ({
  ensureClosed: vi.fn(async () => true),
  sessionBackup: vi.fn(async () => {}),
  now: () => new Date('2026-11-03T19:00:00.000Z'),
  ...TWIN_PATHS,
  ...over,
})

const op = (over: Partial<CuesOp> = {}): CuesOp => ({
  id: 'g',
  kind: 'cues',
  contentId: '103',
  path: '/Volumes/Public/Music/Gowan.wav',
  label: 'Gowan',
  wanted: [],
  fingerprint: '',
  grid: MOVED,
  gridFingerprint: gridFingerprint(READ_GRID),
  ...over,
})

function columnOf(path: string, column: 'BPM' | 'Analysed'): number {
  const db = openRekordboxDb(path, { readonly: true })
  if (!db) throw new Error('did not open')
  try {
    return (
      db.prepare(`SELECT ${column} AS v FROM djmdContent WHERE ID = '103'`).get() as { v: number }
    ).v
  } finally {
    db.close()
  }
}

const bpmOf = (path: string): number => columnOf(path, 'BPM')

const GRID_LOCK = 0x80

const expectedBeats = () =>
  gridBeats(MOVED, 300000).map((b) => ({ ms: Math.round(b.ms), beat: b.beat, bpm: 120.5 }))

describe('saving an edited beat grid to rekordbox', () => {
  it('writes the grid into the analysis file and the BPM into the collection, even with no cue change', async () => {
    const { path, dat } = await collection()
    const result = await applyRekordboxBatch(path, [op()], deps())
    expect(result.ok && result.outcomes[0]).toEqual({ id: 'g', applied: true, notices: [] })
    expect(beatGrid(readFileSync(dat))).toEqual(expectedBeats())
    expect(bpmOf(path)).toBe(12050)
  })

  it('writes the whole extended grid of a moved grid on whole milliseconds, so rekordbox finds the count, the checksum and the sub-millisecond parts agreeing with PQTZ', async () => {
    const { path, dat, ext } = await collection()
    await applyRekordboxBatch(path, [op()], deps())
    const beats = expectedBeats()
    const pqtz = beatGrid(readFileSync(dat))
    const pqt2 = sectionOf(readFileSync(ext), 'PQT2')
    expect(pqtz.map((b) => b.ms)).toEqual(beats.map((b) => b.ms))
    expect(pqt2.readUInt32BE(40)).toBe(pqtz.length)
    expect(pqt2.length).toBe(56 + pqtz.length * 2)
    expect(pqt2.readUInt32BE(44)).toBe(pqtz.reduce((n, b) => n + b.beat + 12050 + b.ms, 0))
    expect(pqtz.map((_, i) => pqt2.readUInt16BE(56 + i * 2))).toEqual(pqtz.map(() => 0))
  })

  it('leaves every beat where it was when the DJ saves again the grid Surco read back, so editing a grid never creeps it earlier', async () => {
    const { path, dat } = await collection()
    // A 497.2 ms beat keeps every beat at least 0.2 ms away from a half millisecond, so the
    // tiny float error of the editor's fit cannot tip a rounded beat; a floored one tips on it.
    await applyRekordboxBatch(path, [op({ grid: { bpm: 60000 / 497.2, anchorMs: 40 } })], deps())
    const read = beatGrid(readFileSync(dat))
    const reread = editableGridOf(read)
    if (!reread) throw new Error('the saved grid did not read back as one')
    const again = op({
      id: 'h',
      grid: reread,
      gridFingerprint: gridFingerprint(read.map(({ ms, beat }) => ({ ms, beat }))),
    })
    const result = await applyRekordboxBatch(path, [again], deps())
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true })
    expect(beatGrid(readFileSync(dat)).map((b) => b.ms)).toEqual(read.map((b) => b.ms))
  })

  it('keeps the extended grid header fields nobody has decoded, since rekordbox wrote them for a reason Surco does not know', async () => {
    const { path, ext } = await collection()
    const file = readFileSync(ext)
    const found = anlzSections(file).find((s) => s.tag === 'PQT2')
    if (!found) throw new Error('no PQT2')
    const unknown = [12, 20, 48, 52]
    unknown.forEach((at, i) => {
      file.writeUInt32BE(0x1234_0000 + i, found.start + at)
    })
    writeFileSync(ext, file)
    await applyRekordboxBatch(path, [op()], deps())
    const pqt2 = sectionOf(readFileSync(ext), 'PQT2')
    expect(unknown.map((at) => pqt2.readUInt32BE(at))).toEqual(
      unknown.map((_, i) => 0x1234_0000 + i),
    )
    expect(pqt2.readUInt32BE(16)).toBe(0x01000002)
  })

  it('locks the grid in rekordbox so a re-analysis there cannot wipe the one the DJ fixed in Surco', async () => {
    const { path } = await collection({ flags: 105 })
    await applyRekordboxBatch(path, [op()], deps())
    expect(columnOf(path, 'Analysed')).toBe(105 | GRID_LOCK)
  })

  it('saves a new grid over one already locked, since editing it in Surco is the DJ asking for the change', async () => {
    const { path, dat } = await collection({ flags: 105 | GRID_LOCK })
    const result = await applyRekordboxBatch(path, [op()], deps())
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true })
    expect(beatGrid(readFileSync(dat))).toEqual(expectedBeats())
    expect(columnOf(path, 'Analysed')).toBe(105 | GRID_LOCK)
  })

  it('leaves the lock alone when only cues are saved, since the grid was not touched', async () => {
    const { path } = await collection({ flags: 105 })
    await applyRekordboxBatch(
      path,
      [
        op({
          grid: undefined,
          gridFingerprint: undefined,
          wanted: [{ ms: 2000, kind: 0, color: null }],
        }),
      ],
      deps(),
    )
    expect(columnOf(path, 'Analysed')).toBe(105)
  })

  it('points the extended grid at the new first and last beats, with the tempo rekordbox reads there', async () => {
    const { path, ext } = await collection()
    await applyRekordboxBatch(path, [op()], deps())
    const pqt2 = sectionOf(readFileSync(ext), 'PQT2')
    const beats = expectedBeats()
    const last = beats[beats.length - 1]
    expect(pqt2.readUInt16BE(24)).toBe(beats[0].beat)
    expect(pqt2.readUInt16BE(26)).toBe(12050)
    expect(pqt2.readUInt32BE(28)).toBe(beats[0].ms)
    expect(pqt2.readUInt16BE(32)).toBe(last.beat)
    expect(pqt2.readUInt32BE(36)).toBe(last.ms)
  })

  it('keeps a copy of each analysis file it rewrites', async () => {
    const { path, dat, ext } = await collection()
    const datBefore = readFileSync(dat)
    const extBefore = readFileSync(ext)
    await applyRekordboxBatch(path, [op()], deps())
    expect(readFileSync(backupOf(dat, 'backup')).equals(datBefore)).toBe(true)
    expect(readFileSync(backupOf(ext, 'backup')).equals(extBefore)).toBe(true)
  })

  it('refuses the grid when rekordbox moved it after Surco read it, and leaves the files alone', async () => {
    const { path, dat } = await collection()
    const before = readFileSync(dat)
    const result = await applyRekordboxBatch(path, [op({ gridFingerprint: 'stale' })], deps())
    expect(result.ok && result.outcomes[0]).toEqual({
      id: 'g',
      applied: false,
      notices: [{ code: 'cues-changed', track: 'Gowan' }],
    })
    expect(readFileSync(dat).equals(before)).toBe(true)
    expect(bpmOf(path)).not.toBe(12050)
  })

  it('still saves cues without a grid when rekordbox moved the grid, since they do not depend on it', async () => {
    const { path, dat } = await collection()
    writeFileSync(
      dat,
      anlzFile(
        pqtzSection(
          BEATS.map((ms) => ms + 3),
          120,
        ),
      ),
    )
    const result = await applyRekordboxBatch(
      path,
      [
        op({
          grid: undefined,
          gridFingerprint: undefined,
          wanted: [{ ms: 2000, kind: 0, color: null }],
        }),
      ],
      deps(),
    )
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true })
  })

  it('refuses a grid for a track rekordbox has not analysed', async () => {
    const { path } = await collection({ analysed: false })
    const result = await applyRekordboxBatch(path, [op({ gridFingerprint: '' })], deps())
    expect(result.ok && result.outcomes[0]).toMatchObject({
      applied: false,
      notices: [{ code: 'cues-changed', track: 'Gowan' }],
    })
  })

  it('writes the grid when the track has no extended analysis file', async () => {
    const { path, dat, ext } = await collection({ ext: false })
    const result = await applyRekordboxBatch(path, [op()], deps())
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true })
    expect(beatGrid(readFileSync(dat))).toEqual(expectedBeats())
    expect(existsSync(ext)).toBe(false)
  })

  it('puts the analysis files back when the collection write fails, so grid and BPM never disagree', async () => {
    const { path, dat, ext } = await collection()
    const datBefore = readFileSync(dat)
    const extBefore = readFileSync(ext)
    const result = await applyRekordboxBatch(
      path,
      [op()],
      deps({
        onWrite: () => {
          throw new Error('disk full')
        },
      }),
    )
    expect(result.ok).toBe(false)
    expect(readFileSync(dat).equals(datBefore)).toBe(true)
    expect(readFileSync(ext).equals(extBefore)).toBe(true)
  })

  it('puts the first analysis file back when the second cannot be written', async () => {
    const { path, dat, ext } = await collection()
    mkdirSync(`${ext}.surco-tmp`)
    const datBefore = readFileSync(dat)
    const result = await applyRekordboxBatch(path, [op()], deps())
    expect(result.ok).toBe(false)
    expect(readFileSync(dat).equals(datBefore)).toBe(true)
    expect(bpmOf(path)).not.toBe(12050)
  })

  it('keeps the grid the DJ had before Surco first touched it, through any later save', async () => {
    const { path, dat } = await collection()
    const original = readFileSync(dat)
    await applyRekordboxBatch(path, [op()], deps())
    const { gridFingerprint: _, ...rest } = op()
    const second = { ...rest, id: 'h', grid: { bpm: 121, anchorMs: 10 } }
    const fingerprintNow = gridFingerprint(
      beatGrid(readFileSync(dat)).map(({ ms, beat }) => ({ ms, beat })),
    )
    await applyRekordboxBatch(path, [{ ...second, gridFingerprint: fingerprintNow }], deps())
    expect(beatGrid(readFileSync(dat))[0].bpm).toBe(121)
    expect(readFileSync(backupOf(dat, 'session')).equals(original)).toBe(true)
  })

  it.each([Number.NaN, -5, 0, 1000])(
    'refuses a grid of %s BPM instead of wiping or hanging on it',
    async (bpm) => {
      const { path, dat } = await collection()
      const before = readFileSync(dat)
      const result = await applyRekordboxBatch(path, [op({ grid: { bpm, anchorMs: 40 } })], deps())
      expect(result.ok && result.outcomes[0]).toMatchObject({ applied: false })
      expect(readFileSync(dat).equals(before)).toBe(true)
    },
  )

  it('says the outcome is unknown, without throwing, when an analysis file cannot be put back', async () => {
    const { path, dat } = await collection()
    const folder = dirname(dat)
    try {
      const result = await applyRekordboxBatch(
        path,
        [op()],
        deps({
          onWrite: () => {
            chmodSync(folder, 0o555)
            throw new Error('disk full')
          },
        }),
      )
      // The collection itself went back: putting its copy in place would only ask for more.
      expect(result).toEqual({
        ok: false,
        reason: 'write-unknown',
        broke: [
          {
            store: 'library',
            files: [dat, dat.replace(/DAT$/, 'EXT')].map((path) => ({
              path,
              copy: backupOf(path, 'backup'),
              left: { [path]: expect.any(String) },
            })),
          },
        ],
      })
    } finally {
      chmodSync(folder, 0o755)
    }
    expect(bpmOf(path)).not.toBe(12050)
  })

  it('writes each zone with its own tempo, beat by beat, as rekordbox keeps a grid with tempo changes', async () => {
    const { path, dat } = await collection()
    const zoned = { bpm: 120, anchorMs: 0, zones: [{ fromMs: 100000, bpm: 125, anchorMs: 100030 }] }
    const result = await applyRekordboxBatch(path, [op({ grid: zoned })], deps())
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true })
    const beats = beatGrid(readFileSync(dat))
    expect(beats.find((b) => b.ms === 50000)?.bpm).toBe(120)
    expect(beats.find((b) => b.ms === 100030)?.bpm).toBe(125)
    expect(beats.some((b) => b.ms === 99500)).toBe(true)
    expect(beats.some((b) => b.ms === 100000)).toBe(false)
    expect(bpmOf(path)).toBe(12000)
  })

  it('refuses a zone with an impossible tempo', async () => {
    const { path, dat } = await collection()
    const before = readFileSync(dat)
    const zoned = { bpm: 120, anchorMs: 0, zones: [{ fromMs: 100000, bpm: -3, anchorMs: 100030 }] }
    const result = await applyRekordboxBatch(path, [op({ grid: zoned })], deps())
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: false })
    expect(readFileSync(dat).equals(before)).toBe(true)
  })
})
