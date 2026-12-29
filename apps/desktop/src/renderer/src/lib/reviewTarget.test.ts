// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import type { SourcePlaylistEntry } from '../../../shared/types'
import i18n from '../i18n'
import type { TrackItem } from '../types'
import {
  bulkScopeLabel,
  duplicatesDetail,
  narrowedTarget,
  type ReviewOpening,
  reviewDetail,
  reviewOpening,
  reviewParamsOf,
  reviewTarget,
} from './reviewTarget'

const row = (inputPath: string) => ({ inputPath }) as TrackItem
const music = (path: string | null, musicPersistentId?: string): SourcePlaylistEntry => ({
  path,
  separator: false,
  meta: {},
  ...(musicPersistentId && { musicPersistentId }),
})
const tr = i18n.t.bind(i18n)

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('reviewTarget', () => {
  // No source open is the working list, the review as it always was.
  it('is the working list when no playlist is open', () => {
    expect(
      reviewTarget({
        source: null,
        playlistName: null,
        entries: undefined,
        playlistTracks: null,
        workingCount: 71,
      }),
    ).toEqual({ kind: 'list', count: 71 })
  })

  // A click acts on the rows shown: until the picked playlist's rows arrive the list still
  // shows the working list, and so that is what a review would read.
  it('is the working list while the picked playlist is still loading', () => {
    expect(
      reviewTarget({
        source: 'appleMusic',
        playlistName: '2K',
        entries: undefined,
        playlistTracks: null,
        workingCount: 5,
      }),
    ).toEqual({ kind: 'list', count: 5 })
  })

  // rekordbox has no review of its own: its playlist is reviewed through the files, the rows
  // the list shows for it.
  it('is the rows of an open rekordbox playlist, by path', () => {
    expect(
      reviewTarget({
        source: 'rekordbox',
        playlistName: 'Factory',
        entries: [],
        playlistTracks: [row('/m/a.wav'), row('/m/b.wav')],
        workingCount: 9,
      }),
    ).toEqual({
      kind: 'playlist',
      name: 'Factory',
      paths: new Set(['/m/a.wav', '/m/b.wav']),
      count: 2,
    })
  })

  // The count is what the Music review will load: one per Music entry, so a row with no file
  // (streaming) or an ID seen twice does not inflate it.
  it('is the distinct Music persistent IDs of an open Music playlist', () => {
    expect(
      reviewTarget({
        source: 'appleMusic',
        playlistName: '2K',
        entries: [
          music('/m/a.wav', 'A1'),
          music('/m/b.wav', 'B1'),
          music(null),
          music('/m/c.wav', 'A1'),
        ],
        playlistTracks: [row('/m/a.wav'), row('/m/b.wav'), row('/m/c.wav')],
        workingCount: 9,
      }),
    ).toEqual({ kind: 'music', name: '2K', ids: new Set(['A1', 'B1']), count: 2 })
  })
})

