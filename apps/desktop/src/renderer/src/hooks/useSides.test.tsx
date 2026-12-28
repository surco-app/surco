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
    act(() => result.current.replaceAll([side]))
    expect(result.current.sides).toHaveLength(1)
    expect(dials('one').declick).toEqual(strong)
    expect(result.current.sides[0].songs[0].declick).toEqual(strong)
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
