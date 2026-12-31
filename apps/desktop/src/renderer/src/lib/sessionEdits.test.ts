import { describe, expect, it } from 'vitest'
import { isFrom } from '../../../shared/trackOrigin'
import type { TrackItem } from '../types'
import { trackSignature } from './dirty'
import { sessionBaked, sessionEdits } from './sessionEdits'

function track(over: Partial<TrackItem> = {}): TrackItem {
  return {
    id: 'id-1',
    inputPath: '/music/a.wav',
    fileName: 'a.wav',
    query: '',
    listLabel: 'a',
    status: 'idle',
    meta: {
      title: 'Edited',
      artist: 'Someone',
      album: '',
      albumArtist: '',
      year: '',
      genre: '',
      grouping: '',
      comment: '',
      trackNumber: '',
      discNumber: '',
      bpm: '',
      key: '',
      publisher: '',
      catalogNumber: '',
      remixArtist: '',
    },
    // What the file itself carried at import: a different title, so the track above
    // reads as edited unless a test overrides this to match.
    diskSignature: trackSignature({ meta: { title: 'Disk' } as TrackItem['meta'] }),
    ...over,
  }
}

describe('sessionEdits', () => {
  // They speak of the last conversion of this session, and the file may have changed since.
  it('the session does not keep the notes of a conversion', () => {
    const noted = track({ outcomes: [{ key: 'normalizeSkipped', tone: 'warn' }] })
    expect(sessionEdits([noted])).toEqual(sessionEdits([track()]))
    expect(sessionBaked([noted])).toEqual({})
  })

  // The snapshot the crash recovery restores: everything editable, keyed by the
  // source path (the only identity that survives a relaunch — track ids are minted
  // fresh every import).
  it('captures each edited track’s state keyed by its source path', () => {
    const edits = sessionEdits([
      track(),
      track({ id: 'id-2', inputPath: '/music/b.wav', outputName: 'B1 - Other' }),
    ])
    expect(Object.keys(edits)).toEqual(['/music/a.wav', '/music/b.wav'])
    expect(edits['/music/a.wav'].meta.title).toBe('Edited')
    expect(edits['/music/b.wav'].outputName).toBe('B1 - Other')
  })

  // "Is there anything to lose?" is answered by the edits map alone: a track whose
  // editable state still matches what the file carries restores identically from the
  // file itself, so it stays out — an all-clean session saves an empty map, which is
  // what lets the reopen offer keep its auto-expiring countdown.
  it('skips tracks whose state matches the file on disk', () => {
    const clean = track()
    clean.diskSignature = trackSignature(clean)
    expect(sessionEdits([clean])).toEqual({})
  })

  // A row whose disk snapshot never landed (the read failed before stamping) has
  // nothing to compare against; counting it as edited would make every such save
  // claim there is work to lose.
  // The batch honours each track's own loudness and click-repair dials, so a relaunch that
  // forgot them converted every track with the defaults instead. They are not part of the
  // disk signature (turning a dial must not flip a converted track stale), so a track whose
  // only change is a dial still has to be saved.
  it('saves the per-track loudness and click repair, even on an otherwise clean track', () => {
    const normalize = {
      mode: 'loudness' as const,
      targetLufs: -9,
      truePeakDb: -1,
      peakDb: -0.3,
    }
    const clean = track({ normalize, declick: { mode: 'strong', noise: 'off' } })
    clean.diskSignature = trackSignature(clean)
    const edits = sessionEdits([clean])
    expect(edits['/music/a.wav'].normalize).toEqual(normalize)
    expect(edits['/music/a.wav'].declick).toEqual({ mode: 'strong', noise: 'off' })
  })

  // A file already rewritten, reopened as if just dropped, had the Settings loudness or repair
  // run on it again. Its record is saved on its own: saved as an edit, the row would bring back
  // old tags over newer ones.
  it('saves what an unedited file carries without making the row an edit', () => {
    const inputBaked = { noise: { value: 'medium' as const, at: 1 } }
    const done = { ...track(), duration: 200, inputBaked }
    const clean = { ...done, diskSignature: trackSignature(done) }
    expect(sessionEdits([clean])).toEqual({})
    expect(sessionBaked([clean])).toEqual({
      '/music/a.wav': { dials: inputBaked, duration: 200 },
    })
    expect(sessionBaked([track()])).toEqual({})
  })

  it('saves the length a cut was placed on', () => {
    expect(sessionBaked([{ ...track(), duration: 200, trim: { startSec: 2 } }])).toEqual({
      '/music/a.wav': { dials: {}, duration: 200 },
    })
  })

  // Worked out from the original, it is not the length of the file: kept as such, the copy
  // would come back as other audio and lose what it carries.
  it('leaves out a length nobody has read from the file yet', () => {
    const moved = { ...track(), duration: 197, lengthUnread: true as const, inputBaked: {} }
    expect(sessionBaked([moved])['/music/a.wav'].duration).toBeUndefined()
  })

  it('skips tracks with no disk snapshot', () => {
    expect(sessionEdits([track({ diskSignature: undefined })])).toEqual({})
  })

  // Release art lives at a stable https URL, so it can come straight back after a
  // relaunch; the match flags ride along so the auto-match sweep doesn't re-probe a
  // restored track and overwrite what the restore just brought back.
  it('keeps https cover URLs and the match flags', () => {
    const edits = sessionEdits([
      track({
        coverUrl: 'https://i.discogs.com/cover.jpg',
        matched: true,
        autoMatched: true,
        matchConfidence: 0.92,
        matchProvider: 'discogs',
        trim: { startSec: 3.2, endSec: 200 },
      }),
    ])
    expect(edits['/music/a.wav']).toMatchObject({
      coverUrl: 'https://i.discogs.com/cover.jpg',
      matched: true,
      autoMatched: true,
      matchConfidence: 0.92,
      matchProvider: 'discogs',
      trim: { startSec: 3.2, endSec: 200 },
    })
  })

  // A relaunch must not hand a hand-edited track back to the sweep: the reopened row would
  // look unmatched and the release would overwrite the tags the DJ typed before quitting.
  it('keeps the mark of a track edited by hand', () => {
    expect(sessionEdits([track({ handEdited: true })])['/music/a.wav'].handEdited).toBe(true)
  })

  // Opening a restored track must not fill it again from its library copy: the DJ may have
  // emptied a field or taken back a cover the copy lent before quitting, and a cover they
  // chose by hand stays theirs over a copy found later.
  it('keeps what the library copy already lent and a cover picked by hand', () => {
    const edit = sessionEdits([
      track({ copyFilled: true, copyPlaylistsFilled: ['rekordbox'], coverPicked: true }),
    ])['/music/a.wav']
    expect(edit).toMatchObject({
      copyFilled: true,
      copyPlaylistsFilled: ['rekordbox'],
      coverPicked: true,
    })
  })

  // Reopened without the mark, a release cover put on before the file was read would pass for a
  // chosen one; with it, a cover picked over it later would pass for the release's.
  it('remembers that a release put its cover on before the art of the file was known, until another is picked', () => {
    const url = 'https://i.discogs.com/cover.jpg'
    const released = {
      coverUrl: url,
      coverPicked: true,
      releasedUnread: true,
      appliedRelease: { before: {}, wrote: {}, cover: { before: {}, wrote: { url } } },
    }
    const savedAs = (over: Partial<TrackItem>) =>
      sessionEdits([track({ ...released, ...over })])['/music/a.wav'].releasedUnread

    expect(savedAs({})).toBe(true)
    expect(savedAs({ coverUrl: 'https://art/picked.jpg' })).toBeUndefined()
  })

  // blob: URLs die with the renderer, and the embedded-art data: thumb both re-derives
  // from the file and would balloon the session file if persisted per track — neither
  // belongs on disk. A picked cover keeps its file path; main re-mints its preview.
  it('drops blob: and data: cover URLs but keeps the cover file path', () => {
    const edits = sessionEdits([
      track({ coverUrl: 'blob:app://abc', coverPath: '/tmp/picked.png' }),
      track({ id: 'id-2', inputPath: '/music/b.wav', coverUrl: 'data:image/jpeg;base64,xyz' }),
    ])
    expect(edits['/music/a.wav'].coverUrl).toBeUndefined()
    expect(edits['/music/a.wav'].coverPath).toBe('/tmp/picked.png')
    expect(edits['/music/b.wav'].coverUrl).toBeUndefined()
  })

  // A deliberately cleared cover must restore as cleared — bringing the embedded art
  // back would undo the user's removal.
  it('remembers a removed cover', () => {
    const edits = sessionEdits([track({ coverRemoved: true })])
    expect(edits['/music/a.wav'].coverRemoved).toBe(true)
  })

  // A per-tag delete staged in the inspector must survive a crash/reopen exactly like
  // metaCleared does — otherwise a restored session silently forgets which foreign
  // tags the user marked for removal.
  it('remembers foreign tags marked for removal', () => {
    const edits = sessionEdits([track({ foreignRemoved: ['SERATO_MARKERS_V2'] })])
    expect(edits['/music/a.wav'].foreignRemoved).toEqual(['SERATO_MARKERS_V2'])
  })

  // Reported 14/09: after a reopen the button said "Add" instead of "Update" for a track
  // that IS in the library, which risks a second copy of the same song. The persistent ID
  // is what tells Surco to sync the existing copy rather than import a new one, and it was
  // dropped on save — so the reopened row had no idea the track was already there.
  it('remembers which library copy a track belongs to', () => {
    const edits = sessionEdits([track({ musicPersistentId: 'PID1' })])
    expect(edits['/music/a.wav'].musicPersistentId).toBe('PID1')
  })

  // Coming from a playlist is not a cosmetic flag: it makes the conversion keep the
  // source's own format unless the user picks another (see resolveJobFormat). Losing it on
  // reopen quietly turned the user's WAVs into their default output format.
  it('remembers that a track came from a playlist import', () => {
    const edits = sessionEdits([track({ fromAppleMusic: true })])
    expect(edits['/music/a.wav'].fromAppleMusic).toBe(true)
  })

  it('remembers that a track came from rekordbox, so a reopened row keeps its file name', () => {
    const edits = sessionEdits([track({ programs: ['rekordbox'] })])
    expect(isFrom(edits['/music/a.wav'], 'rekordbox')).toBe(true)
  })

  it('remembers that a track came from Engine DJ, so a reopened row keeps its file name', () => {
    const edits = sessionEdits([track({ programs: ['engine'] })])
    expect(isFrom(edits['/music/a.wav'], 'engine')).toBe(true)
  })

  it('remembers that a track came from Traktor, so a reopened row keeps its file name', () => {
    const edits = sessionEdits([track({ programs: ['traktor'] })])
    expect(isFrom(edits['/music/a.wav'], 'traktor')).toBe(true)
  })

  it('remembers that a track came from Serato, so a reopened row stays out of a convert that would lose it', () => {
    const edits = sessionEdits([track({ programs: ['serato'] })])
    expect(isFrom(edits['/music/a.wav'], 'serato')).toBe(true)
  })

  // A loose file has neither, and storing absent flags would only bloat the file.
  it('stores nothing about the library for a track that has no copy', () => {
    const edits = sessionEdits([track({})])
    expect(edits['/music/a.wav'].musicPersistentId).toBeUndefined()
    expect(edits['/music/a.wav'].fromAppleMusic).toBeUndefined()
  })

  // Transient per-session state (conversion status, analysis verdicts, review
  // suggestions) re-derives on import; persisting it would only bloat the file.
  it('stores only the editable fields', () => {
    const edits = sessionEdits([
      track({ status: 'done', outputPath: '/out/a.aiff', processedSignature: 'sig' }),
    ])
    expect(edits['/music/a.wav']).toEqual({
      meta: expect.objectContaining({ title: 'Edited' }),
    })
  })
})

