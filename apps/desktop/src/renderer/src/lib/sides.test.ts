import { describe, expect, it } from 'vitest'
import type { DeclickConfig, NormalizeConfig } from '../../../shared/types'
import type { TrackItem } from '../types'
import {
  newSide,
  ownDials,
  presentSongs,
  restamp,
  sideDial,
  sideOfRecording,
  sideOfSong,
  stampAll,
  syncSongs,
  withSide,
} from './sides'

const none: NormalizeConfig = { mode: 'none', targetLufs: -9, truePeakDb: -1, peakDb: -0.3 }
const loudness: NormalizeConfig = { ...none, mode: 'loudness' }
const off: DeclickConfig = { mode: 'off', noise: 'off' }
const soft: DeclickConfig = { mode: 'soft', noise: 'off' }
const strong: DeclickConfig = { mode: 'strong', noise: 'medium' }
const defaults = { normalize: none, declick: off }

function track(id: string, over: Partial<TrackItem> = {}): TrackItem {
  return {
    id,
    inputPath: `/music/${id}.wav`,
    fileName: `${id}.wav`,
    listLabel: id,
    query: '',
    status: 'idle',
    meta: {} as TrackItem['meta'],
    ...over,
  }
}

const songs = [
  { trackId: 'one', startSec: 0, endSec: 200 },
  { trackId: 'two', startSec: 202, endSec: 400 },
]

function side(recording: Partial<TrackItem> = {}) {
  return newSide(track('rec', recording), songs, [{ sec: 201, gap: true }], undefined, defaults)
}

function apply(tracks: TrackItem[], patches: { id: string; patch: Partial<TrackItem> }[]) {
  return tracks.map((t) => ({ ...t, ...patches.find((p) => p.id === t.id)?.patch }))
}

describe('a vinyl side', () => {
  it('takes the dials the recording had', () => {
    const made = side({ normalize: loudness, declick: strong })
    expect(sideDial(made)).toEqual({ normalize: loudness, declick: strong })
    expect(made.volume).toBe('each')
    const tracks = [track('two'), track('rec'), track('one')]
    expect(presentSongs(made, tracks).map((t) => t.id)).toEqual(['one', 'two'])
    expect(stampAll(made, tracks)).toEqual([
      { id: 'one', patch: { normalize: loudness, declick: strong } },
      { id: 'two', patch: { normalize: loudness, declick: strong } },
    ])
  })

  it('falls back to a −1 dBFS peak for each song when Settings normalize nothing', () => {
    const made = side({ normalize: { ...none, removeDcOffset: true } })
    expect(made.volume).toBe('none')
    expect(sideDial(made).normalize.mode).toBe('none')
    expect(made.each).toEqual({ mode: 'peak', peakDb: -1, targetLufs: -9, truePeakDb: -1 })
  })

  it("keeps a song's own dial when the side changes", () => {
    const before = side()
    const stamped = apply(
      [track('one'), track('two')],
      stampAll(before, [track('one'), track('two')]),
    )
    const tracks = [stamped[0], { ...stamped[1], declick: strong }]
    const after = { ...before, declick: soft, volume: 'each' as const }
    expect(ownDials(before, tracks[1])).toEqual({ normalize: false, declick: true })
    expect(restamp(before, after, tracks)).toEqual([
      { id: 'one', patch: { normalize: after.each, declick: soft } },
      { id: 'two', patch: { normalize: after.each } },
    ])
  })

  it("a song set back to the side's value follows it again", () => {
    const before = side()
    const after = { ...before, declick: soft }
    const own = track('one', { declick: strong })
    expect(restamp(before, after, [own])[0].patch.declick).toBeUndefined()
    const back = { ...own, declick: { ...off } }
    expect(ownDials(before, back).declick).toBe(false)
    expect(restamp(before, after, [back])[0].patch.declick).toEqual(soft)
  })

  it('whole side and a plain −1 dBFS peak are not the same dial', () => {
    const each = side()
    const whole = { ...each, volume: 'whole' as const }
    const dial = sideDial(whole).normalize
    expect(dial).toMatchObject({ mode: 'peak', peakDb: -1, wholeSide: true })
    expect(ownDials(whole, track('one', { normalize: each.each })).normalize).toBe(true)
    const peak = { ...each, volume: 'each' as const }
    expect(ownDials(peak, track('one', { normalize: dial })).normalize).toBe(true)
    const measured = track('one', { normalize: { ...dial, peakDb: -4 } })
    expect(ownDials(whole, measured).normalize).toBe(false)
  })

  it('cutting the same recording again replaces its side', () => {
    const first = side()
    const other = { ...side(), recordingId: 'b-side', songs: [] }
    const again = side({ declick: soft })
    const sides = withSide(withSide(withSide([], first), other), again)
    expect(sides).toEqual([again, other])
    expect(sideOfRecording(sides, 'rec')).toBe(again)
    expect(sideOfSong(sides, 'two')).toBe(again)
    expect(sideOfSong(sides, 'rec')).toBeUndefined()
  })

  it('keeps the last repair of a song whose file already carries it', () => {
    const sides = [side()]
    const seen = syncSongs(sides, [track('one', { declick: strong, trim: { startSec: 1 } })])
    expect(seen[0].songs[0]).toMatchObject({ declick: strong, trim: { startSec: 1 } })
    expect(seen[0].songs[1]).toBe(sides[0].songs[1])
    const baked = track('one', { declick: off, inputBaked: {} })
    expect(syncSongs(seen, [baked])).toBe(seen)
  })

  it('returns the same array with nothing to sync', () => {
    const empty: ReturnType<typeof side>[] = []
    expect(syncSongs(empty, [track('one')])).toBe(empty)
    const sides = [side()]
    expect(syncSongs(sides, [track('one'), track('two', { declick: { ...off } })])).toBe(sides)
    expect(syncSongs(sides, [])).toBe(sides)
  })
})
