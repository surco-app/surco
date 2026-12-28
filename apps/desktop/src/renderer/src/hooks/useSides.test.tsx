// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import type { Side } from '../../../shared/sides'
import type { DeclickConfig, NormalizeConfig } from '../../../shared/types'
import type { TrackItem } from '../types'
import { useSides } from './useSides'

const each: NormalizeConfig = { mode: 'peak', targetLufs: -9, truePeakDb: -1, peakDb: -1 }
const off: DeclickConfig = { mode: 'off', noise: 'off' }
const soft: DeclickConfig = { mode: 'soft', noise: 'off' }
const strong: DeclickConfig = { mode: 'strong', noise: 'medium' }

function track(id: string, over: Partial<TrackItem> = {}): TrackItem {
  return {
    id,
    inputPath: `/m/${id}.wav`,
    fileName: `${id}.wav`,
    listLabel: id,
    query: '',
    status: 'idle',
    meta: {} as TrackItem['meta'],
    ...over,
  }
}

const side: Side = {
  recordingId: 'rec',
  collapsed: false,
  cuts: [{ sec: 201, gap: true }],
  declick: off,
  volume: 'each',
  each,
  songs: [
    { trackId: 'one', startSec: 0, endSec: 200, declick: off },
    { trackId: 'two', startSec: 202, endSec: 400, declick: off },
  ],
}

function mount(rows: TrackItem[] = [track('rec'), track('one'), track('two')]) {
  const { result } = renderHook(() => {
    const [tracks, setTracks] = useState(rows)
    const updateTrack = (id: string, patch: Partial<TrackItem>): void =>
      setTracks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)))
    return { ...useSides({ tracks, updateTrack }), tracks, setTracks, updateTrack }
  })
  const dials = (id: string) => {
    const { normalize, declick } = result.current.tracks.find((t) => t.id === id) as TrackItem
    return { normalize, declick }
  }
  return { result, dials }
}

