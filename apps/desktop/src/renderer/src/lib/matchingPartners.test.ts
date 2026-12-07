import { describe, expect, it } from 'vitest'
import { MATCHING_ID } from '../../../shared/matching'
import type { CollectionTrack, SourcePlaylistEntry } from '../../../shared/types'
import {
  type MatchingSuggestionContext,
  matchingSuggestionSourceOf,
  pairsAfterQueue,
  partnerSteps,
  partnersOf,
  type QueuedMatch,
  queuedMatchesOf,
  sharedPartners,
} from './matchingPartners'

const entry = (contentId: string, title: string, key = ''): SourcePlaylistEntry => ({
  path: `/m/${title}.wav`,
  separator: false,
  meta: key ? { key } : {},
  contentId,
  preview: { title, artist: 'DLM', durationSec: 240, cues: [] },
})

const ENTRIES = [
  entry('1', 'Let Yourself Go', '3A'),
  entry('2', 'Take Me Home', '2A'),
  entry('3', 'Acid Groove'),
]

describe('partnersOf', () => {
  // A pair made while rekordbox is open is not in its Matching playlist yet, and one it has
  // just written may not be in the playlist as last read: the collection names both, key
  // included so the row does not grow when the playlist is read again.
  it('lists the pairs waiting for rekordbox after its own, marked, named from the collection', () => {
    const collection = new Map<string, CollectionTrack>([
      [
        '9',
        {
          contentId: '9',
          path: '/m/Night Train.wav',
          title: 'Night Train',
          artist: 'KSB',
          key: '5A',
        },
      ],
    ])
    expect(partnersOf([['1', '2']], '1', ENTRIES, { collection, waiting: [['9', '1']] })).toEqual([
      expect.objectContaining({ contentId: '2', title: 'Take Me Home' }),
      {
        contentId: '9',
        path: '/m/Night Train.wav',
        title: 'Night Train',
        artist: 'KSB',
        key: '5A',
        queued: true,
      },
    ])
  })

  // The playlist entry of a partner may come without its preview (not read yet), but the
  // collection knows the track: the pair is saved all the same.
  it('falls back to the collection when the playlist entry has no preview', () => {
    const collection = new Map<string, CollectionTrack>([
      [
        '2',
        {
          contentId: '2',
          path: '/m/Take Me Home.wav',
          title: 'Take Me Home',
          artist: 'DLM',
          key: '2A',
        },
      ],
    ])
    const bare = [ENTRIES[0], { ...ENTRIES[1], preview: undefined }] as SourcePlaylistEntry[]
    expect(partnersOf([['1', '2']], '1', bare, { collection })).toEqual([
      expect.objectContaining({ contentId: '2', title: 'Take Me Home' }),
    ])
  })

  // A separator is the DJ's own divider, not a track: even when the collection happens to hold
  // its id, it must not come back as a partner of the pair.
  it('leaves out a separator entry instead of naming it from the collection', () => {
    const collection = new Map<string, CollectionTrack>([
      [
        '2',
        {
          contentId: '2',
          path: '/m/Take Me Home.wav',
          title: 'Take Me Home',
          artist: 'DLM',
          key: '2A',
        },
      ],
    ])
    const divided = [
      ENTRIES[0],
      { ...ENTRIES[1], separator: true, preview: undefined },
    ] as SourcePlaylistEntry[]
    expect(partnersOf([['1', '2']], '1', divided, { collection })).toEqual([])
  })

  it('finds a partner whichever deck the track was on, since rekordbox stores each pair once', () => {
    const pairs: [string, string][] = [
      ['1', '2'],
      ['3', '1'],
    ]
    expect(partnersOf(pairs, '1', ENTRIES).map((p) => p.title)).toEqual([
      'Take Me Home',
      'Acid Groove',
    ])
  })

  it('carries what the row shows and the path that opens the partner', () => {
    expect(partnersOf([['1', '2']], '1', ENTRIES)[0]).toEqual({
      contentId: '2',
      path: '/m/Take Me Home.wav',
      title: 'Take Me Home',
      artist: 'DLM',
      key: '2A',
    })
  })

  it('names an untitled partner by its file so the row is not blank and can be searched', () => {
    const untitled = { ...entry('2', ''), path: '/m/loose take.wav' }
    expect(partnersOf([['1', '2']], '1', [ENTRIES[0], untitled])[0].title).toBe('loose take.wav')
  })

  it('lists a partner once even if rekordbox holds the pair in both deck orders', () => {
    expect(
      partnersOf(
        [
          ['1', '2'],
          ['2', '1'],
        ],
        '1',
        ENTRIES,
      ),
    ).toHaveLength(1)
  })

  it('leaves out a partner the collection no longer lists, instead of showing a nameless row', () => {
    expect(partnersOf([['1', 'gone']], '1', ENTRIES)).toEqual([])
  })
})

