import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { DropInput, TasteTrack } from '../shared/autoCue'
import { draftDrops, startDraft } from '../shared/cueDraft'
import { refusalTrackOf } from '../shared/proposalRefusals'
import { anlzFile, pqtzSection, pssiSection, pwavSection, pwv5Section } from './anlzFixture'
import { lessonsToLearn } from './cueTaste'
import { readTrackCues } from './rekordboxCues'
import { openRekordboxDb } from './rekordboxDb'
import { markedTracks, readCollectionMarks, readCollectionMarksAt } from './rekordboxLearnFlow'
import {
  FIXTURE_STAMP,
  ORGANISE_FIXTURE,
  writeRekordboxPlaylistFixture,
} from './rekordboxPlaylistsFixture'

const tasteTrackOf = vi.hoisted(() =>
  vi.fn(
    (_input: DropInput, drops: number[]) =>
      ({ key: 'lesson', candidates: [], drops }) as TasteTrack | null,
  ),
)
vi.mock('../shared/autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../shared/autoCue')>()
  return { ...actual, autoCue: { ...actual.autoCue, tasteTrackOf } }
})

const ANLZ = '/PIONEER/USBANLZ/219/e40e4/ANLZ0000.DAT'
const BEATS = Array.from({ length: 64 }, (_, i) => i * 500)

type CueRow = { ID: string; InMsec: number; Kind: number; OutMsec?: number }

async function collectionAt(cueRows: CueRow[]) {
  const dir = await mkdtemp(join(tmpdir(), 'surco-rblearn-'))
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content: ORGANISE_FIXTURE.content.map((c) =>
      c.ID === '103' ? { ...c, AnalysisDataPath: ANLZ } : c,
    ),
    cueRows: cueRows.map((r) => ({
      ...r,
      ContentID: '103',
      ColorTableIndex: r.Kind === 0 ? null : 1,
    })),
  })
  const share = join(dir, 'share')
  mkdirSync(join(share, '/PIONEER/USBANLZ/219/e40e4'), { recursive: true })
  writeFileSync(join(share, ANLZ), anlzFile(pqtzSection(BEATS), pwavSection([31, 0, 16])))
  writeFileSync(
    join(share, ANLZ.replace('.DAT', '.EXT')),
    anlzFile(
      pssiSection(1, [
        { beat: 1, kind: 1 },
        { beat: 33, kind: 5 },
      ]),
      pwv5Section(Array.from({ length: 4800 }, () => ({ r: 7, g: 7, b: 7, h: 31 }))),
    ),
  )
  return { path, share }
}

async function collection(cueRows: CueRow[]) {
  const { path, share } = await collectionAt(cueRows)
  const db = openRekordboxDb(path, { readonly: true })
  if (!db) throw new Error('did not open')
  return { db, share }
}

