// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAudioOutput, setAudioOutput } from '../lib/audioOutput'
import { stopAuditionsOf } from '../lib/auditionHolds'
import { useDeclickAb } from './useDeclickAb'

// jsdom's HTMLMediaElement has no playback: play() rejects, currentTime never advances,
// paused never flips. Stubbed to the parts the hook actually drives, so the frame loop
// can be observed doing (or not doing) its work.
let sinkGate: Promise<void> = Promise.resolve()

class FakeAudio {
  paused = true
  volume = 1
  currentTime = 0
  duration = 100
  setSinkId = vi.fn((_id: string) => sinkGate)
  ontimeupdate: (() => void) | null = null
  onended: (() => void) | null = null
  onloadedmetadata: (() => void) | null = null
  onerror: (() => void) | null = null
  play = vi.fn(async () => {
    this.paused = false
  })
  pause = vi.fn(() => {
    this.paused = true
  })
  load = vi.fn(() => {
    if (this.currentTime === 0) return
    this.currentTime = 0
    this.ontimeupdate?.()
  })
  removeAttribute = vi.fn((name: string) => {
    if (name === 'src') this.src = ''
  })
  constructor(public src: string) {
    created.push(this)
  }
}

let created: FakeAudio[] = []
let rafCalls = 0
let rafQueue: FrameRequestCallback[] = []

beforeEach(() => {
  created = []
  rafCalls = 0
  rafQueue = []
  vi.stubGlobal('Audio', FakeAudio)
  // Frames are pumped by hand: the loop re-arms itself, so running the queue once per
  // pump is what keeps a runaway loop from hanging the test.
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafCalls++
    rafQueue.push(cb)
    return rafCalls
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
})

afterEach(() => {
  sinkGate = Promise.resolve()
  resetAudioOutput()
  vi.unstubAllGlobals()
})

function pumpFrames(n: number): void {
  for (let i = 0; i < n; i++) {
    const queued = rafQueue
    rafQueue = []
    for (const cb of queued) cb(0)
  }
}

