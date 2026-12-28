import { describe, expect, it } from 'vitest'
import type { DeclickConfig, NormalizeConfig } from '../../../shared/types'
import type { TrackItem } from '../types'
import { eligibleForBatch } from './batch'
import { isDialStale, onlyUnmeasured, sameNormalize } from './dirty'
import {
  convertTargets,
  emptiedRecordings,
  handVolume,
  newSide,
  ownDials,
  presentSongs,
  removalTargets,
  restamp,
  sideDial,
  sideOfRecording,
  sideOfSong,
  sidePieces,
  stampAll,
  syncSongs,
  wholeSideDials,
  wholeSideTargets,
  withBakedTrim,
  withoutRecordings,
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

  it('stamps only the dial a song does not have yet', () => {
    const made = side({ declick: soft })
    const tracks = [track('one', { declick: strong }), track('two', { ...sideDial(made) })]
    expect(stampAll(made, tracks)).toEqual([
      { id: 'one', patch: { normalize: sideDial(made).normalize } },
    ])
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
    const carries = { clicks: { value: strong.mode, at: 1 } }
    const baked = track('one', { declick: off, trim: { startSec: 1 }, inputBaked: carries })
    expect(syncSongs(seen, [baked])).toBe(seen)
  })

  // An Update of the tags leaves the row on a file with no repair in it and no cut.
  it('takes the repair and the trim dialled after an update that wrote only the tags', () => {
    const later = track('one', { declick: soft, trim: { startSec: 2 }, inputBaked: {} })
    const synced = syncSongs([side()], [later])[0]
    expect(sidePieces(synced)[0]).toEqual({ startSec: 2, endSec: 200, declick: soft })
  })

  it('counts a new trim from the cut its file was written with', () => {
    const trim = { startSec: 3, endSec: 150 }
    const seen = syncSongs([side()], [track('two', { trim })])
    const cut = withBakedTrim(seen, 'two', trim)
    expect(cut[0].songs[1]).toMatchObject({ startSec: 205, endSec: 352 })
    expect(cut[0].songs[1].trim).toBeUndefined()
    const again = track('two', { trim: { startSec: 2 }, inputBaked: {} })
    expect(sidePieces(syncSongs(cut, [again])[0])[1]).toMatchObject({ startSec: 207, endSec: 352 })
    expect(withBakedTrim(seen, 'other', trim)).toBe(seen)
  })

  it('remembers where a song was cut the first time a trim narrows it', () => {
    const once = withBakedTrim([side()], 'two', { startSec: 3, endSec: 150 })
    const twice = withBakedTrim(once, 'two', { startSec: 2 })
    expect(twice[0].songs[1]).toMatchObject({
      startSec: 207,
      endSec: 352,
      cutStartSec: 202,
      cutEndSec: 400,
    })
    expect(twice[0].songs[0]).not.toHaveProperty('cutStartSec')
  })

  it('clears the trim of a song when its row no longer has one', () => {
    const trimmed = syncSongs([side()], [track('one', { trim: { startSec: 1 } })])
    expect(syncSongs(trimmed, [track('one')])[0].songs[0].trim).toBeUndefined()
  })

  // Reopened, a row has neither its trim nor what its file carries until it is read.
  it('keeps the trim of a song whose row is still being read', () => {
    const trimmed = syncSongs([side()], [track('one', { trim: { startSec: 1 } })])
    expect(syncSongs(trimmed, [track('one', { loadingMeta: true })])).toBe(trimmed)
  })

  it('keeps the place of a song that came back without its file, and stamps nothing on it', () => {
    const made = side()
    const gone = { ...made, songs: [{ ...made.songs[0], trackId: '' }, made.songs[1]] }
    const tracks = [track('rec'), track('two')]
    expect(presentSongs(gone, tracks).map((t) => t.id)).toEqual(['two'])
    expect(stampAll(gone, tracks).map((p) => p.id)).toEqual(['two'])
    expect(restamp(gone, { ...gone, declick: soft }, tracks).map((p) => p.id)).toEqual(['two'])
    const sides = [gone]
    expect(syncSongs(sides, tracks)).toBe(sides)
    const synced = syncSongs(sides, [track('two', { declick: strong })])
    expect(synced[0].songs.map((song) => song.trackId)).toEqual(['', 'two'])
    expect(synced[0].songs[0]).toBe(gone.songs[0])
  })

  // It runs on every change of a list that can hold 13,000 rows.
  it('walks the list once for all the songs, and not at all with no sides', () => {
    let walks = 0
    const counted = new Proxy([track('one'), track('two')], {
      get(rows, key) {
        if (key === '0') walks++
        return Reflect.get(rows, key)
      },
    })
    syncSongs([], counted)
    expect(walks).toBe(0)
    syncSongs([side(), { ...side(), recordingId: 'b-side' }], counted)
    expect(walks).toBe(1)
  })

  it('returns the same array with nothing to sync', () => {
    const empty: ReturnType<typeof side>[] = []
    expect(syncSongs(empty, [track('one')])).toBe(empty)
    const sides = [side()]
    expect(syncSongs(sides, [track('one'), track('two', { declick: { ...off } })])).toBe(sides)
    expect(syncSongs(sides, [])).toBe(sides)
  })
})

