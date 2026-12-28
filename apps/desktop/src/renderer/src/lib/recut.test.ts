import { describe, expect, it } from 'vitest'
import type { Side, SideSong } from '../../../shared/sides'
import type { TrackItem } from '../types'
import {
  filesToRetire,
  inheritedEdit,
  isConverted,
  movedNumber,
  ownDialsOf,
  piecesLeft,
  planRecut,
  recutSongs,
  retiredPaths,
  undoneSongs,
} from './recut'
import { withBakedTrim } from './sides'

const declick = { mode: 'off', noise: 'off' } as const
const song = (trackId: string, startSec: number, endSec: number): SideSong => ({
  trackId,
  startSec,
  endSec,
  declick,
})
const range = (startSec: number, endSec: number) => ({ startSec, endSec })
const row = (id: string, over: Partial<TrackItem> = {}): TrackItem => ({
  id,
  inputPath: `/music/side/${id}.wav`,
  fileName: `${id}.wav`,
  listLabel: id,
  query: '',
  status: 'idle',
  meta: {} as TrackItem['meta'],
  ...over,
})
const sideOf = (songs: SideSong[]): Side => ({
  recordingId: 'rec',
  collapsed: false,
  cuts: [],
  declick,
  volume: 'none',
  each: { mode: 'peak', targetLufs: -9, truePeakDb: -1, peakDb: -1 },
  songs,
})
const songs = [song('one', 0, 200), song('two', 202, 400), song('three', 400, 600)]
const all = new Set(['one', 'two', 'three'])

describe('planRecut', () => {
  it('keeps the songs whose edges did not move', () => {
    expect(planRecut(songs, [range(0, 200.0009), range(202, 390), range(390, 600)], all)).toEqual([
      { kind: 'keep', trackId: 'one' },
      { kind: 'write', from: 'two' },
      { kind: 'write', from: 'three' },
    ])
    expect(planRecut(songs, [range(0, 200.002)], all)).toEqual([{ kind: 'write', from: 'one' }])
  })

  // Its file was trimmed by a conversion, but nobody moved its cuts: written again, a finished
  // song would come back as a pending one.
  it('goes by where a song was cut and not by the trim its file took since', () => {
    const [{ songs: trimmed }] = withBakedTrim([sideOf(songs)], 'two', { startSec: 150 })
    expect(planRecut(trimmed, [range(0, 200), range(202, 400), range(400, 600)], all)).toEqual([
      { kind: 'keep', trackId: 'one' },
      { kind: 'keep', trackId: 'two' },
      { kind: 'keep', trackId: 'three' },
    ])
    // The part heard after the trim is all in the second half; the longer half is the first.
    expect(planRecut(trimmed, [range(202, 330), range(330, 400)], all)).toEqual([
      { kind: 'write', from: 'two' },
      { kind: 'write' },
    ])
  })

  it('gives the longer half of a split song its tags', () => {
    expect(planRecut(songs, [range(0, 80), range(80, 200), range(202, 400)], all)).toEqual([
      { kind: 'write' },
      { kind: 'write', from: 'one' },
      { kind: 'keep', trackId: 'two' },
    ])
  })

  it('gives a joined song the tags of the longer one', () => {
    expect(planRecut([song('one', 0, 90), song('two', 90, 300)], [range(0, 300)], all)).toEqual([
      { kind: 'write', from: 'two' },
    ])
  })

  it('gives a range the tags of the song it has more of, not of the longest', () => {
    const pair = [song('one', 0, 300), song('two', 300, 400)]
    expect(planRecut(pair, [range(0, 250), range(250, 400)], all)).toEqual([
      { kind: 'write', from: 'one' },
      { kind: 'write', from: 'two' },
    ])
    expect(planRecut(pair, [range(250, 400)], all)).toEqual([{ kind: 'write', from: 'two' }])
  })

  it('settles a tie by the longer song and then by the first', () => {
    const long = [song('one', 0, 100), song('two', 100, 400)]
    expect(planRecut(long, [range(0, 200)], all)).toEqual([{ kind: 'write', from: 'two' }])
    // 0.3 - 0.1 and 0.5 - 0.3 differ in the last decimals of a float.
    const even = [song('one', 0.1, 0.3), song('two', 0.3, 0.5)]
    expect(planRecut(even, [range(0.1, 0.5)], all)).toEqual([{ kind: 'write', from: 'one' }])
    const halves = [range(0, 100), range(100, 200)]
    expect(planRecut([song('one', 0, 200)], halves, all)).toEqual([
      { kind: 'write', from: 'one' },
      { kind: 'write' },
    ])
  })

  it('does not bring back a song taken off the list', () => {
    const moved = [range(0, 200), range(202, 390), range(390, 600)]
    expect(planRecut(songs, moved, new Set(['one', 'three']))).toEqual([
      { kind: 'keep', trackId: 'one' },
      { kind: 'gone', trackId: 'two' },
      { kind: 'write', from: 'three' },
    ])
    const lost = [songs[0], song('', 202, 400), song('', 400, 600)]
    expect(planRecut(lost, [range(0, 200), range(202, 400), range(400, 600)], all)).toEqual([
      { kind: 'keep', trackId: 'one' },
      { kind: 'gone', trackId: '' },
      { kind: 'gone', trackId: '' },
    ])
  })

  // The DJ took the other one off, not this one: its tags would be lost with no word of it.
  it('never loses a song in the list to one taken off it', () => {
    const joined = [range(0, 300)]
    const pair = [song('one', 0, 200), song('two', 200, 300)]
    expect(planRecut(pair, joined, new Set(['one']))).toEqual([{ kind: 'write', from: 'one' }])
    expect(planRecut(pair, joined, new Set(['two']))).toEqual([{ kind: 'write', from: 'two' }])
    // Where the listed song has a range of its own, the other one keeps out of the rest.
    expect(planRecut(pair, [range(0, 210), range(210, 300)], new Set(['two']))).toEqual([
      { kind: 'gone', trackId: 'one' },
      { kind: 'write', from: 'two' },
    ])
  })

  it('writes a range that holds half or less of a song taken off the list', () => {
    const halves = [range(0, 100), range(100, 200)]
    expect(planRecut([song('one', 0, 200)], halves, new Set())).toEqual([
      { kind: 'write' },
      { kind: 'write' },
    ])
  })
})

