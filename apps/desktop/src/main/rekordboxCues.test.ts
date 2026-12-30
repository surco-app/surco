import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { ExistingCue } from '../shared/cueRules'
import { gridFingerprint } from '../shared/gridEdit'
import {
  anlzFile,
  pqtzSection,
  pssiSection,
  pwavSection,
  pwv5Section,
  section,
} from './anlzFixture'
import { encodePqt2 } from './anlzWrite'
import {
  applyCueChanges,
  cueFingerprint,
  readTrackCues,
  shiftCues,
  silentCues,
} from './rekordboxCues'
import { openRekordboxDb } from './rekordboxDb'
import { ORGANISE_FIXTURE, writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'

const ANLZ = '/PIONEER/USBANLZ/219/e40e4/ANLZ0000.DAT'
const BEATS = Array.from({ length: 64 }, (_, i) => i * 500)

async function collection(
  over: {
    analysed?: boolean
    ext?: Buffer | null
    dat?: Buffer
    path?: string
    extraRows?: { ID: string; InMsec: number; Kind: number; OutMsec: number | null }[]
    analysedBits?: number
  } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'surco-rbcues-'))
  const path = join(dir, 'master.db')
  const content = ORGANISE_FIXTURE.content.map((c) =>
    c.ID === '103'
      ? {
          ...c,
          AnalysisDataPath: over.analysed === false ? '' : (over.path ?? ANLZ),
          ...(over.analysedBits === undefined ? {} : { Analysed: over.analysedBits }),
        }
      : c,
  )
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content,
    cueRows: [
      { ID: 'q2', ContentID: '103', InMsec: 8000, Kind: 1, ColorTableIndex: 1 },
      { ID: 'q1', ContentID: '103', InMsec: 8000, Kind: 0, ColorTableIndex: null },
      { ID: 'q3', ContentID: '103', InMsec: 16000, Kind: 0, ColorTableIndex: null },
      ...(over.extraRows ?? []).map((r) => ({ ...r, ContentID: '103', ColorTableIndex: null })),
    ],
  })
  const share = join(dir, 'share')
  mkdirSync(join(share, '/PIONEER/USBANLZ/219/e40e4'), { recursive: true })
  writeFileSync(
    join(share, ANLZ),
    over.dat ?? anlzFile(pqtzSection(BEATS), pwavSection([31, 0, 16])),
  )
  if (over.ext !== null)
    writeFileSync(
      join(share, ANLZ.replace('.DAT', '.EXT')),
      over.ext ??
        anlzFile(
          pssiSection(1, [
            { beat: 1, kind: 1 },
            { beat: 33, kind: 5 },
          ]),
          pwv5Section([{ r: 7, g: 7, b: 7, h: 31 }]),
        ),
    )
  const db = openRekordboxDb(path, { readonly: true })
  if (!db) throw new Error('did not open')
  return { db, share }
}