describe('the volume of a whole side', () => {
  const whole = { ...side(), volume: 'whole' as const }
  const standIn = sideDial(whole).normalize
  const { sideUnmeasured: _, ...dial } = standIn

  it('tells the stand-in from the same number once measured, and nothing else apart', () => {
    expect(standIn).toEqual({ ...dial, sideUnmeasured: true })
    expect(sameNormalize(standIn, dial)).toBe(true)
    expect(handVolume(standIn)).toEqual(handVolume(dial))
    const follower = track('one', { normalize: dial })
    expect(ownDials(whole, follower).normalize).toBe(false)
    expect(ownDials(whole, { ...follower, normalize: standIn }).normalize).toBe(false)
    const converted = { ...follower, status: 'done' as const, processedNormalize: dial }
    expect(isDialStale({ ...converted, normalize: standIn })).toBe(false)
  })

  // Its target is the number of the stand-in, so nothing else says there is a gain to give it.
  it('has the loudest song pending once a side that could not be measured is', () => {
    const meta = { title: 'T', artist: 'A' } as TrackItem['meta']
    const failed = track('one', {
      meta,
      status: 'done',
      normalize: standIn,
      processedNormalize: { ...standIn, mode: 'none' },
      normalizeUnmeasured: standIn,
    })
    const other = track('two', { meta })
    expect(onlyUnmeasured(failed)).toBe(true)
    expect(eligibleForBatch([failed, other], [])).toEqual(['two'])
    expect(eligibleForBatch([{ ...failed, normalize: dial }, other], [])).toEqual(['one', 'two'])
  })

  it('puts the loudest song at −1 dBFS and the rest as far below it as they were', () => {
    expect(wholeSideTargets([-20.004, -8, -11.5], [true, true, true])).toEqual([-13, -1, -4.5])
  })

  it('leaves out a song with a volume of its own and one with no peak', () => {
    expect(wholeSideTargets([-20, -2, null], [true, false, true])).toEqual([-1, null, null])
    expect(wholeSideTargets([null, null], [true, true])).toEqual([null, null])
  })

  it('places the trim of a song on the recording, never past its own piece', () => {
    const trimmed = syncSongs(
      [whole],
      [
        track('one', { trim: { endSec: 190 } }),
        track('two', { trim: { startSec: 1.5, endSec: 500 }, declick: strong }),
      ],
    )[0]
    expect(sidePieces(trimmed)).toEqual([
      { startSec: 0, endSec: 190, declick: off },
      { startSec: 203.5, endSec: 400, declick: strong },
    ])
  })

  it('gives each song its target, and no gain to a silent one', () => {
    expect(wholeSideDials(whole, [-20, -8])).toEqual([{ ...dial, peakDb: -13 }, dial])
    expect(wholeSideDials(whole, [null, -8])).toEqual([{ ...dial, mode: 'none' }, dial])
  })

  // The gain of the others would hang on whether the list was cleared before or after them.
  it('remembers of a song that left the list whether it had a volume of its own', () => {
    const own = track('two', { normalize: { ...none, mode: 'none' } })
    const seen = syncSongs([whole], [track('one', { normalize: dial }), own])
    const gone = syncSongs(seen, [track('one', { normalize: dial })])[0]
    expect(wholeSideDials(gone, [-20, -8])).toEqual([dial, undefined])
    const back = syncSongs([gone], [track('two', { normalize: { ...dial, peakDb: -3 } })])[0]
    expect(wholeSideDials(back, [-20, -8])).toEqual([{ ...dial, peakDb: -13 }, dial])
  })

  it('counts only the songs set to it by hand when the side has another volume', () => {
    const each = { ...side(), volume: 'each' as const }
    const picked = track('one', { normalize: dial, inputBaked: {} })
    const seen = syncSongs([each], [picked, track('two', { normalize: each.each })])[0]
    expect(wholeSideDials(seen, [-20, -8])).toEqual([dial, undefined])
  })

  it('keeps the measured targets when the repair of the side changes', () => {
    const measured = track('one', { normalize: { ...dial, peakDb: -13 }, declick: off })
    expect(restamp(whole, { ...whole, declick: soft }, [measured])).toEqual([
      { id: 'one', patch: { declick: soft } },
    ])
    const back = { ...whole, volume: 'each' as const }
    expect(restamp(whole, back, [measured])[0].patch.normalize).toEqual(back.each)
  })

  // A song of a side recorded onto another was given a target of that one.
  it('does not take the whole side of another recording for the volume of its songs', () => {
    const made = side({ normalize: { ...dial, peakDb: -13 } })
    expect(sideDial(made).normalize.wholeSide).toBeUndefined()
  })

  it('has a converted song pending only when its target moved', () => {
    const converted = (applied: NormalizeConfig, target: number) =>
      track('one', {
        status: 'done',
        normalize: { ...dial, peakDb: target },
        processedNormalize: applied,
      })
    expect(isDialStale(converted({ ...dial, peakDb: -13 }, -13))).toBe(false)
    expect(isDialStale(converted({ ...dial, peakDb: -13 }, -10.5))).toBe(true)
    // At −1 dBFS on its own or with its side, the file is the same.
    expect(isDialStale(converted({ ...none, mode: 'peak', peakDb: -1 }, -1))).toBe(false)
  })
})

