import { describe, expect, it } from 'vitest'
import type { Side, SideSong } from '../../../shared/sides'
import type { TrackItem } from '../types'
import { isConverted, planRecut, retiredPaths } from './recut'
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