describe('readTrackCues', () => {
  // rekordbox's lock says the DJ took that grid as it is, but Surco sets the same bit on
  // every grid it saves so rekordbox does not analyse it away. Only a lock on a grid Surco
  // never wrote is the DJ's own word, and the batch must not write over it.
  it('says the DJ locked the grid when it is locked and Surco never wrote it', async () => {
    const { db, share } = await collection({ analysedBits: 233 })
    const asked: string[] = []
    const read = readTrackCues(db, share, '103', {
      ownGrid: (dat) => {
        asked.push(dat)
        return false
      },
    })
    expect(read?.gridLockedByDj).toBe(true)
    expect(asked).toEqual([join(share, ANLZ)])
  })

  it("does not take for the DJ's the lock Surco put when it saved the grid", async () => {
    const { db, share } = await collection({ analysedBits: 233 })
    expect(readTrackCues(db, share, '103', { ownGrid: () => true })?.gridLockedByDj).toBeUndefined()
  })

  // Surco writes a grid in whole milliseconds, so the fractions rekordbox keeps beside it are
  // all zero; rekordbox's own analysis and a grid moved by hand leave fractions. The copy
  // Surco left says less: it is still there after the DJ put their grid back, and it is not
  // there on another Mac.
  const fine = (beats: number[]) =>
    anlzFile(
      encodePqt2(
        beats.map((ms, i) => ({ ms, beat: (i % 4) + 1 })),
        120,
      ),
    )

  it("takes for the DJ's a locked grid with fractions of a millisecond, even with a copy of Surco's there", async () => {
    const { db, share } = await collection({
      analysedBits: 233,
      ext: fine(BEATS.map((ms) => ms + 0.4)),
    })
    expect(readTrackCues(db, share, '103', { ownGrid: () => true })?.gridLockedByDj).toBe(true)
  })

  it("takes for Surco's a locked grid in whole milliseconds, with no copy of it on this Mac", async () => {
    const { db, share } = await collection({ analysedBits: 233, ext: fine(BEATS) })
    expect(
      readTrackCues(db, share, '103', { ownGrid: () => false })?.gridLockedByDj,
    ).toBeUndefined()
  })

  it('says nothing of a lock on a grid rekordbox holds unlocked', async () => {
    const { db, share } = await collection({ analysedBits: 105 })
    expect(
      readTrackCues(db, share, '103', { ownGrid: () => false })?.gridLockedByDj,
    ).toBeUndefined()
  })

  it('fingerprints the grid it read, so a save can tell rekordbox moved the grid since', async () => {
    const { db, share } = await collection()
    const read = readTrackCues(db, share, '103')
    expect(read?.gridFingerprint).toBe(gridFingerprint(read?.grid ?? []))
    expect(read?.gridFingerprint).not.toBe('')
  })

  it('reads the grid, the strong parts, the cues and the colour waveform', async () => {
    const { db, share } = await collection()
    const read = readTrackCues(db, share, '103')
    expect(read).toMatchObject({
      contentId: '103',
      analysed: true,
      strong: [{ start: BEATS[32], end: BEATS[63] }],
      wave: [{ h: 1, rgb: [255, 255, 255] }],
    })
    expect(read?.grid.slice(0, 5)).toEqual([
      { ms: 0, beat: 1, bpm: 145 },
      { ms: 500, beat: 2, bpm: 145 },
      { ms: 1000, beat: 3, bpm: 145 },
      { ms: 1500, beat: 4, bpm: 145 },
      { ms: 2000, beat: 1, bpm: 145 },
    ])
    expect(read?.phrases).toEqual([
      { ms: 0, kind: 'intro' },
      { ms: 16000, kind: 'chorus' },
    ])
    expect(read?.cues.map((c) => c.id).sort()).toEqual(['q1', 'q2', 'q3'])
    db.close()
  })
  it('reads each phrase with the name rekordbox shows, for the phrase band', async () => {
    const { db, share } = await collection()
    expect(readTrackCues(db, share, '103')?.sections).toEqual([
      { ms: 0, label: 'Intro', kind: 'intro' },
      { ms: 16000, label: 'Chorus', kind: 'chorus' },
    ])
    db.close()
  })
  it('reads no phrases for a track without an .EXT, so flows counting from phrases place nothing', async () => {
    const { db, share } = await collection({ ext: null })
    expect(readTrackCues(db, share, '103')?.phrases).toEqual([])
    expect(readTrackCues(db, share, '103')?.sections).toEqual([])
    db.close()
  })
  it('takes the duration from the colour waveform rekordbox drew, not the whole seconds of Length, so a click maps to the beat under it', async () => {
    const entries = Array.from({ length: 45526 }, () => ({ r: 7, g: 7, b: 7, h: 31 }))
    const { db, share } = await collection({ ext: anlzFile(pwv5Section(entries)) })
    expect(readTrackCues(db, share, '103')?.durationMs).toBeCloseTo((45526 * 1000) / 150, 6)
    db.close()
  })

  it('takes the duration from the colour waveform also for a read without waveforms', async () => {
    const entries = Array.from({ length: 45526 }, () => ({ r: 7, g: 7, b: 7, h: 31 }))
    const { db, share } = await collection({ ext: anlzFile(pwv5Section(entries)) })
    expect(readTrackCues(db, share, '103', { wave: false })?.durationMs).toBeCloseTo(
      (45526 * 1000) / 150,
      6,
    )
    db.close()
  })

  it('tells where the track starts to sound, also for a read without waveforms, so the first-beat cue skips a grid that starts in silence', async () => {
    const entries = [
      ...Array.from({ length: 300 }, () => ({ r: 0, g: 0, b: 0, h: 0 })),
      ...Array.from({ length: 300 }, () => ({ r: 7, g: 7, b: 7, h: 20 })),
    ]
    const { db, share } = await collection({ ext: anlzFile(pwv5Section(entries)) })
    expect(readTrackCues(db, share, '103', { wave: false })?.soundFromMs).toBe(2000)
    db.close()
  })

  it('tells where the track stops sounding, so the way-out cue counts from the music and not from the silence after it', async () => {
    const entries = [
      ...Array.from({ length: 300 }, () => ({ r: 7, g: 7, b: 7, h: 20 })),
      ...Array.from({ length: 300 }, () => ({ r: 0, g: 0, b: 0, h: 0 })),
    ]
    const { db, share } = await collection({ ext: anlzFile(pwv5Section(entries)) })
    expect(readTrackCues(db, share, '103', { wave: false })?.soundToMs).toBe(2000)
    db.close()
  })

  it('says nothing of where the sound starts without a colour waveform', async () => {
    const { db, share } = await collection({ ext: null })
    expect(readTrackCues(db, share, '103')).not.toHaveProperty('soundFromMs', expect.anything())
    expect(readTrackCues(db, share, '103')).not.toHaveProperty('soundToMs', expect.anything())
    db.close()
  })

  it('keeps Length as the duration when there is no colour waveform', async () => {
    const { db, share } = await collection({ ext: null })
    expect(readTrackCues(db, share, '103')?.durationMs).toBe(300000)
    db.close()
  })

  it('tells how long the analysed audio was only from the colour waveform, as Length goes stale with the analysis and cannot tell another audio', async () => {
    const entries = Array.from({ length: 45526 }, () => ({ r: 7, g: 7, b: 7, h: 31 }))
    const drawn = await collection({ ext: anlzFile(pwv5Section(entries)) })
    expect(readTrackCues(drawn.db, drawn.share, '103', { wave: false })?.analysisMs).toBeCloseTo(
      (45526 * 1000) / 150,
      6,
    )
    drawn.db.close()
    const bare = await collection({ ext: null })
    expect(readTrackCues(bare.db, bare.share, '103')).not.toHaveProperty('analysisMs')
    bare.db.close()
  })

  it('falls back to the monochrome preview waveform without an .EXT', async () => {
    const { db, share } = await collection({ ext: null })
    expect(readTrackCues(db, share, '103')?.wave?.[0]).toEqual({ h: 1, rgb: null })
    db.close()
  })
  it('says a track rekordbox has not analysed yet, since a track plan A added has no grid or marking', async () => {
    const { db, share } = await collection({ analysed: false })
    expect(readTrackCues(db, share, '103')).toMatchObject({ analysed: false, grid: [], wave: null })
    db.close()
  })

  it('answers null for an entry that is gone', async () => {
    const { db, share } = await collection()
    expect(readTrackCues(db, share, '999')).toBeNull()
    db.close()
  })
  it('does not build the waveforms for a whole-collection read but keeps the strong parts', async () => {
    const { db, share } = await collection()
    const read = readTrackCues(db, share, '103', { wave: false })
    expect(read).toMatchObject({
      analysed: true,
      wave: null,
      strong: [{ start: BEATS[32], end: BEATS[63] }],
    })
    db.close()
  })

  it('reads a truncated PSSI as not analysed instead of throwing', async () => {
    const { db, share } = await collection({
      ext: anlzFile(section('PSSI', Buffer.alloc(0), Buffer.alloc(2))),
    })
    expect(readTrackCues(db, share, '103')).toMatchObject({ analysed: false, grid: [], wave: null })
    db.close()
  })

  it('keeps a good grid when the colour waveform is truncated', async () => {
    const { db, share } = await collection({
      ext: anlzFile(
        pssiSection(1, [{ beat: 1, kind: 1 }]),
        section('PWV5', Buffer.alloc(0), Buffer.alloc(0)),
      ),
    })
    expect(readTrackCues(db, share, '103')).toMatchObject({ analysed: true, wave: null })
    expect(readTrackCues(db, share, '103')?.grid).toHaveLength(64)
    db.close()
  })

  it('reads a track whose DAT is missing from disk as not analysed', async () => {
    const { db, share } = await collection()
    rmSync(join(share, ANLZ))
    expect(readTrackCues(db, share, '103')).toMatchObject({ analysed: false, grid: [], wave: null })
    db.close()
  })

  it('never reads an analysis path that climbs out of the share folder', async () => {
    const { db, share } = await collection({ path: '/../outside/ANLZ0000.DAT' })
    mkdirSync(join(share, '..', 'outside'), { recursive: true })
    writeFileSync(
      join(share, '..', 'outside', 'ANLZ0000.DAT'),
      anlzFile(pqtzSection(BEATS), pwavSection([31, 0, 16])),
    )
    expect(readTrackCues(db, share, '103')).toMatchObject({ analysed: false, grid: [], wave: null })
    db.close()
  })

  it('reads a truncated DAT as not analysed instead of throwing', async () => {
    const full = anlzFile(pqtzSection(BEATS), pwavSection([31, 0, 16]))
    const { db, share } = await collection({ dat: full.subarray(0, 40) })
    expect(readTrackCues(db, share, '103')).toMatchObject({ analysed: false, grid: [] })
    db.close()
  })

  it('returns cue rows typed as the existing cues the change planner takes, so no mapping can drift', async () => {
    const { db, share } = await collection()
    const existing: ExistingCue[] = readTrackCues(db, share, '103')?.cues ?? []
    expect(existing.find((c) => c.id === 'q2')).toEqual({ id: 'q2', ms: 8000, kind: 1, color: 1 })
    db.close()
  })
})