describe('readCollectionMarks', () => {
  it('reads each marked track once for both the flow and Auto, with the drop as the bar it marks', async () => {
    const { db, share } = await collection([
      { ID: 'h', InMsec: 8000, Kind: 1 },
      { ID: 'c', InMsec: 8000, Kind: 0 },
      { ID: 'd', InMsec: 16000, Kind: 0 },
    ])
    tasteTrackOf.mockClear()
    const marks = await readCollectionMarks(db, share, async () => {})
    expect(marks.learn).toHaveLength(1)
    expect(tasteTrackOf).toHaveBeenCalledTimes(1)
    const [input, drops] = tasteTrackOf.mock.calls[0]
    expect(drops).toEqual([16000])
    expect(input.grid.map((b) => b.ms)).toEqual(BEATS)
    expect(input.phrases).toEqual(marks.learn[0].phrases)
    expect(input.words.length).toBeGreaterThan(0)
    expect(marks.taste).toEqual([
      {
        key: 'lesson',
        candidates: [],
        drops: [16000],
        track: expect.any(String),
        changedAt: '2026-01-01T00:00:00.000Z',
      },
    ])
  })

  // The editor names its lessons by the track as the program reads it, the analysed span
  // before the row's length: named the same, a reading and an edit of one track meet even after
  // a new analysis changes their keys.
  it('names each lesson by its track as the editor does, from the length the program reads', async () => {
    const { db, share } = await collection([{ ID: 'd', InMsec: 16000, Kind: 0 }])
    const read = readTrackCues(db, share, '103')
    if (!read?.analysisMs) throw new Error('no analysed span')
    const marks = await readCollectionMarks(db, share, async () => {})
    expect(marks.taste.map((t) => t.track)).toEqual([refusalTrackOf('103', read.durationMs)])
  })

  // rekordbox stamps each cue row and the track's cue list with their own offset: compared as
  // text, '10:00 +02:00' reads later than '09:30 +00:00' though it is 08:00 UTC. A cue deleted
  // in rekordbox is a change too, and its row stays with the date it went.
  it('dates a track by its newest cue change, its cue list and deleted cues included', async () => {
    const { path, share } = await collectionAt([{ ID: 'd', InMsec: 16000, Kind: 0 }])
    const changedAt = async () => {
      const db = openRekordboxDb(path, { readonly: true })
      if (!db) throw new Error('did not open')
      try {
        return (await readCollectionMarks(db, share, async () => {})).taste[0].changedAt
      } finally {
        db.close()
      }
    }
    const writable = openRekordboxDb(path)
    if (!writable) throw new Error('did not open')
    const deleted = writable.prepare(
      `INSERT INTO djmdCue (ID, ContentID, InMsec, Kind, rb_local_deleted, created_at, updated_at)
       VALUES (?, '103', ?, 0, 1, ?, ?)`,
    )
    deleted.run('ahead', 32000, FIXTURE_STAMP, '2026-03-01 10:00:00.000 +02:00')
    deleted.run('newest', 48000, FIXTURE_STAMP, '2026-03-01 09:30:00.000 +00:00')
    const list = writable.prepare(
      `INSERT OR REPLACE INTO contentCue (ID, ContentID, Cues, rb_cue_count, created_at, updated_at)
       VALUES ('cc', '103', '[]', 0, ?, ?)`,
    )
    list.run(FIXTURE_STAMP, '2026-03-01 08:00:00.000 +01:00')
    writable.close()
    expect(await changedAt()).toBe('2026-03-01T09:30:00.000Z')
    const again = openRekordboxDb(path)
    if (!again) throw new Error('did not open')
    again
      .prepare(`UPDATE contentCue SET updated_at = ? WHERE ID = 'cc'`)
      .run('2026-03-01 11:00:00.000 +01:00')
    again.close()
    expect(await changedAt()).toBe('2026-03-01T10:00:00.000Z')
  })

  // A save of Surco still waiting in the queue is the DJ's newest word on the track: whatever
  // rekordbox did to its cues meanwhile is older than what will land, so the edit wins.
  it('lets a saved edit win over a newer reading of a track with a save of Surco still queued', async () => {
    const { path, share } = await collectionAt([{ ID: 'd', InMsec: 16000, Kind: 0 }])
    const writable = openRekordboxDb(path)
    if (!writable) throw new Error('did not open')
    writable.prepare(`UPDATE djmdCue SET updated_at = ?`).run('2026-03-01 10:05:00.000 +00:00')
    writable.close()
    const edit: TasteTrack = {
      key: 'lesson',
      candidates: [],
      drops: [24000],
      outcome: 'corrected',
      savedAt: '2026-03-01T10:00:00.000Z',
    }
    const learnt = async (queued: (contentId: string) => boolean) => {
      const db = openRekordboxDb(path, { readonly: true })
      if (!db) throw new Error('did not open')
      try {
        const marks = await readCollectionMarks(db, share, async () => {}, queued)
        return lessonsToLearn(marks.taste, [], [edit]).map((t) => t.drops)
      } finally {
        db.close()
      }
    }
    expect(await learnt(() => false)).toEqual([[16000]])
    expect(await learnt((id) => id === '103')).toEqual([[24000]])
  })

  it('keeps no lesson for Auto when its engine makes none of the track, as the basic engine never does', async () => {
    const { db, share } = await collection([{ ID: 'd', InMsec: 16000, Kind: 0 }])
    tasteTrackOf.mockReturnValueOnce(null)
    const marks = await readCollectionMarks(db, share, async () => {})
    expect(marks.learn).toHaveLength(1)
    expect(marks.taste).toEqual([])
  })

  it('learns nothing for Auto from a track whose CALLs all sit under a hot cue, since it has no drop', async () => {
    const { db, share } = await collection([
      { ID: 'h', InMsec: 8000, Kind: 1 },
      { ID: 'c', InMsec: 8000, Kind: 0 },
    ])
    expect((await readCollectionMarks(db, share, async () => {})).taste).toEqual([])
  })

  // A memory loop is no point the DJ marked to mix at: the editor keeps it apart and never
  // takes it for a drop, and rekordbox's reading of the same track must teach what an edit would.
  it('takes no memory loop for a drop, as the editor does not', async () => {
    const { db, share } = await collection([
      { ID: 'loop', InMsec: 16000, Kind: 0, OutMsec: 20000 },
      { ID: 'd', InMsec: 24000, Kind: 0 },
    ])
    const read = readTrackCues(db, share, '103', { wave: false })
    if (!read) throw new Error('not read')
    const editor = startDraft(
      read.cues,
      'mine',
      read.cues.filter((c) => c.loop).map((c) => c.id),
    )
    tasteTrackOf.mockClear()
    await readCollectionMarks(db, share, async () => {})
    expect(draftDrops(editor.cues, editor.locked)).toEqual([24000])
    expect(tasteTrackOf.mock.calls[0][1]).toEqual([24000])
  })

  it('pauses between tracks so the app keeps answering while a large collection is read', async () => {
    const { db, share } = await collection([{ ID: 'd', InMsec: 16000, Kind: 0 }])
    const pause = vi.fn(async () => {})
    await readCollectionMarks(db, share, pause)
    expect(pause).toHaveBeenCalled()
  })
})