describe('retiredPaths', () => {
  it('retires the songs written again and the ones left with no place', () => {
    const plan = planRecut(songs, [range(0, 200), range(202, 600)], all)
    expect(retiredPaths(plan, sideOf(songs), [row('one'), row('two'), row('three')])).toEqual([
      '/music/side/two.wav',
      '/music/side/three.wav',
    ])
    expect(retiredPaths(plan, sideOf(songs), [row('one'), row('three')])).toEqual([
      '/music/side/three.wav',
    ])
  })

  it('never retires a file converted in place nor one in Music', () => {
    const plan = planRecut(songs, [range(0, 600)], all)
    const tracks = [
      row('one', { inputBaked: {} }),
      row('two', { musicPersistentId: 'ABC' }),
      row('three', { outputPath: '/music/side/three.wav' }),
    ]
    expect(retiredPaths(plan, sideOf(songs), tracks)).toEqual([])
  })

  // The piece is still only Surco's own: what the DJ has is the copy.
  it('retires the piece of a song converted to another file', () => {
    const plan = planRecut(songs.slice(0, 1), [range(0, 100)], all)
    const copied = row('one', { outputPath: '/usb/one.aiff' })
    expect(retiredPaths(plan, sideOf(songs.slice(0, 1)), [copied])).toEqual(['/music/side/one.wav'])
  })
})

describe('isConverted', () => {
  it('counts what the DJ may already be using, wherever it is', () => {
    expect(isConverted(row('one'))).toBe(false)
    expect(isConverted(row('one', { outputPath: '/usb/one.aiff' }))).toBe(true)
    expect(isConverted(row('one', { inputBaked: {} }))).toBe(true)
    expect(isConverted(row('one', { musicPersistentId: 'ABC' }))).toBe(true)
  })
})