// A cue before the music loads the deck on nothing. The list asks this of every track it shows,
// so it is its own light read: the grid, where the sound starts and the cues, and no more.
describe('silentCues', () => {
  const quietThenLoud = anlzFile(
    pwv5Section([
      ...Array.from({ length: 300 }, () => ({ r: 0, g: 0, b: 0, h: 0 })),
      ...Array.from({ length: 300 }, () => ({ r: 7, g: 7, b: 7, h: 20 })),
    ]),
  )
  const early = { ID: 'q9', InMsec: 500, Kind: 1, OutMsec: null }

  it('tells how long before the first beat that sounds the earliest cue sits', async () => {
    const { db, share } = await collection({ ext: quietThenLoud, extraRows: [early] })
    expect(silentCues(db, share, ['103', '101'])).toEqual({ '103': 1500 })
    db.close()
  })

  it('names no track whose cues all come with the music', async () => {
    const { db, share } = await collection({ ext: quietThenLoud })
    expect(silentCues(db, share, ['103'])).toEqual({})
    db.close()
  })

  it('counts no loop, which the DJ may hold anywhere', async () => {
    const { db, share } = await collection({
      ext: quietThenLoud,
      extraRows: [{ ...early, OutMsec: 2500 }],
    })
    expect(silentCues(db, share, ['103'])).toEqual({})
    db.close()
  })

  it('reads the others of the batch when one track’s analysis cannot be read', async () => {
    const { db, share } = await collection({ ext: quietThenLoud, extraRows: [early] })
    const throwing = (id: string) => {
      if (id === 'bad') throw new RangeError('cut short')
      return undefined
    }
    expect(silentCues(db, share, ['bad', '103'], throwing)).toEqual({ '103': 1500 })
    db.close()
  })

  it('takes the cues a queued save will leave over the ones in the collection', async () => {
    const { db, share } = await collection({ ext: quietThenLoud, extraRows: [early] })
    expect(silentCues(db, share, ['103'], () => [{ ms: 2000 }, { ms: 8000 }])).toEqual({})
    expect(silentCues(db, share, ['103'], () => undefined)).toEqual({ '103': 1500 })
    db.close()
  })

  it('names no track while nothing says where its sound starts', async () => {
    const { db, share } = await collection({ ext: null, extraRows: [early] })
    expect(silentCues(db, share, ['103'])).toEqual({})
    db.close()
  })
})

