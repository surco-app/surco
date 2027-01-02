import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { gridFingerprint } from '../shared/gridEdit'
import { anlzSections, beatGrid, colorWaveSpanMs, phrases } from './anlz'
import { colourWaves, monoWaves } from './anlzWaves'
import { backupOf } from './libraryBackups'
import { readTrackCues } from './rekordboxCues'
import { openRekordboxDb } from './rekordboxDb'
import {
  ORGANISE_FIXTURE,
  TWIN_PATHS,
  writeRekordboxPlaylistFixture,
} from './rekordboxPlaylistsFixture'
import type { CuesOp } from './rekordboxQueueOps'
import {
  type AnalysisWaves,
  todayWavesRunner,
  wavesWritten,
  writeWaveFiles,
} from './rekordboxWaveWrite'
import { anlzFixture, sectionOf, tags } from './spikeAudioFixture'

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

import { applyRekordboxBatch } from './rekordboxPlaylistWrite'

const RATE = 8000
// Today's file: 30.5 s, where the fixture's analysis spans the spike's 106.1 s, another audio.
const TODAY_MS = 30_500

function todayPcm(ms = TODAY_MS): Float32Array {
  const pcm = new Float32Array((ms * RATE) / 1000)
  let seed = 7
  for (let i = 0; i < pcm.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    pcm[i] = 0.4 * Math.sin((2 * Math.PI * 110 * i) / RATE) + 0.1 * ((seed / 2 ** 32) * 2 - 1)
  }
  return pcm
}

const todayWaves = (ms = TODAY_MS): AnalysisWaves => {
  const pcm = todayPcm(ms)
  return { mono: monoWaves(pcm, RATE), colour: colourWaves(pcm, RATE) }
}

const WAVE_TAGS = ['PWAV', 'PWV2', 'PWV3', 'PWV4', 'PWV5', 'PWV6', 'PWV7', 'PWVC']

const others = (file: Buffer): Buffer[] =>
  anlzSections(file)
    .filter((s) => !WAVE_TAGS.includes(s.tag))
    .map((s) => file.subarray(s.start, s.start + s.length))

async function analysisFolder() {
  const dir = await mkdtemp(join(tmpdir(), 'surco-rbwave-'))
  const paths = {
    dat: join(dir, 'ANLZ0000.DAT'),
    ext: join(dir, 'ANLZ0000.EXT'),
    twoEx: join(dir, 'ANLZ0000.2EX'),
  }
  writeFileSync(paths.dat, anlzFixture('wav', 'DAT'))
  writeFileSync(paths.ext, anlzFixture('wav', 'EXT'))
  writeFileSync(paths.twoEx, anlzFixture('wav', '2EX'))
  return paths
}