describe('what stands for a side in the list', () => {
  const [rec, one, two, loose] = ['rec', 'one', 'two', 'loose'].map((id) => track(id))
  const list = [loose, rec, one, two]
  const sides = [side()]
  const ids = (tracks: TrackItem[]): string[] => tracks.map((t) => t.id)

  it('counts the songs and not the recording', () => {
    expect(ids(withoutRecordings(list, sides))).toEqual(['loose', 'one', 'two'])
  })

  // With nothing left to stand for it, a recording left out would be in the list and in no count.
  it('counts a recording with no songs left as any track', () => {
    const left = [loose, rec]
    expect(withoutRecordings(left, sides)).toBe(left)
    const picked = [rec]
    expect(convertTargets(picked, sides, left)).toBe(picked)
    expect(removalTargets(picked, sides, left)).toBe(picked)
  })

  it('converts the songs of a side in the order of the record, each of them once', () => {
    const shuffled = [two, loose, one, rec]
    expect(ids(convertTargets([rec], sides, shuffled))).toEqual(['one', 'two'])
    expect(ids(convertTargets([two, rec, loose], sides, shuffled))).toEqual(['two', 'one', 'loose'])
    expect(ids(convertTargets([rec, one, two], sides, shuffled))).toEqual(['one', 'two'])
  })

  it('removes a side with its songs, and a song on its own', () => {
    expect(ids(removalTargets([rec, two], sides, list))).toEqual(['rec', 'one', 'two'])
    const song = [two]
    expect(removalTargets(song, sides, list)).toBe(song)
  })

  // The list shows a song that was split as a side of its own, so the first one does not take it.
  it('leaves a song that was split in turn to its own side', () => {
    const inner = {
      ...side(),
      recordingId: 'two',
      songs: [{ trackId: 'two-a', startSec: 0, endSec: 9, declick: off }],
    }
    const nested = [...list, track('two-a')]
    const both = [side(), inner]
    expect(ids(convertTargets([rec], both, nested))).toEqual(['one'])
    expect(ids(removalTargets([rec], both, nested))).toEqual(['rec', 'one'])
    expect(ids(withoutRecordings(nested, both))).toEqual(['loose', 'one', 'two-a'])
  })

  it('names the recording whose last song leaves', () => {
    expect(emptiedRecordings([one], sides, list)).toEqual([])
    expect(ids(emptiedRecordings([one, two], sides, list))).toEqual(['rec'])
    expect(ids(emptiedRecordings([two], sides, [rec, two]))).toEqual(['rec'])
    expect(emptiedRecordings([rec, one, two], sides, list)).toEqual([])
    expect(emptiedRecordings([loose], sides, [loose, rec])).toEqual([])
  })

  it('keeps a recording while a song of its own that was split in turn is listed', () => {
    const inner = {
      ...side(),
      recordingId: 'two',
      songs: [{ trackId: 'two-a', startSec: 0, endSec: 9, declick: off }],
    }
    const piece = track('two-a')
    const nested = [...list, piece]
    // Whichever side was split first.
    for (const both of [
      [side(), inner],
      [inner, side()],
    ]) {
      expect(emptiedRecordings([one], both, nested)).toEqual([])
      expect(ids(emptiedRecordings([piece], both, nested))).toEqual(['two'])
      expect(ids(emptiedRecordings([one, piece], both, nested)).sort()).toEqual(['rec', 'two'])
    }
  })

  it('gives back what it was given with no sides, without walking the list', () => {
    const unread = new Proxy([rec], {
      get() {
        throw new Error('walked')
      },
    })
    expect(withoutRecordings(unread, []) === unread).toBe(true)
    expect(convertTargets(unread, [], unread) === unread).toBe(true)
    expect(removalTargets(unread, [], unread) === unread).toBe(true)
    expect(emptiedRecordings(unread, [], unread)).toEqual([])
  })
})