describe('useDeclickAb', () => {
  it('keeps both legs silent when paused while their switch to the chosen device is on the way', async () => {
    let land: () => void = () => {}
    sinkGate = new Promise((r) => (land = r))
    setAudioOutput('dev-1')
    const { result } = renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    act(() => result.current.play())
    act(() => result.current.pause())
    await act(async () => land())
    for (const a of created) expect(a.play).not.toHaveBeenCalled()
    expect(result.current.playing).toBe(false)
  })

  it('plays both legs through the chosen output device and lets them go when closed', () => {
    setAudioOutput('dev-1')
    const { unmount } = renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    expect(created).toHaveLength(2)
    for (const a of created) expect(a.setSinkId).toHaveBeenCalledWith('dev-1')
    unmount()
    setAudioOutput('dev-2')
    for (const a of created) expect(a.setSinkId).not.toHaveBeenCalledWith('dev-2')
  })

  // The pair's silent leg is re-pinned to the audible one every frame, which is right
  // while the comparison is rolling and pure waste while it is not. The loop used to
  // re-arm itself before the paused check, so it ran at 60fps for as long as the
  // section stayed open — keeping the compositor awake and the renderer off idle for a
  // preview nobody is listening to.
  it('runs no frame loop while the pair is paused', () => {
    renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    act(() => {
      for (const a of created) a.onloadedmetadata?.()
    })
    const afterMount = rafCalls

    pumpFrames(5)

    expect(rafCalls).toBe(afterMount)
  })

  // And the pinning still has to happen while it is: a silent leg that drifts turns the
  // A/B into a comparison of two different instants, which is the one thing this
  // feature cannot get wrong.
  // The original is the DJ's own file: rewritten in place to another sample format while the
  // pair plays (an Update in another window), its next range is refused and that leg dies.
  // The button must not go on showing the pair playing over a dead leg.
  it.each([
    ['original', 0],
    ['repaired', 1],
  ])('comes to rest when the %s leg fails', async (_leg, index) => {
    const { result } = renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    act(() => {
      for (const a of created) a.onloadedmetadata?.()
    })
    await act(async () => {
      result.current.play()
    })
    expect(result.current.playing).toBe(true)

    act(() => created[index].onerror?.())

    expect(result.current.playing).toBe(false)
    expect(created[0].paused).toBe(true)
    expect(created[1].paused).toBe(true)
  })

  it('pins the silent leg to the audible one while playing', async () => {
    const { result } = renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    act(() => {
      for (const a of created) a.onloadedmetadata?.()
    })
    await act(async () => {
      result.current.play()
    })
    const [original, repaired] = created
    // The audible leg (repaired, by default) moves; the silent one lags well past the
    // drift tolerance.
    repaired.currentTime = 10
    original.currentTime = 9

    pumpFrames(1)

    expect(original.currentTime).toBe(10)
  })

  it('stops the frame loop again once the pair is paused', async () => {
    const { result } = renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    act(() => {
      for (const a of created) a.onloadedmetadata?.()
    })
    await act(async () => {
      result.current.play()
    })
    pumpFrames(2)
    act(() => {
      result.current.pause()
    })
    const afterPause = rafCalls

    pumpFrames(5)

    expect(rafCalls).toBe(afterPause)
  })

  // The original leg keeps the file open for as long as the section is, playing or not,
  // and on Windows that open stream refused a conversion's rename as "in use" by Surco.
  it('lets go of the original when that file is released for a conversion', async () => {
    const { result } = renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    act(() => {
      for (const a of created) a.onloadedmetadata?.()
    })
    await act(async () => {
      result.current.play()
    })
    const [original] = created
    act(() => {
      expect(stopAuditionsOf('/music/a.wav')).toBe(true)
    })
    expect(original.paused).toBe(true)
    expect(original.removeAttribute).toHaveBeenCalledWith('src')
    expect(original.load).toHaveBeenCalled()
    expect(result.current.playing).toBe(false)
  })

  // A conversion that leaves the file where it was keeps the same paths, so nothing would
  // rebuild the pair and its play button did nothing until the section was reopened.
  it('reloads both legs on the next play after a release, from where the cursor was', async () => {
    const { result } = renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    act(() => {
      for (const a of created) a.onloadedmetadata?.()
    })
    act(() => result.current.seek(30))
    act(() => {
      stopAuditionsOf('/music/a.wav')
    })
    expect(result.current.ready).toBe(true)
    expect(result.current.at).toBe(30)
    const [original, repaired] = created
    await act(async () => {
      result.current.play()
    })
    expect(original.src).toContain('a.wav')
    expect(repaired.src).toContain('repaired.wav')
    act(() => {
      for (const a of created) a.onloadedmetadata?.()
    })
    expect([original.currentTime, repaired.currentTime]).toEqual([30, 30])
    expect(repaired.play).toHaveBeenCalled()
    expect(result.current.playing).toBe(true)
  })

  // A leg that failed (the original rewritten to another format while the pair played) stayed
  // dead: the pair kept "ready", and the next Play started the live leg alone against nothing.
  it.each([0, 1])('reloads both legs on the next play after leg %i failed', async (failing) => {
    const { result } = renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    act(() => {
      for (const a of created) a.onloadedmetadata?.()
    })
    await act(async () => {
      result.current.play()
    })
    const [original, repaired] = created
    act(() => created[failing].onerror?.())
    expect(result.current.playing).toBe(false)
    for (const leg of [original, repaired]) expect(leg.removeAttribute).toHaveBeenCalledWith('src')
    await act(async () => {
      result.current.play()
    })
    expect(original.src).toContain('a.wav')
    expect(repaired.src).toContain('repaired.wav')
  })

  // A file that never loads must not leave the transport waiting for it.
  it('stops loading and says so when a leg fails, until the next play', async () => {
    const { result } = renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    expect(result.current.loading).toBe(true)
    act(() => created[0].onerror?.())
    expect(result.current.loading).toBe(false)
    expect(result.current.failed).toBe(true)
    await act(async () => result.current.play())
    expect(result.current.loading).toBe(true)
    expect(result.current.failed).toBe(false)
  })

  it('stops loading, with no failure, when a conversion takes the file meanwhile', () => {
    const { result } = renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    act(() => {
      stopAuditionsOf('/music/a.wav')
    })
    expect(result.current.loading).toBe(false)
    expect(result.current.failed).toBe(false)
  })

  it('lets go of both legs when nothing is repaired and both play the original', () => {
    renderHook(() => useDeclickAb('/music/a.wav', '/music/a.wav'))
    act(() => {
      expect(stopAuditionsOf('/music/a.wav')).toBe(true)
    })
    for (const leg of created) expect(leg.removeAttribute).toHaveBeenCalledWith('src')
  })

  it('keeps the pair when another file is released', () => {
    renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    act(() => {
      expect(stopAuditionsOf('/music/other.wav')).toBe(false)
    })
    expect(created[0].removeAttribute).not.toHaveBeenCalled()
  })

  it('holds the original no longer once the section closes', () => {
    const { unmount } = renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    unmount()
    expect(stopAuditionsOf('/music/a.wav')).toBe(false)
  })

  // Pausing leaves the surco:// stream open, and with the hold gone a later conversion of
  // the file had nothing to stop it through on Windows.
  it('lets go of both legs when the section closes', () => {
    const { unmount } = renderHook(() => useDeclickAb('/music/a.wav', '/tmp/repaired.wav'))
    unmount()
    for (const leg of created) {
      expect(leg.removeAttribute).toHaveBeenCalledWith('src')
      expect(leg.load).toHaveBeenCalled()
    }
  })

  it('starts the render of another preset where the cursor was', () => {
    const { result, rerender } = renderHook(
      ({ repaired }) => useDeclickAb('/music/a.wav', repaired),
      { initialProps: { repaired: '/tmp/gentle.wav' } },
    )
    act(() => {
      for (const a of created) a.onloadedmetadata?.()
    })
    act(() => result.current.seek(30))
    rerender({ repaired: '/tmp/strong.wav' })
    act(() => {
      for (const a of created.slice(2)) a.onloadedmetadata?.()
    })
    expect(created.slice(2).map((a) => a.currentTime)).toEqual([30, 30])
  })
})