describe("writing today's waveform into a track's rekordbox analysis", () => {
  it("spans today's file afterwards, so the deck draws the audio that plays and the track is no longer told apart from its analysis", async () => {
    const paths = await analysisFolder()
    expect(colorWaveSpanMs(readFileSync(paths.ext))).not.toBeCloseTo(TODAY_MS, -1)
    await writeWaveFiles(paths, todayWaves(), [])
    expect(Math.abs((colorWaveSpanMs(readFileSync(paths.ext)) ?? 0) - TODAY_MS)).toBeLessThan(7)
  })

  it('puts each of the eight waves where rekordbox keeps it, whole', async () => {
    const paths = await analysisFolder()
    const waves = todayWaves()
    await writeWaveFiles(paths, waves, [])
    const dat = readFileSync(paths.dat)
    const ext = readFileSync(paths.ext)
    const twoEx = readFileSync(paths.twoEx)
    expect(sectionOf(dat, 'PWAV').equals(Buffer.from(waves.mono.pwav))).toBe(true)
    expect(sectionOf(dat, 'PWV2').equals(Buffer.from(waves.mono.pwv2))).toBe(true)
    expect(sectionOf(ext, 'PWV3').equals(Buffer.from(waves.mono.pwv3))).toBe(true)
    expect(sectionOf(ext, 'PWV4').equals(Buffer.from(waves.colour.pwv4))).toBe(true)
    expect(sectionOf(ext, 'PWV5').equals(Buffer.from(waves.colour.pwv5))).toBe(true)
    expect(sectionOf(twoEx, 'PWV6').equals(Buffer.from(waves.colour.pwv6))).toBe(true)
    expect(sectionOf(twoEx, 'PWV7').equals(Buffer.from(waves.colour.pwv7))).toBe(true)
    expect(sectionOf(twoEx, 'PWVC').equals(Buffer.from(waves.colour.pwvc))).toBe(true)
    for (const file of [dat, ext, twoEx]) expect(file.readUInt32BE(8)).toBe(file.length)
  })

  it('leaves the grid, the cues, the phrases and every other section byte for byte, in their order', async () => {
    const paths = await analysisFolder()
    const before = {
      dat: readFileSync(paths.dat),
      ext: readFileSync(paths.ext),
      twoEx: readFileSync(paths.twoEx),
    }
    await writeWaveFiles(paths, todayWaves(), [])
    for (const part of ['dat', 'ext', 'twoEx'] as const) {
      const after = readFileSync(paths[part])
      expect(tags(after)).toEqual(tags(before[part]))
      const kept = others(after)
      const was = others(before[part])
      expect(kept.length).toBe(was.length)
      kept.forEach((s, i) => {
        expect(s.equals(was[i])).toBe(true)
      })
    }
    expect(others(readFileSync(paths.ext)).map((s) => s.toString('latin1', 0, 4))).toEqual(
      expect.arrayContaining(['PQT2', 'PCOB', 'PCO2']),
    )
    expect(others(readFileSync(paths.dat)).map((s) => s.toString('latin1', 0, 4))).toEqual(
      expect.arrayContaining(['PQTZ', 'PCOB']),
    )
  })

  it('adds no section the analysis does not have, and writes the files it has when one is missing', async () => {
    const paths = await analysisFolder()
    const ext = anlzFixture('wav', 'EXT')
    const pwv4 = anlzSections(ext).find((s) => s.tag === 'PWV4')
    if (!pwv4) throw new Error('no PWV4')
    const without = Buffer.concat([
      ext.subarray(0, pwv4.start),
      ext.subarray(pwv4.start + pwv4.length),
    ])
    without.writeUInt32BE(without.length, 8)
    writeFileSync(paths.ext, without)
    rmSync(paths.twoEx)
    const written: string[] = []
    await writeWaveFiles(paths, todayWaves(), written)
    expect(tags(readFileSync(paths.ext))).toEqual(tags(without))
    expect(written).toEqual([paths.dat, paths.ext])
  })

  it('keeps the copy from before the save of a file the same save already rewrote, so a failure puts back what rekordbox had', async () => {
    const paths = await analysisFolder()
    const before = readFileSync(paths.dat)
    const written: string[] = []
    await writeWaveFiles(paths, todayWaves(), written)
    await writeWaveFiles(paths, todayWaves(), written)
    expect(readFileSync(backupOf(paths.dat, 'backup')).equals(before)).toBe(true)
    expect(written).toEqual([paths.dat, paths.ext, paths.twoEx])
  })
})

const ANLZ = '/PIONEER/USBANLZ/1/a/ANLZ0000.DAT'

const LOOP = { ID: 'l', InMsec: 158_000, OutMsec: 166_000, Kind: 0, ColorTableIndex: null }

async function collection() {
  const dir = await mkdtemp(join(tmpdir(), 'surco-rbwaveq-'))
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content: ORGANISE_FIXTURE.content.map((c) =>
      c.ID === '103' ? { ...c, AnalysisDataPath: ANLZ, Analysed: 105 } : c,
    ),
    cueRows: [{ ...LOOP, ContentID: '103' }],
  })
  mkdirSync(join(dir, 'share/PIONEER/USBANLZ/1/a'), { recursive: true })
  const dat = join(dir, 'share', ANLZ)
  const files = {
    dat,
    ext: dat.replace(/DAT$/, 'EXT'),
    twoEx: dat.replace(/DAT$/, '2EX'),
  }
  writeFileSync(files.dat, anlzFixture('wav', 'DAT'))
  writeFileSync(files.ext, anlzFixture('wav', 'EXT'))
  writeFileSync(files.twoEx, anlzFixture('wav', '2EX'))
  const db = openRekordboxDb(path, { readonly: true })
  if (!db) throw new Error('did not open')
  const read = readTrackCues(db, join(dir, 'share'), '103', { wave: false })
  db.close()
  if (!read) throw new Error('no read')
  return { path, files, gridFingerprint: read.gridFingerprint, fingerprint: read.fingerprint }
}

function loopOf(path: string) {
  const db = openRekordboxDb(path, { readonly: true })
  if (!db) throw new Error('did not open')
  try {
    return db.prepare(`SELECT InMsec, OutMsec FROM djmdCue WHERE ID = 'l'`).get()
  } finally {
    db.close()
  }
}