describe('useSides', () => {
  it('puts the dials of a new side on its songs, and leaves the recording alone', () => {
    const { result, dials } = mount()
    act(() => result.current.add(side))
    expect(result.current.sides).toEqual([side])
    expect(dials('one')).toEqual({ normalize: each, declick: off })
    expect(dials('two')).toEqual({ normalize: each, declick: off })
    expect(dials('rec')).toEqual({ normalize: undefined, declick: undefined })
  })

  it('changes the songs that follow the side and not the one with its own dial', () => {
    const { result, dials } = mount()
    act(() => result.current.add(side))
    act(() => result.current.updateTrack('two', { declick: strong }))
    act(() => result.current.change('rec', { declick: soft }))
    expect(dials('one').declick).toEqual(soft)
    expect(dials('two').declick).toEqual(strong)
  })

  it('puts a new target for each song on the songs', () => {
    const { result, dials } = mount()
    act(() => result.current.add(side))
    act(() => result.current.change('rec', { each: { ...each, peakDb: -2 } }))
    expect(dials('one').normalize).toEqual({ ...each, peakDb: -2 })
  })

  // The peak of a whole side is measured into each song, and folding must not put it back.
  it('writes nothing on the songs when the change is not a dial', () => {
    const { result } = mount()
    act(() => result.current.add({ ...side, volume: 'whole' }))
    act(() =>
      result.current.updateTrack('one', {
        normalize: { ...each, peakDb: -3.2, wholeSide: true },
      }),
    )
    const before = result.current.tracks
    act(() => result.current.change('rec', { collapsed: true }))
    expect(result.current.sides[0].collapsed).toBe(true)
    expect(result.current.tracks).toBe(before)
    act(() => result.current.change('rec', { volume: 'none' }))
    expect(result.current.tracks.find((t) => t.id === 'one')?.normalize?.mode).toBe('none')
  })

  // The second is judged against rows the first has already written, though none was drawn yet.
  it('loses neither of two changes made at once', () => {
    const { result, dials } = mount()
    act(() => result.current.add(side))
    act(() => {
      result.current.change('rec', { declick: soft })
      result.current.change('rec', { volume: 'none' })
      result.current.change('rec', { declick: strong })
    })
    expect(result.current.sides[0]).toMatchObject({ declick: strong, volume: 'none' })
    expect(dials('one')).toEqual({ normalize: { ...each, mode: 'none' }, declick: strong })
  })

  it("leaves each song's own dial as the session brought it", () => {
    const { result, dials } = mount([
      track('rec'),
      track('one', { declick: strong, normalize: each }),
      track('two', { declick: off, normalize: each }),
    ])
    act(() => result.current.restore([side]))
    expect(result.current.sides).toHaveLength(1)
    expect(dials('one').declick).toEqual(strong)
    expect(result.current.sides[0].songs[0].declick).toEqual(strong)
  })

  it('keeps the dial changed on a song before its side was made', () => {
    const { result, dials } = mount()
    act(() => result.current.updateTrack('two', { declick: strong }))
    act(() => result.current.add(side))
    expect(dials('two')).toEqual({ normalize: each, declick: strong })
  })

  // A row a program playlist lists keeps its id when the list is cleared, and its old side with it.
  it('replaces the side a recording already had when the session brings another', () => {
    const { result } = mount([track('rec'), track('new-one'), track('new-two')])
    act(() => result.current.add(side))
    const again: Side = {
      ...side,
      collapsed: true,
      songs: [
        { ...side.songs[0], trackId: 'new-one' },
        { ...side.songs[1], trackId: 'new-two' },
      ],
    }
    act(() => result.current.restore([again]))
    expect(result.current.sides).toEqual([again])
  })

  // The reopen began with the operations of an earlier render, and may end in the same tick.
  it('keeps a side made while the session was being reopened', () => {
    const { result } = mount()
    const { restore } = result.current
    const other: Side = { ...side, recordingId: 'b-side', songs: [] }
    act(() => {
      result.current.add(side)
      restore([other])
    })
    expect(result.current.sides).toEqual([side, other])
  })

  const startOver = (result: ReturnType<typeof mount>['result'], id: string): void =>
    act(() => {
      result.current.renameRow(id, `${id}-again`)
      result.current.setTracks((prev) => prev.map((t) => (t.id === id ? track(`${id}-again`) : t)))
    })

  it('keeps a song that starts over in its side, back on the dials of the side', () => {
    const { result, dials } = mount()
    act(() => result.current.add(side))
    act(() => result.current.updateTrack('one', { declick: strong }))
    act(() => result.current.updateTrack('two', { declick: strong }))
    startOver(result, 'one')
    expect(result.current.sides[0].songs.map((song) => song.trackId)).toEqual(['one-again', 'two'])
    expect(dials('one-again')).toEqual({ normalize: each, declick: off })
    expect(dials('two').declick).toEqual(strong)
    act(() => result.current.change('rec', { declick: soft }))
    expect(dials('one-again').declick).toEqual(soft)
  })

  it('keeps the side of a recording that starts over, and its dials', () => {
    const { result, dials } = mount()
    act(() => result.current.add(side))
    startOver(result, 'rec')
    expect(result.current.sides).toEqual([{ ...side, recordingId: 'rec-again' }])
    expect(dials('rec-again')).toEqual({ normalize: undefined, declick: undefined })
    act(() => result.current.change('rec-again', { declick: soft }))
    expect(dials('one').declick).toEqual(soft)
  })

  it('leaves the sides alone when another track starts over', () => {
    const { result } = mount([track('rec'), track('one'), track('two'), track('other')])
    act(() => result.current.add(side))
    const before = result.current.sides
    startOver(result, 'other')
    expect(result.current.sides).toBe(before)
  })

  it('narrows a song to the cut its file was written with, in one step with its row', () => {
    const { result } = mount()
    act(() => result.current.add(side))
    act(() => result.current.updateTrack('two', { trim: { startSec: 3 } }))
    act(() => {
      result.current.updateTrack('two', { trim: undefined, inputBaked: {} })
      result.current.bakeTrim('two', { startSec: 3 })
    })
    expect(result.current.sides[0].songs[1]).toMatchObject({ startSec: 205, endSec: 400 })
    act(() => result.current.updateTrack('two', { trim: { startSec: 1 } }))
    expect(result.current.sides[0].songs[1]).toMatchObject({
      startSec: 205,
      trim: { startSec: 1 },
    })
  })

  it('has the side again when an undo brings its rows back', () => {
    const { result } = mount()
    act(() => result.current.add(side))
    const rows = result.current.tracks
    act(() => result.current.setTracks([]))
    act(() => result.current.setTracks(rows))
    expect(result.current.sides).toEqual([side])
  })
})