describe('readTrackCues on loops', () => {
  it('marks a row with an out point as a loop, so the editor never moves only its start', async () => {
    const { db, share } = await collection({
      extraRows: [
        { ID: 'l1', InMsec: 20000, Kind: 0, OutMsec: 24000 },
        { ID: 'l2', InMsec: 22000, Kind: 2, OutMsec: 23000 },
        { ID: 'n1', InMsec: 26000, Kind: 0, OutMsec: null },
      ],
    })
    const cues = readTrackCues(db, share, '103')?.cues ?? []
    expect(cues.filter((c) => c.loop).map((c) => c.id)).toEqual(['l1', 'l2'])
    expect(cues.find((c) => c.id === 'n1')).toEqual({ id: 'n1', ms: 26000, kind: 0, color: null })
    db.close()
  })
})

describe('cueFingerprint', () => {
  it('changes with any cue rekordbox added, moved, recoloured or deleted and ignores their order', () => {
    const a = { id: 'q1', ms: 8000, kind: 0, color: null }
    const b = { id: 'q2', ms: 8000, kind: 1, color: 1 }
    expect(cueFingerprint([a, b])).toBe(cueFingerprint([b, a]))
    expect(cueFingerprint([a, { ...b, color: 22 }])).not.toBe(cueFingerprint([a, b]))
    expect(cueFingerprint([a])).not.toBe(cueFingerprint([a, b]))
  })
})