it('keeps the wanted rekordbox playlists of a staged track, so switching source or relaunching does not lose the wish', () => {
  const t = track({
    id: 'a',
    inputPath: '/m/a.wav',
    diskSignature: 'x',
    playlists: {
      rekordbox: { targets: [{ name: 'Cierre' }], base: ['3000'] },
      traktor: { targets: [{ id: 'fri', name: 'Friday' }], base: ['old'] },
      engine: { targets: [], base: ['7'] },
    },
  })
  expect(sessionEdits([t])['/m/a.wav'].playlists?.rekordbox?.targets).toEqual([{ name: 'Cierre' }])
  expect(sessionEdits([t])['/m/a.wav'].playlists?.rekordbox?.base).toEqual(['3000'])
  expect(sessionEdits([t])['/m/a.wav']).toMatchObject({
    playlists: {
      traktor: { targets: [{ id: 'fri', name: 'Friday' }], base: ['old'] },
      engine: { targets: [], base: ['7'] },
    },
  })
})

it('writes the library flags and the three programs’ playlists in the order the session file has always had, so an unchanged track saves the same bytes', () => {
  const t = track({
    diskSignature: 'x',
    programs: ['traktor', 'engine', 'rekordbox'],
    playlists: {
      engine: { base: ['7'], targets: [] },
      traktor: { base: ['old'], targets: [{ id: 'fri', name: 'Friday' }] },
      rekordbox: { base: ['3000'], targets: [{ name: 'Cierre' }] },
    },
  })
  expect(Object.keys(sessionEdits([t])['/music/a.wav'])).toEqual([
    'meta',
    'programs',
    'playlists',
    'fromRekordbox',
    'fromEngine',
    'fromTraktor',
    'rekordboxPlaylists',
    'rekordboxPlaylistsBase',
    'traktorPlaylists',
    'traktorPlaylistsBase',
    'enginePlaylists',
    'enginePlaylistsBase',
  ])
  const sameStaged = track({
    diskSignature: 'x',
    programs: ['traktor', 'engine', 'rekordbox'],
    playlists: {
      rekordbox: { targets: [{ name: 'Cierre' }], base: ['3000'] },
      traktor: { targets: [{ id: 'fri', name: 'Friday' }], base: ['old'] },
      engine: { targets: [], base: ['7'] },
    },
  })
  expect(JSON.stringify(sessionEdits([sameStaged]))).toBe(JSON.stringify(sessionEdits([t])))
  expect(JSON.stringify(sessionEdits([t]))).toBe(JSON.stringify(sessionEdits([t])))
})

// Without it a relaunch between a wrong release and the right one leaves the wrong
// release's label and Discogs id on the track, the very thing the memory exists to undo.
it('keeps what the applied release wrote, so the next release can still take it back after a relaunch', () => {
  const appliedRelease = { before: { publisher: '' }, wrote: { publisher: 'Wrong Records' } }
  const t = track({ id: 'a', inputPath: '/m/a.wav', diskSignature: 'x', appliedRelease })
  expect(sessionEdits([t])['/m/a.wav'].appliedRelease).toEqual(appliedRelease)
})