describe('readCollectionMarks over several tracks', () => {
  it('pauses after every track, so a DJ who comes back mid-read waits for one track and not for a batch', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rblearn-')), 'master.db')
    const [first, second] = ORGANISE_FIXTURE.content
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      cueRows: [first, second].map((c, i) => ({
        ID: `call-${i}`,
        ContentID: c.ID,
        InMsec: 16000,
        Kind: 0,
        ColorTableIndex: null,
      })),
    })
    const db = openRekordboxDb(path, { readonly: true })
    if (!db) throw new Error('did not open')
    const pause = vi.fn(async () => {})
    await readCollectionMarks(db, join(path, '..', 'share'), pause)
    expect(pause).toHaveBeenCalledTimes(2)
    db.close()
  })
})

describe('markedTracks', () => {
  it('counts the tracks with a CALL, the ones Surco can learn from, before the DJ asks it to', async () => {
    const { path } = await collectionAt([
      { ID: 'h', InMsec: 8000, Kind: 1 },
      { ID: 'd', InMsec: 16000, Kind: 0 },
      { ID: 'e', InMsec: 20000, Kind: 0 },
    ])
    expect(await markedTracks(path)).toBe(1)
  })

  // A memory loop is no drop: a track marked only with loops has nothing to teach Auto, and
  // counting it would promise lessons the collection does not hold.
  it('counts no track whose only memory cue is a loop', async () => {
    const { path } = await collectionAt([{ ID: 'loop', InMsec: 16000, Kind: 0, OutMsec: 20000 }])
    expect(await markedTracks(path)).toBe(0)
  })

  it('counts nothing without a collection', async () => {
    expect(await markedTracks('')).toBe(0)
  })
})

describe('readCollectionMarksAt', () => {
  it('opens the collection read-only and reads its marks, leaving the file as it was', async () => {
    const { path } = await collectionAt([{ ID: 'd', InMsec: 16000, Kind: 0 }])
    const before = readFileSync(path)
    const marks = await readCollectionMarksAt(path)
    expect(marks?.taste).toHaveLength(1)
    expect(readFileSync(path).equals(before)).toBe(true)
  })

  it('leaves undated the reading of a track the caller says has a save queued', async () => {
    const { path } = await collectionAt([{ ID: 'd', InMsec: 16000, Kind: 0 }])
    const marks = await readCollectionMarksAt(path, undefined, (id) => id === '103')
    expect(marks?.taste[0]).not.toHaveProperty('changedAt')
  })

  it('rests between batches of tracks as the caller asks, so a read started in a quiet moment stops when the DJ comes back', async () => {
    const { path } = await collectionAt([{ ID: 'd', InMsec: 16000, Kind: 0 }])
    const rest = vi.fn(async () => {})
    await readCollectionMarksAt(path, rest)
    expect(rest).toHaveBeenCalled()
  })

  it('counts again once the collection changes, so the count it keeps between asks never goes stale', async () => {
    const { path } = await collectionAt([{ ID: 'd', InMsec: 16000, Kind: 0 }])
    expect(await markedTracks(path)).toBe(1)
    const db = openRekordboxDb(path)
    if (!db) throw new Error('did not open')
    db.prepare('UPDATE djmdCue SET Kind = 1').run()
    db.close()
    expect(await markedTracks(path)).toBe(0)
  })

  it('reads nothing without a collection', async () => {
    expect(await readCollectionMarksAt('')).toBeNull()
  })
})
