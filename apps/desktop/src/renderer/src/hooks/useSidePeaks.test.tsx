// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { errorWithKey } from '../../../shared/errorKeys'
import type { Side } from '../../../shared/sides'
import type { DeclickConfig, NormalizeConfig } from '../../../shared/types'
import { wholeSideVolume } from '../lib/sides'
import type { TrackItem } from '../types'
import { useSidePeaks } from './useSidePeaks'
import { useSides } from './useSides'

const each: NormalizeConfig = { mode: 'peak', targetLufs: -9, truePeakDb: -1, peakDb: -1 }
const off: DeclickConfig = { mode: 'off', noise: 'off' }
const soft: DeclickConfig = { mode: 'soft', noise: 'off' }
const standIn = wholeSideVolume(each)
const at = (peakDb: number): NormalizeConfig => ({ ...standIn, peakDb })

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
  cuts: [],
  declick: off,
  volume: 'whole',
  each,
  songs: [
    { trackId: 'one', startSec: 0, endSec: 200, declick: off },
    { trackId: 'two', startSec: 200, endSec: 400, declick: off },
  ],
}

const sidePeaks = vi.fn<Api['sidePeaks']>()
const cancelAnalysis = vi.fn<Api['cancelAnalysis']>()
beforeEach(() => {
  sidePeaks.mockReset().mockResolvedValue([-20, -8])
  cancelAnalysis.mockReset().mockResolvedValue(undefined)
  ;(window as unknown as { api: unknown }).api = { sidePeaks, cancelAnalysis }
})

function mount(rows: TrackItem[] = [track('rec'), track('one'), track('two')]) {
  const { result } = renderHook(() => {
    const [tracks, setTracks] = useState(rows)
    const updateTrack = (id: string, patch: Partial<TrackItem>): void =>
      setTracks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)))
    const state = useSides({ tracks, updateTrack })
    const { settleDial } = useSidePeaks({ sides: state.sides, tracks, updateTrack })
    return { ...state, settleDial, tracks, setTracks, updateTrack }
  })
  const row = (id: string) => result.current.tracks.find((t) => t.id === id) as TrackItem
  return { result, row }
}

// Each call waits until it is answered or refused.
function held() {
  const calls: { answer: (peaks: (number | null)[]) => void; refuse: (err: Error) => void }[] = []
  sidePeaks.mockImplementation(
    () => new Promise((answer, refuse) => calls.push({ answer, refuse })),
  )
  return calls
}