describe('matchingSuggestionSourceOf', () => {
  const song = (contentId: string): CollectionTrack => ({
    contentId,
    path: `/m/${contentId}.wav`,
    title: contentId,
    artist: 'DLM',
  })
  const ctx = (over: Partial<MatchingSuggestionContext> = {}): MatchingSuggestionContext => ({
    inRekordbox: true,
    collectionById: new Map([['7', song('7')]]),
    programById: new Map([['/m/a.wav', song('/m/a.wav')]]),
    selectedContentId: '7',
    matchingSelfPath: '/m/a.wav',
    matchingPairs: [['7', '8']],
    matchingPathPairs: [['/m/a.wav', '/m/b.wav']],
    sourceProgram: 'rekordbox',
    browser: { playlist: { id: MATCHING_ID, name: 'Matching', folders: [] } },
    ...over,
  })

  // rekordbox pairs its own collection entries by id; Surco keeps every other program's
  // pairs by file. Suggesting from the wrong side would name tracks the open program does
  // not hold, or pair a track with itself. The memos and the suggestion hook are keyed on
  // these, so each comes back as the very one handed in.
  it('suggests from rekordbox’s collection by entry id while rekordbox is open', () => {
    const open = ctx()
    const source = matchingSuggestionSourceOf(open)
    expect(source.suggestionTracks).toBe(open.collectionById)
    expect(source.suggestionSelf).toBe('7')
    expect(source.matchedPairs).toBe(open.matchingPairs)
  })

  it('suggests from the open program’s collection by path in any other program', () => {
    const open = ctx({ inRekordbox: false, sourceProgram: 'serato' })
    const source = matchingSuggestionSourceOf(open)
    expect(source.suggestionTracks).toBe(open.programById)
    expect(source.suggestionSelf).toBe('/m/a.wav')
    expect(source.matchedPairs).toBe(open.matchingPathPairs)
  })

  // The suggestions are offered in a DJ program's Matching only.
  it('is in Matching only with a DJ program open on it', () => {
    expect(matchingSuggestionSourceOf(ctx()).inMatching).toBe(true)
    expect(matchingSuggestionSourceOf(ctx({ sourceProgram: null })).inMatching).toBe(false)
    const crate = { playlist: { id: 'p1', name: 'Friday', folders: [] } }
    expect(matchingSuggestionSourceOf(ctx({ browser: crate })).inMatching).toBe(false)
    expect(matchingSuggestionSourceOf(ctx({ browser: { playlist: null } })).inMatching).toBe(false)
  })
})

