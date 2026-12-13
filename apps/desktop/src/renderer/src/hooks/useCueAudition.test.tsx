// @vitest-environment jsdom
import { act, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CuePlayButton } from '../components/CueDeck'
import { resetAudioOutput, setAudioOutput } from '../lib/audioOutput'
import { stopAuditionsOf } from '../lib/auditionHolds'
import { EPISODE_MOVED_ON_SECONDS, MAX_ERROR_RELOADS } from '../lib/errorReloads'
import { type CueAudition, PLAY_SPINNER_DELAY_MS, useCueAudition } from './useCueAudition'

// The code Chromium gives an element whose range request was refused.
const MEDIA_ERR_NETWORK = 2

const play = vi.fn<() => Promise<void>>()
let sinkGate: Promise<void> = Promise.resolve()

const audios: FakeAudio[] = []
const frames: FrameRequestCallback[] = []

class FakeAudio {
  src: string
  onloadedmetadata: (() => void) | null = null
  onended: (() => void) | null = null
  currentTime = 0
  preload = ''
  setSinkId = vi.fn((_id: string) => sinkGate)
  play = play
  pause = vi.fn<() => void>()
  load = vi.fn<() => void>()
  removeAttribute = vi.fn<(name: string) => void>()
  onerror: (() => void) | null = null
  onplaying: (() => void) | null = null
  onwaiting: (() => void) | null = null
  seeking = false
  paused = false
  error: { code: number } | null = null
  onseeking: (() => void) | null = null
  onseeked: (() => void) | null = null
  ontimeupdate: (() => void) | null = null
  constructor(src: string) {
    this.src = src
    audios.push(this)
  }
}

beforeEach(() => {
  play.mockReset().mockResolvedValue(undefined)

  audios.length = 0
  frames.length = 0
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
})