describe('useSidePeaks', () => {
  it('puts the target measured on the recording in place of the stand-in', async () => {
    const { result, row } = mount()
    act(() => result.current.add(side))
    await waitFor(() => expect(row('one').normalize).toEqual(at(-13)))
    expect(row('two').normalize).toEqual(at(-1))
    expect(sidePeaks).toHaveBeenCalledTimes(1)
    expect(sidePeaks).toHaveBeenCalledWith('/m/rec.wav', [
      { startSec: 0, endSec: 200, declick: off },
      { startSec: 200, endSec: 400, declick: off },
    ])
  })

  it('measures nothing for a side whose songs go each by its own', async () => {
    const { result } = mount()
    act(() => result.current.add({ ...side, volume: 'each' }))
    expect(sidePeaks).not.toHaveBeenCalled()
  })

  it('measures again when the trim or the repair of a song changes', async () => {
    const { result, row } = mount()
    act(() => result.current.add(side))
    await waitFor(() => expect(row('one').normalize).toEqual(at(-13)))
    sidePeaks.mockResolvedValue([-20, -10])
    act(() => result.current.updateTrack('two', { trim: { startSec: 3 } }))
    await waitFor(() => expect(row('one').normalize).toEqual(at(-11)))
    expect(sidePeaks.mock.lastCall?.[1][1]).toEqual({ startSec: 203, endSec: 400, declick: off })
    sidePeaks.mockResolvedValue([-20, -12])
    act(() => result.current.change('rec', { declick: soft }))
    await waitFor(() => expect(row('one').normalize).toEqual(at(-9)))
    expect(sidePeaks.mock.lastCall?.[1].map((piece) => piece.declick)).toEqual([soft, soft])
  })

  it('leaves out a song given another volume, and does not write over it', async () => {
    const { result, row } = mount()
    act(() => result.current.add(side))
    await waitFor(() => expect(row('one').normalize).toEqual(at(-13)))
    const own = { ...each, peakDb: -6 }
    act(() => result.current.updateTrack('two', { normalize: own }))
    await waitFor(() => expect(row('one').normalize).toEqual(at(-1)))
    expect(row('two').normalize).toEqual(own)
    act(() => result.current.updateTrack('two', { normalize: standIn }))
    await waitFor(() => expect(row('one').normalize).toEqual(at(-13)))
    expect(sidePeaks).toHaveBeenCalledTimes(1)
  })

  it('counts the songs that left the list', async () => {
    const { result, row } = mount()
    act(() => result.current.add(side))
    act(() => result.current.setTracks((prev) => prev.filter((t) => t.id !== 'two')))
    await waitFor(() => expect(row('one').normalize).toEqual(at(-13)))
  })

  it('goes back to the dial of the side when it leaves the whole side', async () => {
    const { result, row } = mount()
    act(() => result.current.add(side))
    await waitFor(() => expect(row('one').normalize).toEqual(at(-13)))
    act(() => result.current.change('rec', { volume: 'each' }))
    expect(row('one').normalize).toEqual(each)
  })

  it('stops the measure that a new repair leaves behind', async () => {
    const calls = held()
    const { result, row } = mount()
    act(() => result.current.add(side))
    act(() => result.current.change('rec', { declick: soft }))
    expect(cancelAnalysis).toHaveBeenCalledWith('/m/rec.wav')
    expect(calls).toHaveLength(2)
    await act(async () => calls[0].refuse(errorWithKey('conversionCancelled')))
    expect(calls).toHaveLength(2)
    await act(async () => calls[1].answer([-20, -8]))
    expect(row('one').normalize).toEqual(at(-13))
  })

  // Browsing away from the recording stops every read of it, this one too.
  it('asks again when something else stopped the reads of the recording', async () => {
    const calls = held()
    const { result, row } = mount()
    act(() => result.current.add(side))
    await act(async () =>
      calls[0].refuse(
        new Error(
          "Error invoking remote method 'audio:sidePeaks': Error: SURCO_ERR:conversionCancelled",
        ),
      ),
    )
    expect(calls).toHaveLength(2)
    await act(async () => calls[1].answer([-20, -8]))
    expect(row('one').normalize).toEqual(at(-13))
  })

  describe('before a conversion', () => {
    it('waits for the measure under way and gives the target of the song', async () => {
      const calls = held()
      const { result, row } = mount()
      act(() => result.current.add(side))
      const settled = vi.fn()
      void result.current.settleDial(row('one')).then(settled)
      await act(async () => {})
      expect(settled).not.toHaveBeenCalled()
      await act(async () => calls[0].answer([-20, -8]))
      expect(settled).toHaveBeenCalledWith(at(-13))
      expect(calls).toHaveLength(1)
    })

    it('gives no target when the side cannot be measured, and tries again the next time', async () => {
      sidePeaks.mockRejectedValue(new Error('unreadable'))
      const { result, row } = mount()
      act(() => result.current.add(side))
      await expect(result.current.settleDial(row('one'))).resolves.toBeUndefined()
      const asked = sidePeaks.mock.calls.length
      act(() => result.current.updateTrack('one', { status: 'done' }))
      expect(sidePeaks).toHaveBeenCalledTimes(asked)
      sidePeaks.mockResolvedValue([-20, -8])
      await act(async () => expect(await result.current.settleDial(row('one'))).toEqual(at(-13)))
      expect(row('two').normalize).toEqual(at(-1))
    })

    // The job runs with the trim the row had when it began.
    it('measures the song as its conversion took it', async () => {
      const { result, row } = mount()
      act(() => result.current.add(side))
      await waitFor(() => expect(row('one').normalize).toEqual(at(-13)))
      const taken = { ...row('one'), trim: { startSec: 5 } }
      await act(async () => {
        await result.current.settleDial(taken)
      })
      expect(sidePeaks.mock.lastCall?.[1][0].startSec).toBe(5)
    })

    it('does not stop a measure a conversion waits for', async () => {
      const calls = held()
      const { result, row } = mount()
      act(() => result.current.add(side))
      const settled = result.current.settleDial(row('one'))
      act(() => result.current.change('rec', { declick: soft }))
      expect(cancelAnalysis).not.toHaveBeenCalled()
      await act(async () => calls[0].answer([-20, -8]))
      await expect(settled).resolves.toEqual(at(-13))
    })

    // With its recording out of the list there is nothing to measure it on.
    it('leaves a song without its recording on the target it had', async () => {
      const { result } = mount([track('one', { normalize: at(-13) })])
      const loose = result.current.tracks[0]
      await expect(result.current.settleDial(loose)).resolves.toEqual(at(-13))
      expect(sidePeaks).not.toHaveBeenCalled()
    })
  })

  it('does not look at the list with no sides', () => {
    const unread = new Proxy([track('one')], {
      get(rows, key) {
        if (key === 'filter' || key === Symbol.iterator || key === '0') throw new Error('walked')
        return Reflect.get(rows, key)
      },
    })
    renderHook(() => useSidePeaks({ sides: [], tracks: unread, updateTrack: vi.fn() }))
  })
})