describe('filesToRetire', () => {
  // A song split in turn is the recording of another side, whose own cuts are read from it.
  it('leaves the recording of another side where it is', () => {
    const plan = planRecut(songs, [range(0, 600)], all)
    const tracks = [row('one'), row('two'), row('three')]
    const inTurn = { ...sideOf([]), recordingId: 'two' }
    expect(filesToRetire(plan, sideOf(songs), [sideOf(songs), inTurn], tracks)).toEqual([
      '/music/side/one.wav',
      '/music/side/three.wav',
    ])
  })
})

describe('movedNumber', () => {
  const at = (
    trackNumber: string,
    discNumber = '',
  ): Pick<TrackItem, 'meta' | 'appliedRelease'> => ({
    meta: { trackNumber, discNumber, title: 'T' } as TrackItem['meta'],
    appliedRelease: { before: {}, wrote: { title: 'T', trackNumber } },
  })

  it('gives a song that changed place its new number, as the release would write it', () => {
    const moved = movedNumber(at('A2'), 'A2', 'A3')
    expect(moved?.meta).toMatchObject({ title: 'T', trackNumber: 'A3', discNumber: '' })
    // Or the next release would take it for one the DJ typed, and leave it.
    expect(moved?.appliedRelease?.wrote).toMatchObject({ title: 'T', trackNumber: 'A3' })
    expect(movedNumber(at('2', '1'), '1-2', '1-3')?.meta).toMatchObject({
      trackNumber: '3',
      discNumber: '1',
    })
  })

  // Settings can pad the numbers a release writes.
  it('knows a padded number for the place it is, and pads the new one alike', () => {
    expect(movedNumber(at('01'), '1', '2')?.meta.trackNumber).toBe('02')
    expect(movedNumber(at('1'), '1', '2')?.meta.trackNumber).toBe('2')
    expect(movedNumber(at('B1'), 'A1', 'A2')).toBeNull()
  })

  // Typed on, whatever number it has is the DJ's: it can read just as its old place gave it.
  it('never touches a song edited by hand', () => {
    expect(movedNumber({ ...at('A2'), handEdited: true }, 'A2', 'A3')).toBeNull()
  })

  it('leaves alone a number typed, one never asked for, and a song that stays', () => {
    expect(movedNumber(at('7'), 'A2', 'A3')).toBeNull()
    expect(movedNumber(at(''), 'A2', 'A3')).toBeNull()
    expect(movedNumber(at('A2'), 'A2', 'A2')).toBeNull()
  })
})

describe('what a song written again takes from the old one', () => {
  const whole = { mode: 'peak', targetLufs: -9, truePeakDb: -1, wholeSide: true } as const

  it('takes only the dials it had of its own', () => {
    const side = sideOf(songs)
    const same = { normalize: { ...side.each, mode: 'none' }, declick } as const
    expect(ownDialsOf(side, row('one', same))).toEqual({})
    const strong = { mode: 'strong', noise: 'off' } as const
    expect(ownDialsOf(side, row('one', { ...same, declick: strong }))).toEqual({ declick: strong })
    // Its peak was measured with the old piece.
    const raised = { ...whole, peakDb: -4 }
    expect(ownDialsOf(side, row('one', { ...same, normalize: raised })).normalize).toEqual({
      ...raised,
      sideUnmeasured: true,
    })
  })

  it('leaves behind what is of the old audio', () => {
    const from = row('one', {
      handEdited: true,
      matched: true,
      trim: { startSec: 2 },
      musicPersistentId: 'ABC',
      inputBaked: {},
      outputPath: '/out/one.aiff',
    })
    const edit = inheritedEdit(from)
    expect(edit).toMatchObject({ handEdited: true, matched: true })
    for (const key of ['trim', 'musicPersistentId', 'inputBaked', 'outputPath', 'normalize'])
      expect(edit).not.toHaveProperty(key)
  })

  // The row only has a thumbnail of the art inside its file, which would be written as the cover.
  // The new piece has no art of its own: any other cover would be shown on it and never written.
  describe('takes only a cover its conversion can write', () => {
    const thumb = 'surco://cover/one.jpg'
    const web = 'https://img/luz.jpg'
    const inFile = row('one', { coverUrl: thumb, embeddedCover: thumb })
    const releasing = (url: string) => ({
      appliedRelease: { before: {}, wrote: {}, cover: { before: {}, wrote: { url } } },
    })

    it('asks the release again for the art that is only inside the old file', () => {
      for (const coverPicked of [undefined, true])
        expect(inheritedEdit({ ...inFile, ...releasing(web), coverPicked })).toMatchObject({
          coverUrl: web,
          coverPicked: undefined,
        })
    })

    it('goes without one when no release has it on the web', () => {
      for (const from of [
        { ...inFile, coverPicked: true },
        { ...inFile, ...releasing(thumb) },
        row('one', { coverUrl: 'data:image/png;base64,X', coverPicked: true }),
      ])
        expect(inheritedEdit(from)).toMatchObject({ coverUrl: undefined, coverPicked: undefined })
    })

    it('keeps one from a file or the web, also when the row paints from it', () => {
      const file = { coverUrl: thumb, coverPath: '/covers/mine.jpg', coverPicked: true }
      const link = { coverUrl: 'https://img/mine.jpg', coverPicked: true }
      for (const cover of [file, link])
        expect(inheritedEdit({ ...inFile, ...releasing(web), ...cover })).toMatchObject(cover)
    })

    it('does not bring the cover of the release back on a song the DJ left without one', () => {
      const from = { ...row('one', { coverRemoved: true }), ...releasing(web) }
      expect(inheritedEdit(from)).toMatchObject({ coverUrl: undefined, coverRemoved: true })
    })
  })
})