// Review sits beside Analyze and Match, which act on the rows a filter leaves or on a
// selection: it reads those same rows, or the three would mean different tracks.
describe('narrowedTarget', () => {
  const whole = {
    kind: 'playlist' as const,
    name: 'Factory',
    paths: new Set(['/m/a.wav', '/m/b.wav']),
    count: 2,
  }

  const both = [row('/m/a.wav'), row('/m/b.wav')]

  // The whole list is read live when the review loads; pinning it to today's paths would
  // leave out what the folder watcher brings in.
  it('is the target itself while nothing narrows the rows', () => {
    expect(narrowedTarget(whole, both, both, [])).toBe(whole)
    const list = { kind: 'list' as const, count: 1 }
    expect(narrowedTarget(list, [row('/m/a.wav')], [row('/m/a.wav')], undefined)).toBe(list)
  })

  it('keeps only the narrowed rows of a playlist or of the list', () => {
    expect(narrowedTarget(whole, [row('/m/b.wav')], both, [])).toEqual({
      kind: 'playlist',
      name: 'Factory',
      paths: new Set(['/m/b.wav']),
      count: 1,
      narrowed: true,
    })
    expect(narrowedTarget({ kind: 'list', count: 2 }, [row('/m/b.wav')], both, undefined)).toEqual({
      kind: 'playlist',
      name: null,
      paths: new Set(['/m/b.wav']),
      count: 1,
      narrowed: true,
    })
  })

  // macOS hands paths over decomposed and Music composed: the same file must still match.
  it('keeps the Music IDs of the narrowed rows, whatever the accents are written with', () => {
    const target = { kind: 'music' as const, name: '2K', ids: new Set(['A1', 'B1']), count: 2 }
    const entries = [music('/m/é.wav'.normalize('NFC'), 'A1'), music('/m/b.wav', 'B1')]
    expect(
      narrowedTarget(
        target,
        [row('/m/é.wav'.normalize('NFD'))],
        [row('/m/é.wav'.normalize('NFD')), row('/m/b.wav')],
        entries,
      ),
    ).toEqual({
      kind: 'music',
      name: '2K',
      ids: new Set(['A1']),
      count: 1,
      narrowed: true,
    })
  })

  // With the drive unplugged Music still lists the tracks and no row lands for them. Nothing
  // was filtered out, so the review reads them all by ID, as Music does.
  it('keeps the Music entries that have no row while nothing narrows the list', () => {
    const target = { kind: 'music' as const, name: '2K', ids: new Set(['A1', 'B1']), count: 2 }
    const entries = [music('/m/a.wav', 'A1'), music('/nas/b.wav', 'B1')]
    expect(narrowedTarget(target, [row('/m/a.wav')], [row('/m/a.wav')], entries)).toBe(target)
    expect(narrowedTarget(target, [], [], entries)).toBe(target)
  })
})

describe('bulkScopeLabel', () => {
  it('says how many tracks a toolbar button takes, and from where', () => {
    expect(bulkScopeLabel(tr, { count: 1, name: 'Prepare', selected: false })).toBe(
      '1 track in “Prepare”',
    )
    expect(bulkScopeLabel(tr, { count: 71, name: null, selected: false })).toBe(
      '71 tracks in the list',
    )
    expect(bulkScopeLabel(tr, { count: 3, name: 'Prepare', selected: true })).toBe('3 selected')
  })
})

describe('reviewOpening', () => {
  const musicTarget = { kind: 'music' as const, name: '2K', ids: new Set(['A1']), count: 1 }

  it('opens the Music review on the playlist tracks, or on their copies for duplicates', () => {
    expect(reviewOpening(musicTarget, 'all')).toEqual({
      source: 'music',
      filter: 'all',
      scope: { ids: musicTarget.ids, mode: 'tracks' },
    })
    expect(reviewOpening(musicTarget, 'duplicates')).toEqual({
      source: 'music',
      filter: 'duplicates',
      scope: { ids: musicTarget.ids, mode: 'duplicates' },
    })
  })

  it('opens the list review on the playlist paths, or on the whole list', () => {
    const paths = new Set(['/m/a.wav'])
    expect(reviewOpening({ kind: 'playlist', name: 'F', paths, count: 1 }, 'all')).toEqual({
      source: 'list',
      filter: 'all',
      paths,
      name: 'F',
    })
    expect(reviewOpening({ kind: 'list', count: 3 }, 'all')).toEqual({
      source: 'list',
      filter: 'all',
    })
  })

  // A playlist of streaming rows only has nothing to review; opening anyway would show the
  // Music review's "your library is empty", which is false.
  it('opens nothing for a target with no tracks', () => {
    expect(reviewOpening({ ...musicTarget, ids: new Set(), count: 0 }, 'all')).toBeNull()
    expect(reviewOpening({ kind: 'list', count: 0 }, 'all')).toBeNull()
  })
})