describe('pairsAfterQueue', () => {
  it('leaves out a pair waiting to be unpaired and sets apart one waiting to be paired', () => {
    const queued = queuedMatchesOf({
      tracks: 0,
      changes: 2,
      items: [
        {
          key: 'match:a',
          label: 'a',
          parts: [{ kind: 'matching', action: 'remove', pair: ['2', '1'] }],
        },
        {
          key: 'match:b',
          label: 'b',
          parts: [{ kind: 'matching', action: 'add', pair: ['1', '3'] }],
        },
        { key: 'track:/m/x.wav', label: 'x', parts: [{ kind: 'cues' }] },
      ],
    })
    expect(
      pairsAfterQueue(
        [
          ['1', '2'],
          ['4', '1'],
        ],
        queued,
      ),
    ).toEqual({ pairs: [['4', '1']], waiting: [['1', '3']] })
  })

  it('does not set apart a waiting pair rekordbox already has, so it is not shown as waiting', () => {
    expect(pairsAfterQueue([['3', '1']], [{ action: 'add', pair: ['1', '3'] }])).toEqual({
      pairs: [['3', '1']],
      waiting: [],
    })
  })

  // rekordbox writes the queue in order, so a pairing undone before it closes leaves no pair,
  // and one remade after unpairing ends paired: showing either the other way lies about the end.
  it('lets the last queued action on a pair decide what it ends as', () => {
    const add: QueuedMatch = { action: 'add', pair: ['1', '3'] }
    const remove: QueuedMatch = { action: 'remove', pair: ['3', '1'] }
    expect(pairsAfterQueue([], [add, remove])).toEqual({ pairs: [], waiting: [] })
    expect(pairsAfterQueue([['3', '1']], [add, remove])).toEqual({ pairs: [], waiting: [] })
    expect(pairsAfterQueue([['3', '1']], [remove, add])).toEqual({
      pairs: [],
      waiting: [['1', '3']],
    })
  })
})

describe('sharedPartners', () => {
  const partner = (contentId: string, queued?: true) => ({
    contentId,
    path: `/m/${contentId}.wav`,
    title: contentId,
    artist: 'DLM',
    key: '',
    ...(queued && { queued }),
  })

  it('keeps only the partners every selected track has', () => {
    expect(
      sharedPartners([
        [partner('x'), partner('y')],
        [partner('y'), partner('x')],
        [partner('x')],
      ]).map((p) => p.contentId),
    ).toEqual(['x'])
  })

  // A pair still waiting for rekordbox on any of the tracks is not saved for all of them yet.
  it('marks a shared partner as waiting when it waits for any of the tracks', () => {
    expect(sharedPartners([[partner('x')], [partner('x', true)]])).toEqual([partner('x', true)])
  })
})

describe('partnerSteps', () => {
  const selves = [
    { track: { inputPath: '/m/a.wav', listLabel: 'Alpha' }, id: 'c1' },
    { track: { inputPath: '/m/b.wav', listLabel: 'Bravo' }, id: 'c2' },
  ]

  // rekordbox pairs by its own ids, so a partner it holds without a file is still paired,
  // only Surco's record by file is left out.
  it('pairs a rekordbox partner with no file by its id alone', () => {
    expect(
      partnerSteps('add', selves, { contentId: 'x9', path: null, title: 'Xray' }, null),
    ).toEqual([
      { action: 'add', pair: ['c1', 'x9'], label: 'Alpha · Xray', paths: null },
      { action: 'add', pair: ['c2', 'x9'], label: 'Bravo · Xray', paths: null },
    ])
  })

  it('pairs by file outside rekordbox, naming the rekordbox pair when the files are there', () => {
    const byPath = (paths: [string, string]) =>
      paths[0] === '/m/a.wav' ? (['r1', 'r9'] as [string, string]) : null
    expect(
      partnerSteps(
        'remove',
        selves,
        { contentId: '/m/x.wav', path: '/m/x.wav', title: 'Xray' },
        byPath,
      ),
    ).toEqual([
      {
        action: 'remove',
        pair: ['r1', 'r9'],
        label: 'Alpha · Xray',
        paths: ['/m/a.wav', '/m/x.wav'],
      },
      { action: 'remove', pair: null, label: 'Bravo · Xray', paths: ['/m/b.wav', '/m/x.wav'] },
    ])
  })

  it('leaves a partner with no file out outside rekordbox, where only the file names it', () => {
    expect(
      partnerSteps('add', selves, { contentId: 'x', path: null, title: 'Xray' }, () => null),
    ).toEqual([])
  })
})