describe('recutSongs', () => {
  it('keeps the whole of a song that stays and starts the rest from their cuts', () => {
    const [{ songs: baked }] = withBakedTrim([sideOf(songs)], 'one', { startSec: 3 })
    const strong = { mode: 'strong', noise: 'off' } as const
    const side = sideOf([baked[0], { ...baked[1], ownVolume: 'other' }, baked[2]])
    const tracks = [row('one'), row('two', { declick: strong }), row('three')]
    const ranges = [range(0, 200), range(202, 390), range(390, 500), range(500, 600)]
    const plan = planRecut(side.songs, ranges, all)
    const next = recutSongs(side, plan, ranges, tracks, (at) => `new${at}`)
    expect(next[0]).toBe(side.songs[0])
    expect(next[1]).toEqual({
      trackId: 'new1',
      startSec: 202,
      endSec: 390,
      declick: strong,
      ownVolume: 'other',
    })
    expect(next.slice(2).map((s) => s.ownVolume)).toEqual([undefined, undefined])
  })

  // Reopened, every song off the list has the same empty id.
  it('tells the songs off the list apart by their place', () => {
    const lost = [song('', 0, 200), song('', 202, 400), song('three', 400, 600)]
    const ranges = lost.map(({ startSec, endSec }) => range(startSec, endSec))
    const plan = planRecut(lost, ranges, new Set(['three']))
    expect(recutSongs(sideOf(lost), plan, ranges, [row('three')], String)).toEqual(lost)
  })
})

describe('piecesLeft', () => {
  const [a, b, c] = ['A1', 'A2', 'A3'].map((name) => `/m/${name}.wav`)

  it('finds each piece still on disk, whatever name it was left with', () => {
    const left = piecesLeft([a, b, c], ['/m/A1 (2).wav', b])
    expect([...left]).toEqual([
      [b, b],
      [a, '/m/A1 (2).wav'],
    ])
    expect(piecesLeft([a], ['/m/.A1.tmp-12ab34cd.wav']).get(a)).toBe('/m/.A1.tmp-12ab34cd.wav')
    expect(piecesLeft(['C:\\m\\A1.wav'], ['C:\\m\\.A1.tmp-12ab34cd.wav']).size).toBe(1)
  })
})

describe('undoneSongs', () => {
  it('leaves its place to the new piece of a song whose file could not come back', () => {
    const before = sideOf(songs)
    const ranges = [range(0, 190), range(190, 400), range(400, 600)]
    const plan = planRecut(songs, ranges, all)
    const after = sideOf(
      recutSongs(before, plan, ranges, [row('one'), row('two'), row('three')], (at) => `new${at}`),
    )
    const undone = undoneSongs(before, after, plan, (id) => id !== 'two')
    expect(undone.map((s) => s.trackId)).toEqual(['one', 'new1', 'three'])
    expect(undone[1].startSec).toBe(190)
  })
})