const deps = (over = {}) => ({
  ensureClosed: vi.fn(async () => true),
  sessionBackup: vi.fn(async () => {}),
  now: () => new Date('2026-12-17T19:00:00.000Z'),
  waves: vi.fn(async () => todayWaves()),
  ...TWIN_PATHS,
  ...over,
})

const RELOCATED = [
  { fromMs: 0, shiftMs: -75 },
  { fromMs: 15_000, shiftMs: 70 },
]

const KEPT_LOOP = { id: 'l', ms: 158_000, kind: 0, color: null }

// The editor sends every relocated save with its grid, the stored one relocated (cueDraft.ts).
const op = (over: Partial<CuesOp> = {}): CuesOp => ({
  id: 'r',
  kind: 'cues',
  contentId: '103',
  path: '/Volumes/NoSuchNAS/Music/Gowan.wav',
  label: 'Gowan',
  wanted: [KEPT_LOOP],
  fingerprint: `l|0|158000|`,
  relocated: RELOCATED,
  grid: { bpm: 128, anchorMs: 24 },
  gridFingerprint: gridFingerprint(beatGrid(anlzFixture('wav', 'DAT'))),
  ...over,
})

const snapshot = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([k, p]) => [k, readFileSync(p)]))

describe("saving a relocated track writes today's waveform with it", () => {
  it("writes the waveform of the track's file when the save was relocated", async () => {
    const { path, files, gridFingerprint } = await collection()
    const d = deps()
    const result = await applyRekordboxBatch(
      path,
      [op({ grid: { bpm: 128, anchorMs: 25 }, gridFingerprint })],
      d,
    )
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true })
    expect(d.waves).toHaveBeenCalledWith('/Volumes/NoSuchNAS/Music/Gowan.wav')
    expect(Math.abs((colorWaveSpanMs(readFileSync(files.ext)) ?? 0) - TODAY_MS)).toBeLessThan(7)
  })

  // rekordbox reads a track's length off the file when it imports it and never again; the
  // relocated save puts the analysis on today's audio, so the row's length goes with it.
  it("gives the row today's length in whole seconds, as a repoint does", async () => {
    const { path } = await collection()
    await applyRekordboxBatch(path, [op()], deps({ waves: vi.fn(async () => todayWaves(130_400)) }))
    const db = openRekordboxDb(path, { readonly: true })
    if (!db) throw new Error('no collection')
    try {
      expect(db.prepare(`SELECT Length FROM djmdContent WHERE ID = '103'`).get()).toEqual({
        Length: 130,
      })
    } finally {
      db.close()
    }
  })

  // Its phrases are reindexed onto the grid it writes; with none they would be put on the old
  // audio's grid, off today's music, and rekordbox would keep cues on today's audio under it.
  it('refuses a relocated save that brings no grid, writing nothing', async () => {
    const { path, files } = await collection()
    const before = snapshot(files)
    const d = deps()
    const result = await applyRekordboxBatch(
      path,
      [op({ grid: undefined, gridFingerprint: undefined })],
      d,
    )
    expect(result.ok && result.outcomes[0]).toEqual({
      id: 'r',
      applied: false,
      notices: [{ code: 'cues-invalid', track: 'Gowan' }],
    })
    expect(d.waves).not.toHaveBeenCalled()
    for (const [k, bytes] of Object.entries(snapshot(files)))
      expect(bytes.equals(before[k])).toBe(true)
  })

  it('leaves the waveform alone on a save that was not relocated', async () => {
    const { path, files, gridFingerprint } = await collection()
    const d = deps()
    const before = sectionOf(readFileSync(files.ext), 'PWV5')
    await applyRekordboxBatch(
      path,
      [op({ relocated: undefined, grid: { bpm: 128, anchorMs: 25 }, gridFingerprint })],
      d,
    )
    expect(d.waves).not.toHaveBeenCalled()
    expect(sectionOf(readFileSync(files.ext), 'PWV5').equals(before)).toBe(true)
  })

  it("refuses a relocated save whose file gives no waveform, so rekordbox never keeps cues and grid on today's audio under the old audio's wave", async () => {
    const { path, files } = await collection()
    const before = snapshot(files)
    const result = await applyRekordboxBatch(path, [op()], deps({ waves: vi.fn(async () => null) }))
    expect(result.ok && result.outcomes[0]).toEqual({
      id: 'r',
      applied: false,
      reason: 'write-failed',
      notices: [{ code: 'cues-no-wave', track: 'Gowan' }],
    })
    for (const [k, bytes] of Object.entries(snapshot(files)))
      expect(bytes.equals(before[k])).toBe(true)
  })

  // The loop of 158 s to 166 s starts before the jump at 159 s and ends after it: each end moves
  // with its own piece of audio.
  it('moves a loop with its pieces, start and end each with their own', async () => {
    const { path } = await collection()
    const result = await applyRekordboxBatch(
      path,
      [
        op({
          relocated: [
            { fromMs: 0, shiftMs: -75 },
            { fromMs: 159_000, shiftMs: 70 },
          ],
          wanted: [{ ...KEPT_LOOP, ms: 157_925 }],
        }),
      ],
      deps(),
    )
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true })
    expect(loopOf(path)).toEqual({ InMsec: 157_925, OutMsec: 166_070 })
  })

  it('still refuses a loop moved in a save that was not relocated', async () => {
    const { path } = await collection()
    const result = await applyRekordboxBatch(
      path,
      [op({ relocated: undefined, wanted: [{ ...KEPT_LOOP, ms: 157_925 }] })],
      deps(),
    )
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: false })
    expect(loopOf(path)).toEqual({ InMsec: 158_000, OutMsec: 166_000 })
  })

  // The grid is laid to the end of the audio it is saved on: the old analysis's span would
  // leave the end of a longer file without beats, or beats past the end of a shorter one.
  it("lays the grid of a relocated save up to the end of today's audio", async () => {
    const beatsTo = async (ms: number) => {
      const { path, gridFingerprint } = await collection()
      const result = await applyRekordboxBatch(
        path,
        [op({ grid: { bpm: 128, anchorMs: 25 }, gridFingerprint })],
        deps({ waves: vi.fn(async () => todayWaves(ms)) }),
      )
      expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true })
      const db = openRekordboxDb(path, { readonly: true })
      if (!db) throw new Error('no collection')
      try {
        return readTrackCues(db, join(path, '../share'), '103')?.grid.map((b) => b.ms) ?? []
      } finally {
        db.close()
      }
    }
    const beat = 60_000 / 128
    const longer = await beatsTo(130_000)
    expect(longer.at(-1)).toBeGreaterThan(130_000 - beat)
    expect(longer.at(-1)).toBeLessThanOrEqual(130_000)
    const shorter = await beatsTo(TODAY_MS)
    expect(shorter.at(-1)).toBeGreaterThan(TODAY_MS - beat)
    expect(shorter.at(-1)).toBeLessThanOrEqual(TODAY_MS)
  })

  // rekordbox's phrases name beats of its grid by number: moved a whole 22 s with today's
  // audio, each must name the beat of the saved grid at the same music, or every phrase starts
  // 47 beats early.
  it('puts each phrase on the beat of the saved grid at the same music', async () => {
    const { path, files, gridFingerprint } = await collection()
    const share = join(path, '../share')
    const gridNow = () => {
      const db = openRekordboxDb(path, { readonly: true })
      if (!db) throw new Error('no collection')
      try {
        return readTrackCues(db, share, '103')?.grid.map((b) => b.ms) ?? []
      } finally {
        db.close()
      }
    }
    const old = gridNow()
    const before = phrases(readFileSync(files.ext))?.entries ?? []
    const shift = 22_170
    const bpm = 60_000 / ((old[old.length - 1] - old[0]) / (old.length - 1))
    const result = await applyRekordboxBatch(
      path,
      [
        op({
          relocated: [{ fromMs: 0, shiftMs: shift }],
          grid: { bpm, anchorMs: old[0] + shift },
          gridFingerprint,
          wanted: [{ ...KEPT_LOOP, ms: 158_000 + shift }],
        }),
      ],
      deps({ waves: vi.fn(async () => todayWaves(130_000)) }),
    )
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true })
    const now = gridNow()
    const after = phrases(readFileSync(files.ext))?.entries ?? []
    expect(after.length).toBe(before.length)
    for (const [i, p] of after.entries()) {
      expect(p.beat).not.toBe(before[i].beat)
      expect(Math.abs(now[p.beat - 1] - (old[before[i].beat - 1] + shift))).toBeLessThan(
        30_000 / bpm,
      )
    }
  })

  it('leaves the phrases byte for byte when no piece moves by half a beat', async () => {
    const { path, files } = await collection()
    const pssi = Buffer.from(sectionOf(readFileSync(files.ext), 'PSSI'))
    const result = await applyRekordboxBatch(
      path,
      [
        op({
          relocated: [
            { fromMs: 0, shiftMs: -76 },
            { fromMs: 60_000, shiftMs: 69 },
          ],
        }),
      ],
      deps(),
    )
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true })
    expect(sectionOf(readFileSync(files.ext), 'PSSI').equals(pssi)).toBe(true)
  })

  it('puts the three analysis files back exactly when the collection write fails, grid and waveform alike', async () => {
    const { path, files, gridFingerprint } = await collection()
    const before = snapshot(files)
    const result = await applyRekordboxBatch(
      path,
      [op({ grid: { bpm: 128, anchorMs: 25 }, gridFingerprint })],
      deps({
        onWrite: () => {
          throw new Error('disk full')
        },
      }),
    )
    expect(result.ok).toBe(false)
    for (const [k, bytes] of Object.entries(snapshot(files)))
      expect(bytes.equals(before[k])).toBe(true)
  })
})