describe('applyCueChanges', () => {
  const NOW = new Date('2026-10-18T19:00:00.000Z')
  const STAMP = '2026-10-18 19:00:00.000 +00:00'

  async function writable() {
    const dir = await mkdtemp(join(tmpdir(), 'surco-rbcuew-'))
    const path = join(dir, 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      cueRows: [
        { ID: 'q2', ContentID: '103', InMsec: 8000, Kind: 1, ColorTableIndex: 1 },
        { ID: 'q1', ContentID: '103', InMsec: 8000, Kind: 0, ColorTableIndex: null },
        { ID: 'q3', ContentID: '103', InMsec: 16000, Kind: 0, ColorTableIndex: null },
        { ID: 'other', ContentID: '104', InMsec: 1000, Kind: 0, ColorTableIndex: null },
      ],
    })
    const db = openRekordboxDb(path)
    if (!db) throw new Error('did not open')
    return db
  }

  const changes = {
    insert: [
      { ms: 4000, kind: 2, color: 22 },
      { ms: 4000, kind: 0, color: null },
    ],
    update: [{ id: 'q2', kind: 3, color: 1 }],
    remove: ['q3'],
  }

  // A grid moved by hand leaves its cues on fractions of a millisecond. rekordbox keeps whole ones,
  // and the beats the same save writes are rounded: a cue left on the fraction sits off its beat.
  it('writes moved and new cues in whole milliseconds, on the beats the save rounds', async () => {
    const db = await writable()
    applyCueChanges(
      db,
      '103',
      {
        insert: [{ ms: 4000.62, kind: 2, color: 22 }],
        update: [{ id: 'q2', kind: 1, color: 1, ms: 12000.71 }],
        remove: [],
      },
      { now: NOW },
    )
    const rows = db
      .prepare("SELECT InMsec FROM djmdCue WHERE ContentID = '103' AND Kind != 0 ORDER BY InMsec")
      .all()
    expect(rows).toEqual([{ InMsec: 4001 }, { InMsec: 12001 }])
  })

  it('moves a cue in place, keeping its row so rekordbox keeps its identity', async () => {
    const db = await writable()
    db.prepare(
      `INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count) VALUES ('uuid-c-103', '103', ?, 1)`,
    ).run(JSON.stringify([{ ID: 'q2', Kind: 1, InMsec: 8000, InFrame: 1200 }]))
    expect(
      applyCueChanges(
        db,
        '103',
        { insert: [], update: [{ id: 'q2', kind: 1, color: 1, ms: 12000 }], remove: [] },
        { now: NOW },
      ),
    ).toBe(1)
    expect(
      db
        .prepare(
          `SELECT InMsec, InFrame, Kind, ColorTableIndex, updated_at FROM djmdCue WHERE ID = 'q2'`,
        )
        .get(),
    ).toEqual({ InMsec: 12000, InFrame: 1800, Kind: 1, ColorTableIndex: 1, updated_at: STAMP })
    const cc = db.prepare(`SELECT Cues FROM contentCue WHERE ContentID = '103'`).get() as {
      Cues: string
    }
    expect(JSON.parse(cc.Cues)).toEqual([
      {
        ID: 'q2',
        Kind: 1,
        InMsec: 12000,
        InFrame: 1800,
        updated_at: '2026-10-18T19:00:00.000+00:00',
      },
    ])
    db.close()
  })

  // A loop moved onto today's audio moves its end with it, both in djmdCue and in contentCue,
  // the two places rekordbox reads it from.
  it('moves the end of a loop it is told to, beside its start', async () => {
    const db = await writable()
    db.prepare(
      `INSERT INTO djmdCue (ID, ContentID, InMsec, InFrame, Kind, Color, ColorTableIndex, OutMsec,
         OutFrame, OutMpegFrame, rb_local_deleted) VALUES ('l', '103', 158000, 23700, 0, -1, NULL,
         166000, 24900, 7, 0)`,
    ).run()
    db.prepare(
      `INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count) VALUES ('uuid-c-103', '103', ?, 1)`,
    ).run(
      JSON.stringify([
        {
          ID: 'l',
          Kind: 0,
          InMsec: 158000,
          InFrame: 23700,
          OutMsec: 166000,
          OutFrame: 24900,
          OutMpegFrame: 7,
        },
      ]),
    )
    applyCueChanges(
      db,
      '103',
      {
        insert: [],
        update: [{ id: 'l', kind: 0, color: null, ms: 157925, outMs: 166070 }],
        remove: [],
      },
      { now: NOW },
    )
    expect(
      db
        .prepare(`SELECT InMsec, OutMsec, OutFrame, OutMpegFrame FROM djmdCue WHERE ID = 'l'`)
        .get(),
    ).toEqual({ InMsec: 157925, OutMsec: 166070, OutFrame: 24910, OutMpegFrame: 0 })
    const cc = db.prepare(`SELECT Cues FROM contentCue WHERE ContentID = '103'`).get() as {
      Cues: string
    }
    expect(JSON.parse(cc.Cues)[0]).toMatchObject({
      InMsec: 157925,
      OutMsec: 166070,
      OutFrame: 24910,
      OutMpegFrame: 0,
    })
    db.close()
  })

  it('writes the next track with the statements it compiled for the first, and still writes it whole, since compiling them again for each of thousands of tracks kept the window frozen longer', async () => {
    const db = await writable()
    applyCueChanges(db, '103', changes, { now: NOW })
    const prepare = vi.spyOn(db, 'prepare')
    expect(
      applyCueChanges(
        db,
        '104',
        {
          insert: [{ ms: 2000, kind: 1, color: 42 }],
          update: [{ id: 'other', kind: 0, color: null, ms: 3000 }],
          remove: [],
        },
        { now: NOW },
      ),
    ).toBe(2)
    expect(prepare).not.toHaveBeenCalled()
    prepare.mockRestore()
    expect(
      db.prepare(`SELECT InMsec, Kind FROM djmdCue WHERE ContentID = '104' ORDER BY InMsec`).all(),
    ).toEqual([
      { InMsec: 2000, Kind: 1 },
      { InMsec: 3000, Kind: 0 },
    ])
    const cc = db
      .prepare(`SELECT Cues, rb_cue_count FROM contentCue WHERE ContentID = '104'`)
      .get() as {
      Cues: string
      rb_cue_count: number
    }
    expect(cc.rb_cue_count).toBe(2)
    expect((JSON.parse(cc.Cues) as { InMsec: number }[]).map((e) => e.InMsec).sort()).toEqual([
      2000, 3000,
    ])
    db.close()
  })

  it('leaves the position alone when only the letter changes', async () => {
    const db = await writable()
    applyCueChanges(
      db,
      '103',
      { insert: [], update: [{ id: 'q2', kind: 3, color: 1 }], remove: [] },
      { now: NOW },
    )
    expect(db.prepare(`SELECT InMsec, InFrame FROM djmdCue WHERE ID = 'q2'`).get()).toMatchObject({
      InMsec: 8000,
    })
    db.close()
  })

  it('writes the cue rows the way the spike did and rekordbox accepted', async () => {
    const db = await writable()
    const ids = ['70001', '70002', '70003']
    expect(
      applyCueChanges(db, '103', changes, { now: NOW, newCueId: () => ids.shift() as string }),
    ).toBe(4)
    const row = (id: string) =>
      db.prepare('SELECT * FROM djmdCue WHERE ID = ?').get(id) as Record<string, unknown>
    expect(row('70001')).toMatchObject({
      ContentID: '103',
      ContentUUID: 'uuid-c-103',
      InMsec: 4000,
      InFrame: 600,
      OutMsec: -1,
      OutFrame: 0,
      InMpegFrame: 0,
      Kind: 2,
      Color: -1,
      ColorTableIndex: 22,
      rb_local_usn: null,
      rb_local_deleted: 0,
      created_at: STAMP,
    })
    expect(row('70002')).toMatchObject({ Kind: 0, ColorTableIndex: null })
    expect(row('q2')).toMatchObject({ Kind: 3, ColorTableIndex: 1, updated_at: STAMP })
    expect(Number(row('q2').rb_local_usn)).toBeGreaterThan(500)
    expect(db.prepare(`SELECT ID FROM djmdCue WHERE ID = 'q3'`).get()).toBeUndefined()
    db.close()
  })

  it('keeps contentCue and the track counters in step', async () => {
    const db = await writable()
    const ids = ['70001', '70002', '70003']
    applyCueChanges(db, '103', changes, { now: NOW, newCueId: () => ids.shift() as string })
    const cc = db.prepare(`SELECT * FROM contentCue WHERE ContentID = '103'`).get() as {
      ID: string
      Cues: string
      rb_cue_count: number
      rb_local_usn: number
    }
    expect(cc.ID).toBe('uuid-c-103')
    const entries = JSON.parse(cc.Cues) as { ID: string; Kind: number; updated_at: string }[]
    expect(entries.map((e) => e.ID).sort()).toEqual(['70001', '70002', 'q1', 'q2'])
    expect(cc.rb_cue_count).toBe(4)
    expect(entries.find((e) => e.ID === 'q2')).toMatchObject({
      Kind: 3,
      ContentUUID: 'uuid-c-103',
      created_at: '2026-01-01T00:00:00.000+00:00',
      updated_at: '2026-10-18T19:00:00.000+00:00',
    })
    const content = db
      .prepare(`SELECT CueUpdated, rb_local_usn, updated_at FROM djmdContent WHERE ID = '103'`)
      .get() as {
      CueUpdated: string
      rb_local_usn: number
      updated_at: string
    }
    expect(content.CueUpdated).toBe('4')
    expect(content.rb_local_usn).toBe(cc.rb_local_usn + 1)
    expect(content.updated_at).toBe(STAMP)
    db.close()
  })

  it('seeds contentCue timestamps in ISO form for a negative offset too', async () => {
    const db = await writable()
    db.prepare(
      `UPDATE djmdCue SET created_at = '2026-01-01 00:00:00.000 -05:00' WHERE ID = 'q1'`,
    ).run()
    applyCueChanges(db, '103', { insert: [], update: [], remove: ['q3'] }, { now: NOW })
    const cc = db.prepare(`SELECT Cues FROM contentCue WHERE ContentID = '103'`).get() as {
      Cues: string
    }
    const entries = JSON.parse(cc.Cues) as { ID: string; created_at: string }[]
    expect(entries.find((e) => e.ID === 'q1')?.created_at).toBe('2026-01-01T00:00:00.000-05:00')
    db.close()
  })

  // rekordbox also keeps an MP3 cue's position as an MPEG frame, which still points at where
  // the cue was: left beside the moved milliseconds it contradicts them, the same reason
  // shiftCues clears it.
  it('clears the MPEG positions of a cue it moves, since they still describe where it was', async () => {
    const db = await writable()
    db.prepare(`UPDATE djmdCue SET InMpegFrame = 6296, InMpegAbs = 1772826 WHERE ID = 'q2'`).run()
    db.prepare(
      `INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count) VALUES ('uuid-c-103', '103', ?, 1)`,
    ).run(
      JSON.stringify([
        { ID: 'q2', Kind: 1, InMsec: 8000, InFrame: 1200, InMpegFrame: 6296, InMpegAbs: 1772826 },
      ]),
    )

    applyCueChanges(
      db,
      '103',
      { insert: [], update: [{ id: 'q2', kind: 1, color: 1, ms: 12000 }], remove: [] },
      { now: NOW },
    )

    expect(db.prepare(`SELECT InMpegFrame, InMpegAbs FROM djmdCue WHERE ID = 'q2'`).get()).toEqual({
      InMpegFrame: 0,
      InMpegAbs: 0,
    })
    const cc = db.prepare(`SELECT Cues FROM contentCue WHERE ContentID = '103'`).get() as {
      Cues: string
    }
    expect(JSON.parse(cc.Cues)[0]).toMatchObject({ InMsec: 12000, InMpegFrame: 0, InMpegAbs: 0 })
    db.close()
  })

  // A recolour leaves the cue where it was, so its MPEG position is still true.
  it('keeps the MPEG positions of a cue it does not move', async () => {
    const db = await writable()
    db.prepare(`UPDATE djmdCue SET InMpegFrame = 6296, InMpegAbs = 1772826 WHERE ID = 'q2'`).run()

    applyCueChanges(
      db,
      '103',
      { insert: [], update: [{ id: 'q2', kind: 3, color: 1 }], remove: [] },
      { now: NOW },
    )

    expect(db.prepare(`SELECT InMpegFrame, InMpegAbs FROM djmdCue WHERE ID = 'q2'`).get()).toEqual({
      InMpegFrame: 6296,
      InMpegAbs: 1772826,
    })
    db.close()
  })

  it('updates an existing contentCue entry and drops the removed one', async () => {
    const db = await writable()
    db.prepare(
      `INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count) VALUES ('uuid-c-103', '103', ?, 2)`,
    ).run(
      JSON.stringify([
        { ID: 'q2', Kind: 1, InMsec: 8000 },
        { ID: 'q3', Kind: 0, InMsec: 16000 },
      ]),
    )
    applyCueChanges(
      db,
      '103',
      { insert: [], update: [{ id: 'q2', kind: 3, color: 1 }], remove: ['q3'] },
      { now: NOW },
    )
    const cc = db
      .prepare(`SELECT Cues, rb_cue_count FROM contentCue WHERE ContentID = '103'`)
      .get() as {
      Cues: string
      rb_cue_count: number
    }
    expect(JSON.parse(cc.Cues)).toEqual([
      { ID: 'q2', Kind: 3, InMsec: 8000, updated_at: '2026-10-18T19:00:00.000+00:00' },
    ])
    expect(cc.rb_cue_count).toBe(1)
    db.close()
  })

  it('keeps contentCue in step with the row when a cue is recoloured', async () => {
    const db = await writable()
    db.prepare(
      `INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count) VALUES ('uuid-c-103', '103', ?, 1)`,
    ).run(JSON.stringify([{ ID: 'q2', Kind: 1, InMsec: 8000, ColorTableIndex: 1 }]))
    applyCueChanges(
      db,
      '103',
      { insert: [], update: [{ id: 'q2', kind: 1, color: 42 }], remove: [] },
      { now: NOW },
    )
    const cc = db.prepare(`SELECT Cues FROM contentCue WHERE ContentID = '103'`).get() as {
      Cues: string
    }
    expect(JSON.parse(cc.Cues)).toEqual([
      {
        ID: 'q2',
        Kind: 1,
        InMsec: 8000,
        ColorTableIndex: 42,
        updated_at: '2026-10-18T19:00:00.000+00:00',
      },
    ])
    expect(db.prepare(`SELECT ColorTableIndex FROM djmdCue WHERE ID = 'q2'`).get()).toEqual({
      ColorTableIndex: 42,
    })
    db.close()
  })

  it('never updates or deletes a cue of another track even when handed its ID', async () => {
    const db = await writable()
    applyCueChanges(
      db,
      '103',
      { insert: [], update: [{ id: 'other', kind: 3, color: 1 }], remove: ['other'] },
      { now: NOW },
    )
    expect(
      db.prepare(`SELECT ID, Kind, updated_at FROM djmdCue WHERE ContentID = '104'`).all(),
    ).toEqual([{ ID: 'other', Kind: 0, updated_at: '2026-01-01 00:00:00.000 +00:00' }])
    db.close()
  })

  it('never touches another track nor writes anything for an empty change', async () => {
    const db = await writable()
    expect(applyCueChanges(db, '103', { insert: [], update: [], remove: [] }, { now: NOW })).toBe(0)
    expect(db.prepare(`SELECT CueUpdated FROM djmdContent WHERE ID = '103'`).get()).toEqual({
      CueUpdated: null,
    })
    applyCueChanges(db, '103', changes, { now: NOW })
    expect(db.prepare(`SELECT ID FROM djmdCue WHERE ContentID = '104'`).all()).toEqual([
      { ID: 'other' },
    ])
    db.close()
  })
})