afterEach(() => {
  resetAudioOutput()
  sinkGate = Promise.resolve()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const nextFrame = () =>
  act(() => {
    for (const frame of frames.splice(0)) frame(0)
  })

async function started(onPosition = vi.fn<(ms: number) => void>()) {
  const hook = renderHook(
    (props: { path: string; active: boolean }) =>
      useCueAudition(props.path, props.active, onPosition),
    { initialProps: { path: '/m/g.wav', active: true } },
  )
  act(() => hook.result.current.toggle(64000))
  await act(async () => {
    audios[0].onloadedmetadata?.()
  })
  return { hook, onPosition }
}

describe('useCueAudition', () => {
  it('stays silent when paused while its switch to the chosen device is still on the way', async () => {
    let land: () => void = () => {}
    sinkGate = new Promise((r) => (land = r))
    setAudioOutput('dev-1')
    const { hook } = await started()
    act(() => hook.result.current.pause())
    await act(async () => land())
    expect(play).not.toHaveBeenCalled()
  })

  it('plays through the chosen output device and lets the element go once it stops', async () => {
    setAudioOutput('dev-1')
    const { hook } = await started()
    expect(audios[0].setSinkId).toHaveBeenCalledWith('dev-1')
    act(() => {
      expect(stopAuditionsOf('/m/g.wav')).toBe(true)
    })
    setAudioOutput('dev-2')
    expect(audios[0].setSinkId).not.toHaveBeenCalledWith('dev-2')
    expect(hook.result.current.playing).toBe(false)
  })

  // On Windows the audition's stream holds the file open and a conversion's rename over it
  // failed blaming "another program", which was Surco. Releasing the file for the job
  // has to silence the audition and let go of its stream.
  it('stops when the file it plays is released for a conversion', async () => {
    const { hook } = await started()
    act(() => {
      expect(stopAuditionsOf('/m/g.wav')).toBe(true)
    })
    expect(audios[0].pause).toHaveBeenCalled()
    expect(audios[0].removeAttribute).toHaveBeenCalledWith('src')
    expect(audios[0].load).toHaveBeenCalled()
    expect(hook.result.current.playing).toBe(false)
  })

  it('keeps playing when another file is released', async () => {
    const { hook } = await started()
    act(() => {
      expect(stopAuditionsOf('/m/other.wav')).toBe(false)
    })
    expect(audios[0].pause).not.toHaveBeenCalled()
    expect(hook.result.current.playing).toBe(true)
  })

  it('is no longer held once it stopped', async () => {
    const { hook } = await started()
    act(() => hook.result.current.stop())
    expect(stopAuditionsOf('/m/g.wav')).toBe(false)
  })

  it('plays the track from the playhead and pauses the floating player so two never sound', async () => {
    const shared = document.body.appendChild(document.createElement('audio'))
    const pauseShared = vi.fn()
    shared.pause = pauseShared
    const { hook } = await started()
    expect(audios[0].src).toContain('g.wav')
    expect(audios[0].currentTime).toBe(64)
    expect(play).toHaveBeenCalled()
    expect(pauseShared).toHaveBeenCalled()
    expect(hook.result.current.playing).toBe(true)
  })

  it('moves the playhead with the sound on every frame so the wave follows without jumps', async () => {
    const { onPosition } = await started()
    audios[0].currentTime = 64.5
    nextFrame()
    expect(onPosition).toHaveBeenLastCalledWith(64500)
    audios[0].currentTime = 64.75
    nextFrame()
    expect(onPosition).toHaveBeenLastCalledWith(64750)
  })

  // The element's time moves in steps of its audio callbacks: drawn as read, the wave moved 11
  // to 23 ms in a 16.7 ms frame (measured) and shuddered.
  it('moves the playhead evenly from frame to frame while the element`s time steps unevenly', async () => {
    const { onPosition } = await started()
    const frame = 1000 / 60
    for (let i = 1; i <= 120; i++) {
      const at = i * frame
      audios[0].currentTime = 64 + (Math.floor(at / 23.2) * 23.2) / 1000
      act(() => {
        for (const f of frames.splice(0)) f(at)
      })
    }
    const shown = onPosition.mock.calls.slice(-60).map(([ms]) => ms)
    for (let i = 1; i < shown.length; i++)
      expect(Math.abs(shown[i] - shown[i - 1] - frame)).toBeLessThan(2)
  })

  it('lands on a jump made while it plays at once, not gliding there', async () => {
    const { hook, onPosition } = await started()
    act(() => {
      for (const f of frames.splice(0)) f(0)
    })
    act(() => hook.result.current.seek(64080))
    act(() => {
      for (const f of frames.splice(0)) f(1000 / 60)
    })
    expect(onPosition).toHaveBeenLastCalledWith(64080)
  })

  // Paused, the playhead is where PLAY starts again and where a cue is placed: it has to be
  // where the sound stopped, not where the drawing had carried it.
  it('leaves the playhead where the sound stopped when it pauses', async () => {
    const { hook, onPosition } = await started()
    const frame = 1000 / 60
    for (let i = 1; i <= 30; i++) {
      audios[0].currentTime = 64.4
      act(() => {
        for (const f of frames.splice(0)) f(i * frame)
      })
    }
    act(() => hook.result.current.pause())
    expect(onPosition.mock.lastCall?.[0]).toBeCloseTo(64400, 6)
  })

  it('keeps sounding from the new point when the playhead jumps while it plays', async () => {
    const { hook } = await started()
    act(() => hook.result.current.seek(96000))
    expect(audios[0].currentTime).toBe(96)
    expect(audios).toHaveLength(1)
  })

  it('stops on a second toggle and stops following', async () => {
    const { hook, onPosition } = await started()
    act(() => hook.result.current.toggle(0))
    expect(audios[0].pause).toHaveBeenCalled()
    expect(hook.result.current.playing).toBe(false)
    onPosition.mockClear()
    nextFrame()
    expect(onPosition).not.toHaveBeenCalled()
  })

  // From a NAS every Play reopened the file over the network: 10 to 460 ms of silence after
  // the press, over 3 s the first time. A pause keeps what was loaded, so Play sounds at once.
  it('sounds again at once after a pause, from the loaded track, without opening the file again', async () => {
    const { hook } = await started()
    act(() => hook.result.current.toggle(0))
    play.mockClear()
    act(() => hook.result.current.toggle(30000))
    expect(audios).toHaveLength(1)
    expect(audios[0].currentTime).toBe(30)
    expect(play).toHaveBeenCalled()
    expect(hook.result.current.playing).toBe(true)
  })

  it('starts loading the track when the editor opens, so the first Play does not wait for the file', () => {
    renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
    expect(audios).toHaveLength(1)
    expect(audios[0].src).toContain('g.wav')
    expect(audios[0].preload).toBe('auto')
    expect(play).not.toHaveBeenCalled()
  })

  it('loads nothing while the editor is closed', () => {
    renderHook(() => useCueAudition('/m/g.wav', false, vi.fn()))
    expect(audios).toHaveLength(0)
  })

  // Windows refuses to rename over a file still open, so a paused track must still let go
  // of its stream when a conversion asks for it.
  it('releases a paused track when a conversion asks for its file', async () => {
    const { hook } = await started()
    act(() => hook.result.current.toggle(0))
    act(() => {
      expect(stopAuditionsOf('/m/g.wav')).toBe(true)
    })
    expect(audios[0].removeAttribute).toHaveBeenCalledWith('src')
    expect(audios[0].load).toHaveBeenCalled()
  })

  it('keeps the track loaded when it reaches the end, ready to play again', async () => {
    const { hook } = await started()
    act(() => audios[0].onended?.())
    expect(hook.result.current.playing).toBe(false)
    expect(audios[0].removeAttribute).not.toHaveBeenCalled()
  })

  it('stops when the editor is no longer maximized', async () => {
    const { hook } = await started()
    hook.rerender({ path: '/m/g.wav', active: false })
    expect(audios[0].pause).toHaveBeenCalled()
    expect(hook.result.current.playing).toBe(false)
  })

  it('stops on another track', async () => {
    const { hook } = await started()
    hook.rerender({ path: '/m/other.wav', active: true })
    expect(audios[0].pause).toHaveBeenCalled()
  })

  it('stops when the section goes away', async () => {
    const { hook } = await started()
    hook.unmount()
    expect(audios[0].pause).toHaveBeenCalled()
  })

  it('releases the file of the element it stops so a conversion can replace it', async () => {
    const { hook } = await started()
    act(() => hook.result.current.stop())
    expect(audios[0].pause).toHaveBeenCalled()
    expect(audios[0].removeAttribute).toHaveBeenCalledWith('src')
    expect(audios[0].load).toHaveBeenCalled()
    expect(audios[0].onloadedmetadata).toBeNull()
    expect(audios[0].onended).toBeNull()
  })

  it('never sounds an element that was stopped before its metadata arrived', () => {
    const hook = renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
    act(() => hook.result.current.toggle(64000))
    const old = audios[0]
    const late = old.onloadedmetadata
    act(() => hook.result.current.stop())
    late?.()
    expect(play).not.toHaveBeenCalled()
    expect(old.currentTime).toBe(0)
  })

  it('stays stopped when the browser refuses to play', async () => {
    play.mockRejectedValue(new Error('NotAllowed'))
    const { hook } = await started()
    expect(hook.result.current.playing).toBe(false)
  })

  // A second press while the track is still coming cancels it, and the element's pause()
  // rejects the pending play() with AbortError. That is the DJ's own cancel, not a failure:
  // dropping the element would throw away what was already downloaded (seconds from a NAS),
  // and the next Play would start the download over.
  it('keeps the loaded element when a press cancels a play still pending', async () => {
    let rejectPending: (e: Error) => void = () => {}
    play.mockReturnValueOnce(new Promise<void>((_, reject) => (rejectPending = reject)))
    const { hook } = await started()
    act(() => hook.result.current.toggle(0))
    await act(async () => rejectPending(new DOMException('interrupted by pause', 'AbortError')))
    expect(audios[0].removeAttribute).not.toHaveBeenCalled()
    act(() => hook.result.current.toggle(30000))
    expect(audios).toHaveLength(1)
    expect(play).toHaveBeenCalledTimes(2)
    expect(hook.result.current.playing).toBe(true)
  })

  // Something other than this hook (a media key, the system's media controls) can pause the
  // element while its play() is pending; the play then rejects with AbortError while the hook
  // still wants sound. Left alone, Play would wait for a sound that never comes.
  it('comes to rest paused when something else paused the element during a pending play', async () => {
    let rejectPending: (e: Error) => void = () => {}
    play.mockReturnValueOnce(new Promise<void>((_, reject) => (rejectPending = reject)))
    const { hook } = await started()
    audios[0].paused = true
    await act(async () => rejectPending(new DOMException('interrupted by pause', 'AbortError')))
    expect(hook.result.current.playing).toBe(false)
    expect(hook.result.current.loading).toBe(false)
    expect(audios[0].removeAttribute).not.toHaveBeenCalled()
  })

  // A newer play() supersedes the pending one with the same AbortError: that one is still
  // on its way, so the hook keeps waiting for it.
  it('keeps waiting when a newer play is still in flight after an AbortError', async () => {
    let rejectFirst: (e: Error) => void = () => {}
    play.mockReturnValueOnce(new Promise<void>((_, reject) => (rejectFirst = reject)))
    play.mockReturnValueOnce(new Promise<void>(() => {}))
    const { hook } = await started()
    act(() => hook.result.current.toggle(0))
    act(() => hook.result.current.toggle(1000))
    audios[0].paused = true
    await act(async () => rejectFirst(new DOMException('interrupted by a new play', 'AbortError')))
    expect(hook.result.current.playing).toBe(true)
  })

  it('keeps the element when an AbortError lands while sound is still wanted', async () => {
    let rejectPending: (e: Error) => void = () => {}
    play.mockReturnValueOnce(new Promise<void>((_, reject) => (rejectPending = reject)))
    const { hook } = await started()
    await act(async () =>
      rejectPending(new DOMException('interrupted by a new load', 'AbortError')),
    )
    expect(audios[0].removeAttribute).not.toHaveBeenCalled()
    expect(hook.result.current.playing).toBe(true)
  })

  it('ignores a late refusal from an element that was already replaced', async () => {
    let rejectOld: (e: Error) => void = () => {}
    play.mockReturnValueOnce(new Promise<void>((_, reject) => (rejectOld = reject)))
    const { hook } = await started()
    act(() => hook.result.current.stop())
    act(() => hook.result.current.toggle(1000))
    await act(async () => {
      audios[1].onloadedmetadata?.()
    })
    await act(async () => rejectOld(new Error('late')))
    expect(hook.result.current.playing).toBe(true)
    expect(audios[1].pause).not.toHaveBeenCalled()
  })

  it('stops when the element fails to load', async () => {
    const { hook } = await started()
    act(() => audios[0].onerror?.())
    expect(hook.result.current.playing).toBe(false)
  })

  // Saving cues or a tag into the track closes the stream the editor was reading (Windows
  // refuses to rewrite a file Surco holds open). An element that failed for it must not
  // leave Play dead: the next press loads the rewritten file afresh.
  it('plays a fresh element of the same track after the old one failed', async () => {
    const { hook } = await started()
    act(() => audios[0].onerror?.())
    act(() => hook.result.current.toggle(30000))
    expect(audios).toHaveLength(2)
    expect(audios[1].src).toContain('g.wav')
    await act(async () => {
      audios[1].onloadedmetadata?.()
    })
    expect(audios[1].currentTime).toBe(30)
    expect(hook.result.current.playing).toBe(true)
  })

  // A WAV or AIFF rewritten at the same path while it sounds, so that what the element
  // decodes changed, has its next range refused: the element errors with a network error
  // instead of decoding the new bytes with the old header. The editor reloads it once, from
  // where it was, and the DJ keeps listening to the rewritten file. A second failure before
  // it sounds again is a real one: it stops there.
  it('reloads a sounding track once where it was when a range is refused, then stops on a second failure', async () => {
    const { hook } = await started()
    act(() => audios[0].onplaying?.())
    audios[0].currentTime = 42
    audios[0].error = { code: MEDIA_ERR_NETWORK }
    act(() => audios[0].onerror?.())
    expect(audios).toHaveLength(2)
    expect(audios[1].src).toContain('g.wav')
    expect(hook.result.current.playing).toBe(true)
    await act(async () => {
      audios[1].onloadedmetadata?.()
    })
    expect(audios[1].currentTime).toBe(42)
    audios[1].error = { code: MEDIA_ERR_NETWORK }
    act(() => audios[1].onerror?.())
    expect(audios).toHaveLength(2)
    expect(hook.result.current.playing).toBe(false)
  })

  // A FLAC whose tags were rewritten in place while it sounded fails its next read with a
  // decode error, and so does a stream Windows cut for a save: neither is damage, and one
  // reload from where it was plays on. A damaged rip, or a file deleted or moved away, fails
  // that reload too, and the editor comes to rest on Play.
  it('reloads a sounding track once on any error, and rests if the reload fails', async () => {
    const { hook } = await started()
    act(() => audios[0].onplaying?.())
    audios[0].currentTime = 61
    audios[0].error = { code: 3 }
    act(() => audios[0].onerror?.())
    expect(audios).toHaveLength(2)
    expect(hook.result.current.playing).toBe(true)
    await act(async () => {
      audios[1].onloadedmetadata?.()
    })
    expect(audios[1].currentTime).toBe(61)
    audios[1].error = { code: 4 }
    act(() => audios[1].onerror?.())
    expect(audios).toHaveLength(2)
    expect(hook.result.current.playing).toBe(false)
    expect(hook.result.current.loading).toBe(false)
  })

  it('rests on Play when an element fails while paused', async () => {
    const { hook } = await started()
    act(() => audios[0].onplaying?.())
    act(() => hook.result.current.toggle(0))
    audios[0].error = { code: 3 }
    act(() => audios[0].onerror?.())
    expect(audios).toHaveLength(1)
    expect(hook.result.current.playing).toBe(false)
  })

  it('reloads again once the reloaded element has played on past where it failed', async () => {
    const { hook } = await started()
    act(() => audios[0].onplaying?.())
    audios[0].error = { code: MEDIA_ERR_NETWORK }
    act(() => audios[0].onerror?.())
    await act(async () => {
      audios[1].onloadedmetadata?.()
    })
    act(() => audios[1].onplaying?.())
    audios[1].currentTime = 64 + EPISODE_MOVED_ON_SECONDS
    act(() => audios[1].ontimeupdate?.())
    audios[1].error = { code: MEDIA_ERR_NETWORK }
    act(() => audios[1].onerror?.())
    expect(audios).toHaveLength(3)
    expect(hook.result.current.playing).toBe(true)
  })

  // Fails the newest element, then lets the reloaded one (if any) load and sound at `at`.
  async function failThenSound(at: number, code = 3) {
    const failing = audios[audios.length - 1]
    failing.error = { code }
    act(() => failing.onerror?.())
    const next = audios[audios.length - 1]
    if (next === failing) return
    await act(async () => {
      next.onloadedmetadata?.()
    })
    next.currentTime = at
    act(() => next.onplaying?.())
    act(() => next.ontimeupdate?.())
  }

  // Chromium reads ahead, so an element reloaded just before a damaged spot sounds for an
  // instant and fails again at nearly the same place. Measured in the app: about 4,500 new
  // elements in 9 s, until the DJ pressed Pause. That instant of sound is no recovery: the
  // editor reloads once and then rests on Play.
  it('reloads once and then rests, however often a reloaded track sounds for an instant and fails again', async () => {
    const { hook } = await started()
    act(() => audios[0].onplaying?.())
    audios[0].currentTime = 59
    for (let i = 0; i < 50; i++) await failThenSound(59 + i * 0.01)
    expect(audios).toHaveLength(2)
    expect(hook.result.current.playing).toBe(false)
    expect(hook.result.current.loading).toBe(false)
  })

  // The answer at the same URL came from Chromium's cache of the old file's blocks, the very
  // bytes that had just failed, so the reload must fetch the file again.
  it('reloads under a URL the element has not fetched before', async () => {
    await started()
    act(() => audios[0].onplaying?.())
    audios[0].error = { code: 3 }
    act(() => audios[0].onerror?.())
    expect(audios[1].src).not.toBe(audios[0].src)
    expect(audios[1].src).toContain('g.wav')
  })

  // A backstop under the episode rule: even failures far apart along the track, each one an
  // episode of its own, reload it only a bounded number of times before it rests.
  it('rests after a few reloads in a short while, wherever along the track they fail', async () => {
    const { hook } = await started()
    act(() => audios[0].onplaying?.())
    for (let i = 0; i < 50; i++) await failThenSound(70 + i * (EPISODE_MOVED_ON_SECONDS + 1))
    expect(audios).toHaveLength(1 + MAX_ERROR_RELOADS)
    expect(hook.result.current.playing).toBe(false)
  })

  // A Play the DJ presses after the editor came to rest is a new try: a failure of what it
  // loads is reloaded again, instead of the track staying locked on its last failure.
  it('reloads again after the DJ plays a track that had come to rest', async () => {
    const { hook } = await started()
    act(() => audios[0].onplaying?.())
    await failThenSound(64)
    await failThenSound(64)
    expect(hook.result.current.playing).toBe(false)
    act(() => hook.result.current.toggle(64000))
    await act(async () => {
      audios[2].onloadedmetadata?.()
    })
    act(() => audios[2].onplaying?.())
    await failThenSound(64)
    expect(audios).toHaveLength(4)
    expect(hook.result.current.playing).toBe(true)
  })

  it('gives a track the DJ plays again its full allowance of reloads', async () => {
    const { hook } = await started()
    act(() => audios[0].onplaying?.())
    for (let i = 0; i <= MAX_ERROR_RELOADS; i++)
      await failThenSound(70 + i * (EPISODE_MOVED_ON_SECONDS + 1))
    const before = audios.length
    act(() => hook.result.current.toggle(64000))
    await act(async () => {
      audios[before].onloadedmetadata?.()
    })
    act(() => audios[before].onplaying?.())
    await failThenSound(64)
    expect(audios).toHaveLength(before + 2)
  })

  it('honours a jump asked before the metadata arrived', () => {
    const hook = renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
    act(() => hook.result.current.toggle(64000))
    act(() => hook.result.current.seek(96000))
    act(() => audios[0].onloadedmetadata?.())
    expect(audios[0].currentTime).toBe(96)
  })

  // From a NAS the first sound can take seconds after Play. Showing Pause meanwhile told the
  // DJ it was playing while nothing sounded. `loading` says "show the spinner now": a wait
  // for sound reaches it only once it has outlasted the delay, so a local file, which sounds
  // in a few ms, never shows it. Only the element itself knows when sound has really started.
  describe('loading until the track sounds', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })
    const wait = (ms: number) =>
      act(() => {
        vi.advanceTimersByTime(ms)
      })

    it('is loading once a Play has gone a delay without sound, until the element plays', async () => {
      const hook = renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
      act(() => hook.result.current.toggle(64000))
      await act(async () => {
        audios[0].onloadedmetadata?.()
      })
      wait(PLAY_SPINNER_DELAY_MS - 1)
      expect(hook.result.current.loading).toBe(false)
      wait(1)
      expect(hook.result.current.loading).toBe(true)
      act(() => audios[0].onplaying?.())
      expect(hook.result.current.loading).toBe(false)
      expect(hook.result.current.playing).toBe(true)
    })

    // The element can report it is waiting for data while a Play still waits for its first
    // sound: that is the same wait, and the spinner still comes one delay after the press.
    it('counts the delay from the press when the element reports waiting before any sound', async () => {
      const hook = renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
      act(() => hook.result.current.toggle(64000))
      wait(100)
      act(() => audios[0].onwaiting?.())
      wait(PLAY_SPINNER_DELAY_MS - 100)
      expect(hook.result.current.loading).toBe(true)
    })

    it('never shows loading for a Play that sounds within the delay', async () => {
      const { hook } = await started()
      wait(10)
      act(() => audios[0].onplaying?.())
      wait(1000)
      expect(hook.result.current.loading).toBe(false)
    })

    it('is loading once the sounding track has stalled for a delay', async () => {
      const { hook } = await started()
      act(() => audios[0].onplaying?.())
      act(() => audios[0].onwaiting?.())
      wait(PLAY_SPINNER_DELAY_MS)
      expect(hook.result.current.loading).toBe(true)
      act(() => audios[0].onplaying?.())
      expect(hook.result.current.loading).toBe(false)
    })

    it('stops loading on a pause, and a wait the pause cut short never shows', () => {
      const hook = renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
      act(() => hook.result.current.toggle(64000))
      wait(PLAY_SPINNER_DELAY_MS)
      expect(hook.result.current.loading).toBe(true)
      act(() => hook.result.current.toggle(0))
      expect(hook.result.current.loading).toBe(false)
      act(() => hook.result.current.toggle(0))
      act(() => hook.result.current.toggle(0))
      wait(PLAY_SPINNER_DELAY_MS * 2)
      expect(hook.result.current.loading).toBe(false)
      expect(hook.result.current.playing).toBe(false)
    })

    it('stops loading on stop', () => {
      const hook = renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
      act(() => hook.result.current.toggle(64000))
      wait(PLAY_SPINNER_DELAY_MS)
      act(() => hook.result.current.stop())
      expect(hook.result.current.loading).toBe(false)
    })

    it('stops loading when the element fails', () => {
      const hook = renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
      act(() => hook.result.current.toggle(64000))
      wait(PLAY_SPINNER_DELAY_MS)
      act(() => audios[0].onerror?.())
      expect(hook.result.current.loading).toBe(false)
    })

    // A seek while sounding into a part of a NAS file not loaded yet: Pause in silence for
    // the whole seek, unless it shows once the seek has outlasted the delay.
    it('is loading once a seek of the sounding track has gone a delay without landing', async () => {
      const { hook } = await started()
      act(() => audios[0].onplaying?.())
      act(() => hook.result.current.seek(200000))
      audios[0].seeking = true
      act(() => audios[0].onseeking?.())
      act(() => audios[0].onwaiting?.())
      wait(PLAY_SPINNER_DELAY_MS - 1)
      expect(hook.result.current.loading).toBe(false)
      wait(1)
      expect(hook.result.current.loading).toBe(true)
      audios[0].seeking = false
      act(() => audios[0].onseeked?.())
      expect(hook.result.current.loading).toBe(false)
    })

    // Scrubbing the wave seeks every frame, each overtaking the last before it lands, and
    // Chromium never says the overtaken ones landed: only the last seek's own wait counts.
    it('stays not loading through a chain of seeks while the track sounds', async () => {
      const { hook } = await started()
      act(() => audios[0].onplaying?.())
      for (let i = 0; i < 40; i++) {
        act(() => hook.result.current.seek(10000 + i * 500))
        audios[0].seeking = true
        act(() => audios[0].onseeking?.())
        act(() => audios[0].onwaiting?.())
        wait(30)
        expect(hook.result.current.loading).toBe(false)
      }
      audios[0].seeking = false
      act(() => audios[0].onseeked?.())
      act(() => audios[0].onplaying?.())
      wait(1000)
      expect(hook.result.current.loading).toBe(false)
    })

    it('stays not loading through quick seeks that each land in a few ms', async () => {
      const { hook } = await started()
      act(() => audios[0].onplaying?.())
      for (let i = 0; i < 20; i++) {
        act(() => hook.result.current.seek(10000 + i * 500))
        audios[0].seeking = true
        act(() => audios[0].onseeking?.())
        act(() => audios[0].onwaiting?.())
        wait(5)
        audios[0].seeking = false
        act(() => audios[0].onseeked?.())
        wait(25)
        expect(hook.result.current.loading).toBe(false)
      }
      wait(1000)
      expect(hook.result.current.loading).toBe(false)
    })

    // A seek per frame that set state would render the whole cue section twice a frame
    // while scrubbing, for a spinner never shown.
    it('renders nothing for a chain of quick seeks', async () => {
      let renders = 0
      const hook = renderHook(() => {
        renders++
        return useCueAudition('/m/g.wav', true, vi.fn())
      })
      act(() => hook.result.current.toggle(64000))
      await act(async () => {
        audios[0].onloadedmetadata?.()
      })
      act(() => audios[0].onplaying?.())
      const before = renders
      for (let i = 0; i < 30; i++) {
        act(() => hook.result.current.seek(10000 + i * 500))
        audios[0].seeking = true
        act(() => audios[0].onseeking?.())
        act(() => audios[0].onwaiting?.())
        wait(8)
        audios[0].seeking = false
        act(() => audios[0].onseeked?.())
        wait(8)
      }
      expect(renders).toBe(before)
    })

    it('forgets a seek still in flight when sound starts', async () => {
      const { hook } = await started()
      act(() => audios[0].onplaying?.())
      act(() => hook.result.current.seek(200000))
      audios[0].seeking = true
      act(() => audios[0].onseeking?.())
      act(() => audios[0].onplaying?.())
      wait(PLAY_SPINNER_DELAY_MS * 2)
      expect(hook.result.current.loading).toBe(false)
    })

    // Play itself seeks the element to the playhead before it sounds; that seek landing says
    // nothing about sound, and the Play's own wait keeps running.
    it('keeps the wait of a Play whose own seek lands before any sound', async () => {
      const hook = renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
      act(() => hook.result.current.toggle(64000))
      await act(async () => {
        audios[0].onloadedmetadata?.()
      })
      audios[0].seeking = true
      act(() => audios[0].onseeking?.())
      audios[0].seeking = false
      act(() => audios[0].onseeked?.())
      wait(PLAY_SPINNER_DELAY_MS)
      expect(hook.result.current.loading).toBe(true)
    })

    it('ignores a stall while paused, since nobody asked for sound', async () => {
      const { hook } = await started()
      act(() => audios[0].onplaying?.())
      act(() => hook.result.current.toggle(0))
      act(() => audios[0].onwaiting?.())
      wait(PLAY_SPINNER_DELAY_MS * 2)
      expect(hook.result.current.loading).toBe(false)
    })
  })

  describe('on a file rekordbox times ahead of the editor', () => {
    const LEAD = 26

    async function ahead(onPosition = vi.fn<(ms: number) => void>()) {
      const hook = renderHook(() => useCueAudition('/m/lame.mp3', true, onPosition, LEAD))
      act(() => hook.result.current.toggle(64000))
      await act(async () => {
        audios[0].onloadedmetadata?.()
      })
      return { hook, onPosition }
    }

    it('starts the sound at the moment rekordbox calls the playhead, so the beat heard is the beat under it', async () => {
      await ahead()
      expect(audios[0].currentTime).toBeCloseTo(63.974, 6)
    })

    it('reports the playhead in rekordbox time, so a cue dropped while listening is written where it was heard', async () => {
      const { onPosition } = await ahead()
      audios[0].currentTime = 64.5
      nextFrame()
      expect(onPosition).toHaveBeenLastCalledWith(64526)
    })

    it('jumps to the rekordbox moment asked for', async () => {
      const { hook } = await ahead()
      act(() => hook.result.current.seek(96000))
      expect(audios[0].currentTime).toBeCloseTo(95.974, 6)
    })

    it('never seeks before the start of the file', async () => {
      const { hook } = await ahead()
      act(() => hook.result.current.seek(10))
      expect(audios[0].currentTime).toBe(0)
    })
  })

  // The cue editor's Play, hook and button together. The spinner waits one delay, the same
  // for a Play that has not sounded and for a seek that has not landed: two delays stacked
  // (one in the hook, one in the button) left the DJ in silence twice as long before any
  // sign that the track was coming.
  describe('the Play button over the hook', () => {
    function Deck({ expose }: { expose: (a: CueAudition) => void }) {
      const audition = useCueAudition('/m/g.wav', true, () => {})
      expose(audition)
      return (
        <CuePlayButton
          playing={audition.playing}
          loading={audition.loading}
          onClick={() => audition.toggle(64000)}
          className=""
        />
      )
    }

    async function sounding() {
      let audition: CueAudition | null = null
      render(<Deck expose={(a) => (audition = a)} />)
      act(() => screen.getByTestId('cues-play').click())
      await act(async () => {
        audios[0].onloadedmetadata?.()
      })
      act(() => audios[0].onplaying?.())
      return () => audition as unknown as CueAudition
    }

    const spinner = () => screen.queryByTestId('cues-play-spinner')

    it('shows the spinner one delay after a seek that has not landed', async () => {
      vi.useFakeTimers()
      try {
        const audition = await sounding()
        act(() => audition().seek(200000))
        audios[0].seeking = true
        act(() => audios[0].onseeking?.())
        act(() => {
          vi.advanceTimersByTime(PLAY_SPINNER_DELAY_MS - 1)
        })
        expect(spinner()).toBeNull()
        act(() => {
          vi.advanceTimersByTime(1)
        })
        expect(spinner()).not.toBeNull()
        audios[0].seeking = false
        act(() => audios[0].onseeked?.())
        expect(spinner()).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })

    it('shows the spinner one delay after a Play that has not sounded', () => {
      vi.useFakeTimers()
      try {
        render(<Deck expose={() => {}} />)
        act(() => screen.getByTestId('cues-play').click())
        act(() => {
          vi.advanceTimersByTime(PLAY_SPINNER_DELAY_MS - 1)
        })
        expect(spinner()).toBeNull()
        act(() => {
          vi.advanceTimersByTime(1)
        })
        expect(spinner()).not.toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })

    it('never shows the spinner while scrubbing a local file', async () => {
      vi.useFakeTimers()
      try {
        const audition = await sounding()
        for (let i = 0; i < 20; i++) {
          act(() => audition().seek(10000 + i * 500))
          audios[0].seeking = true
          act(() => audios[0].onseeking?.())
          act(() => audios[0].onwaiting?.())
          act(() => {
            vi.advanceTimersByTime(5)
          })
          audios[0].seeking = false
          act(() => audios[0].onseeked?.())
          act(() => {
            vi.advanceTimersByTime(25)
          })
          expect(spinner()).toBeNull()
        }
        act(() => {
          vi.advanceTimersByTime(1000)
        })
        expect(spinner()).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })
  })
})