describe("today's waveform of a relocated save", () => {
  async function audioFile() {
    const dir = await mkdtemp(join(tmpdir(), 'surco-rbwavef-'))
    const file = join(dir, 'Gowan.wav')
    writeFileSync(file, 'audio')
    return file
  }

  const runnerDeps = (over = {}) => ({
    ffmpegPath: '/ffmpeg',
    properties: vi.fn(async () => ({ sampleRateHz: 44100, codec: 'pcm_s16le' })),
    duration: vi.fn(async () => 30.5),
    shift: vi.fn(async () => 12),
    work: vi.fn(async () => todayWaves()),
    ...over,
  })

  it("decodes the file on rekordbox's timeline, as its own analysis does", async () => {
    const file = await audioFile()
    const d = runnerDeps()
    await todayWavesRunner(d)(file)
    expect(d.work).toHaveBeenCalledWith({
      input: file,
      ffmpegPath: '/ffmpeg',
      sampleRate: 44100,
      codec: 'pcm_s16le',
      shiftMs: 12,
      durationMs: 30500,
    })
  })

  it('decodes a file once while the save waits for rekordbox to close, however often the queue tries it', async () => {
    const file = await audioFile()
    const d = runnerDeps()
    const waves = todayWavesRunner(d)
    await waves(file)
    await waves(file)
    expect(d.work).toHaveBeenCalledTimes(1)
  })

  // Each try of the queue asks for every relocated save in it, while rekordbox stays open.
  it('decodes each of a crate of relocated tracks once across tries', async () => {
    const files = await Promise.all(Array.from({ length: 12 }, () => audioFile()))
    const d = runnerDeps()
    const waves = todayWavesRunner(d)
    for (let tryAgain = 0; tryAgain < 3; tryAgain++) for (const f of files) await waves(f)
    expect(d.work).toHaveBeenCalledTimes(12)
  })

  // Written, the waves are in the analysis: kept, a crate's worth would hold about 0.6 MB a
  // ten-minute track for nothing.
  it('lets go of the waves of a file once its save is written', async () => {
    const file = await audioFile()
    const d = runnerDeps()
    const waves = todayWavesRunner(d)
    await waves(file)
    waves.forget(file)
    await waves(file)
    expect(d.work).toHaveBeenCalledTimes(2)
  })

  it('names the files of the relocated saves a batch wrote, and no other', () => {
    const saves = [
      op({ id: 'a', path: '/m/a.wav' }),
      op({ id: 'b', path: '/m/b.wav' }),
      op({ id: 'c', path: '/m/c.wav', relocated: undefined }),
    ]
    const outcomes = [
      { id: 'a', applied: true, notices: [] },
      { id: 'b', applied: false, notices: [] },
      { id: 'c', applied: true, notices: [] },
    ]
    expect(wavesWritten(saves, { ok: true, wrote: true, outcomes })).toEqual(['/m/a.wav'])
    expect(wavesWritten(saves, { ok: false, reason: 'write-failed', written: outcomes })).toEqual([
      '/m/a.wav',
    ])
  })

  it('decodes the file again once it changed, since the waveform is of the audio that plays', async () => {
    const file = await audioFile()
    const d = runnerDeps()
    const waves = todayWavesRunner(d)
    await waves(file)
    writeFileSync(file, 'audio, edited again')
    await waves(file)
    expect(d.work).toHaveBeenCalledTimes(2)
  })

  it('tries again a file that gave no waveform, as the NAS may serve it next time', async () => {
    const file = await audioFile()
    const work = vi.fn(async () => null as AnalysisWaves | null)
    work.mockRejectedValueOnce(new Error('EIO'))
    const waves = todayWavesRunner(runnerDeps({ work }))
    await expect(waves(file)).resolves.toBeNull()
    await waves(file)
    await waves(file)
    expect(work).toHaveBeenCalledTimes(3)
  })
})