describe('shiftCues', () => {
  const NOW = new Date('2026-10-24T19:00:00.000Z')
  const STAMP = '2026-10-24 19:00:00.000 +00:00'

  async function writable() {
    const dir = await mkdtemp(join(tmpdir(), 'surco-rbshift-'))
    const path = join(dir, 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      cueRows: [
        { ID: 'q2', ContentID: '103', InMsec: 8000, Kind: 1, ColorTableIndex: 1 },
        { ID: 'q1', ContentID: '103', InMsec: 8000, Kind: 0, ColorTableIndex: null },
        {
          ID: 'loop',
          ContentID: '103',
          InMsec: 16000,
          Kind: 2,
          ColorTableIndex: 1,
          OutMsec: 18000,
        },
        { ID: 'other', ContentID: '104', InMsec: 1000, Kind: 0, ColorTableIndex: null },
      ],
    })
    const db = openRekordboxDb(path)
    if (!db) throw new Error('did not open')
    return db
  }

  const rows = (db: NonNullable<ReturnType<typeof openRekordboxDb>>, contentId = '103') =>
    db
      .prepare(
        `SELECT ID, InMsec, InFrame, OutMsec, OutFrame FROM djmdCue WHERE ContentID = ? ORDER BY ID`,
      )
      .all(contentId)

  // Measured in the user's rekordbox 24/10: the same LAME MP3 converted to AIFF and analysed
  // again put every beat 51 ms before the cues the DJ had placed on them. Moving every cue by
  // that much is what keeps a hot cue on the kick it was set on.
  it('moves every cue of the track by the same amount, loop ends included', async () => {
    const db = await writable()
    expect(shiftCues(db, '103', 51, { now: NOW })).toBe(3)
    expect(rows(db)).toEqual([
      { ID: 'loop', InMsec: 16051, InFrame: 2407, OutMsec: 18051, OutFrame: 2707 },
      { ID: 'q1', InMsec: 8051, InFrame: 1207, OutMsec: -1, OutFrame: null },
      { ID: 'q2', InMsec: 8051, InFrame: 1207, OutMsec: -1, OutFrame: null },
    ])
    expect(rows(db, '104')).toEqual([
      { ID: 'other', InMsec: 1000, InFrame: 150, OutMsec: -1, OutFrame: null },
    ])
    db.close()
  })

  // Trimming silence pulls the audio earlier, so a cue near the start can land before zero.
  // Deleting it would lose a cue the DJ placed; keeping it at the very start does not.
  it('keeps a cue that would fall before the start at the start instead of losing it', async () => {
    const db = await writable()
    shiftCues(db, '103', -9000, { now: NOW })
    expect(rows(db).map((r) => (r as { InMsec: number }).InMsec)).toEqual([7000, 0, 0])
    db.close()
  })

  // A loop is as long as the bars the DJ chose: held at the start, its end moves only as far
  // as its start did, or a two-second loop near the start comes back one second long.
  it('keeps the length of a loop it holds at the start', async () => {
    const db = await writable()
    db.prepare(
      `INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count) VALUES ('uuid-c-103', '103', ?, 1)`,
    ).run(JSON.stringify([{ ID: 'loop', Kind: 2, InMsec: 16000, OutMsec: 18000 }]))

    shiftCues(db, '103', -17000, { now: NOW })

    expect(rows(db)[0]).toMatchObject({ ID: 'loop', InMsec: 0, OutMsec: 2000 })
    const cc = db.prepare(`SELECT Cues FROM contentCue WHERE ContentID = '103'`).get() as {
      Cues: string
    }
    expect(JSON.parse(cc.Cues)[0]).toMatchObject({ InMsec: 0, OutMsec: 2000 })
    db.close()
  })

  // rekordbox also keeps MP3 positions as MPEG frame numbers on some cues. They describe the
  // old file, so they would contradict the moved milliseconds; zero is what Surco writes on
  // the cues it creates and what rekordbox read correctly in the same test.
  it('clears the MPEG positions that described the old file', async () => {
    const db = await writable()
    db.prepare(`UPDATE djmdCue SET InMpegFrame = 6296, InMpegAbs = 1772826 WHERE ID = 'q2'`).run()
    shiftCues(db, '103', 51, { now: NOW })
    expect(db.prepare(`SELECT InMpegFrame, InMpegAbs FROM djmdCue WHERE ID = 'q2'`).get()).toEqual({
      InMpegFrame: 0,
      InMpegAbs: 0,
    })
    db.close()
  })

  it('keeps contentCue and the track counters in step with the moved rows', async () => {
    const db = await writable()
    db.prepare(
      `INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count) VALUES ('uuid-c-103', '103', ?, 2)`,
    ).run(
      JSON.stringify([
        { ID: 'q2', Kind: 1, InMsec: 8000, InFrame: 1200, InMpegFrame: 6296, OutMsec: -1 },
        { ID: 'loop', Kind: 2, InMsec: 16000, InFrame: 2400, OutMsec: 18000, OutFrame: 2700 },
      ]),
    )
    shiftCues(db, '103', 51, { now: NOW })
    const cc = db.prepare(`SELECT Cues FROM contentCue WHERE ContentID = '103'`).get() as {
      Cues: string
    }
    expect(JSON.parse(cc.Cues)).toEqual([
      {
        ID: 'q2',
        Kind: 1,
        InMsec: 8051,
        InFrame: 1207,
        InMpegFrame: 0,
        OutMsec: -1,
        updated_at: '2026-10-24T19:00:00.000+00:00',
      },
      {
        ID: 'loop',
        Kind: 2,
        InMsec: 16051,
        InFrame: 2407,
        OutMsec: 18051,
        OutFrame: 2707,
        updated_at: '2026-10-24T19:00:00.000+00:00',
      },
    ])
    expect(
      db.prepare(`SELECT CueUpdated, updated_at FROM djmdContent WHERE ID = '103'`).get(),
    ).toEqual({
      CueUpdated: '3',
      updated_at: STAMP,
    })
    db.close()
  })

  it('writes nothing when there is nothing to move', async () => {
    const db = await writable()
    expect(shiftCues(db, '103', 0, { now: NOW })).toBe(0)
    expect(db.prepare(`SELECT CueUpdated FROM djmdContent WHERE ID = '103'`).get()).toEqual({
      CueUpdated: null,
    })
    db.close()
  })
})