describe('reviewDetail', () => {
  it('says what each target touches and where it writes', () => {
    expect(reviewDetail(tr, { kind: 'list', count: 71 })).toBe(
      'The 71 tracks in the list. Changes the files',
    )
    expect(reviewDetail(tr, { kind: 'list', count: 1 })).toBe(
      'The only track in the list. Changes the file',
    )
    expect(
      reviewDetail(tr, { kind: 'playlist', name: 'Factory', paths: new Set(), count: 70 }),
    ).toBe('The 70 tracks in “Factory”. Changes the files')
    expect(reviewDetail(tr, { kind: 'music', name: '2K', ids: new Set(), count: 406 })).toBe(
      'The 406 tracks in “2K”. Changes Apple Music and the files',
    )
    expect(duplicatesDetail(tr, '2K')).toBe('From “2K” across your whole Music library')
  })

  // "The 3 tracks in Factory" would be false of a playlist of 70 with a filter on.
  it('does not claim the whole playlist when the rows are narrowed', () => {
    const narrowed = { name: 'Factory', count: 3, narrowed: true as const }
    expect(
      reviewDetail(
        tr,
        { ...narrowed, kind: 'playlist', paths: new Set() },
        '3 tracks in “Factory”',
      ),
    ).toBe('3 tracks in “Factory”. Changes the files')
    expect(reviewDetail(tr, { ...narrowed, kind: 'music', ids: new Set() }, '3 selected')).toBe(
      '3 selected. Changes Apple Music and the files',
    )
  })

  // English sends 0 to _other: without _zero the disabled item would read "The 0 tracks".
  it('says a playlist has nothing to review instead of counting zero tracks', () => {
    expect(reviewDetail(tr, { kind: 'music', name: '2K', ids: new Set(), count: 0 })).toBe(
      '“2K” has no tracks to review',
    )
  })

  // The wording Vicent approved on the sketch.
  it('reads in Spanish as approved', async () => {
    await i18n.changeLanguage('es')
    expect(reviewDetail(tr, { kind: 'music', name: '2K', ids: new Set(), count: 406 })).toBe(
      'Las 406 pistas de «2K». Cambia Apple Music y los archivos',
    )
    expect(
      reviewDetail(tr, { kind: 'playlist', name: 'Factory', paths: new Set(), count: 70 }),
    ).toBe('Las 70 pistas de «Factory». Cambia los archivos')
    expect(duplicatesDetail(tr, '2K')).toBe('De «2K» en toda tu biblioteca de Music')
    expect(reviewDetail(tr, { kind: 'list', count: 71 })).toBe(
      'Las 71 pistas de la lista. Cambia los archivos',
    )
  })
})

describe('reviewParamsOf', () => {
  // Closed: the review source memo has nothing to build.
  it('reads nothing while no review is open', () => {
    expect(reviewParamsOf(null)).toEqual({
      reviewKind: undefined,
      reviewPaths: undefined,
      reviewIds: undefined,
      reviewMode: undefined,
    })
  })

  // The review source is memoized on these: the opening's own set must come back, or every
  // render would build a new source and lose what the open review wrote and trashed.
  it('hands back the rows a list review opened on, as the same set', () => {
    const paths = new Set(['/m/A.wav'])
    const params = reviewParamsOf({ source: 'list', filter: 'all', paths })
    expect(params.reviewKind).toBe('list')
    expect(params.reviewPaths).toBe(paths)
    expect([params.reviewIds, params.reviewMode]).toEqual([undefined, undefined])
  })

  it('hands back the Music scope a Music review opened on, as the same set', () => {
    const ids = new Set(['PID1'])
    const opening: ReviewOpening = {
      source: 'music',
      filter: 'duplicates',
      scope: { ids, mode: 'tracks' },
    }
    const params = reviewParamsOf(opening)
    expect(params.reviewKind).toBe('music')
    expect(params.reviewIds).toBe(ids)
    expect(params.reviewMode).toBe('tracks')
    expect(params.reviewPaths).toBeUndefined()
  })

  // A whole-library Music review carries no scope, and a whole-list review no paths.
  it('reads no scope for a review over the whole list or library', () => {
    expect(reviewParamsOf({ source: 'music', filter: 'all' })).toEqual({
      reviewKind: 'music',
      reviewPaths: undefined,
      reviewIds: undefined,
      reviewMode: undefined,
    })
    expect(reviewParamsOf({ source: 'list', filter: 'all' }).reviewPaths).toBeUndefined()
  })
})
