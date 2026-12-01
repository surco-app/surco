// @vitest-environment jsdom
import { act, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CuePlayButton, PLAY_SPINNER_DELAY_MS } from '../components/CueDeck'
import { stopAuditionsOf } from '../lib/auditionHolds'
import { type CueAudition, useCueAudition } from './useCueAudition'

const play = vi.fn<() => Promise<void>>()

const audios: FakeAudio[] = []
const frames: FrameRequestCallback[] = []

class FakeAudio {
  src: string
  onloadedmetadata: (() => void) | null = null
  onended: (() => void) | null = null
  currentTime = 0
  preload = ''
  play = play
  pause = vi.fn<() => void>()
  load = vi.fn<() => void>()
  removeAttribute = vi.fn<(name: string) => void>()
  onerror: (() => void) | null = null
  onplaying: (() => void) | null = null
  onwaiting: (() => void) | null = null
  seeking = false
  onseeking: (() => void) | null = null
  onseeked: (() => void) | null = null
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

  it('honours a jump asked before the metadata arrived', () => {
    const hook = renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
    act(() => hook.result.current.toggle(64000))
    act(() => hook.result.current.seek(96000))
    act(() => audios[0].onloadedmetadata?.())
    expect(audios[0].currentTime).toBe(96)
  })

  // From a NAS the first sound can take seconds after Play. Showing Pause meanwhile told the
  // DJ it was playing while nothing sounded; loading is what the button shows instead, and
  // only the element itself knows when sound has really started.
  describe('loading until the track sounds', () => {
    it('is loading from the press until the element starts playing', async () => {
      const hook = renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
      expect(hook.result.current.loading).toBe(false)
      act(() => hook.result.current.toggle(64000))
      expect(hook.result.current.loading).toBe(true)
      await act(async () => {
        audios[0].onloadedmetadata?.()
      })
      expect(hook.result.current.loading).toBe(true)
      act(() => audios[0].onplaying?.())
      expect(hook.result.current.loading).toBe(false)
      expect(hook.result.current.playing).toBe(true)
    })

    it('is loading again when the element stalls waiting for data mid-play', async () => {
      const { hook } = await started()
      act(() => audios[0].onplaying?.())
      act(() => audios[0].onwaiting?.())
      expect(hook.result.current.loading).toBe(true)
      act(() => audios[0].onplaying?.())
      expect(hook.result.current.loading).toBe(false)
    })

    it('stops loading on a pause, so a press that cancels never leaves a spinner behind', () => {
      const hook = renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
      act(() => hook.result.current.toggle(64000))
      act(() => hook.result.current.toggle(0))
      expect(hook.result.current.loading).toBe(false)
      expect(hook.result.current.playing).toBe(false)
    })

    it('stops loading on stop', () => {
      const hook = renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
      act(() => hook.result.current.toggle(64000))
      act(() => hook.result.current.stop())
      expect(hook.result.current.loading).toBe(false)
    })

    it('stops loading when the element fails', () => {
      const hook = renderHook(() => useCueAudition('/m/g.wav', true, vi.fn()))
      act(() => hook.result.current.toggle(64000))
      act(() => audios[0].onerror?.())
      expect(hook.result.current.loading).toBe(false)
    })

    // Scrubbing the wave while the track sounds sets currentTime again and again, and each
    // one makes the element wait for its new spot. On a local file each wait lasts a few
    // ms, but a chain of them ran past the spinner delay and Play turned into a spinner
    // under the DJ's hand while the music kept playing.
    it('stays not loading through a chain of seeks while the track sounds', async () => {
      vi.useFakeTimers()
      try {
        const { hook } = await started()
        act(() => audios[0].onplaying?.())
        for (let i = 0; i < 20; i++) {
          act(() => hook.result.current.seek(10000 + i * 500))
          audios[0].seeking = true
          act(() => audios[0].onwaiting?.())
          act(() => {
            vi.advanceTimersByTime(30)
          })
          expect(hook.result.current.loading).toBe(false)
        }
        audios[0].seeking = false
        act(() => audios[0].onplaying?.())
        expect(hook.result.current.loading).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })

    // A seek while sounding into a part of a NAS file not loaded yet waits for data with
    // seeking still true, which the wait above ignores: Play would show Pause in silence for
    // the whole seek. A seek still in flight after the spinner delay counts as loading.
    it('is loading while a seek of the sounding track is in flight', async () => {
      const { hook } = await started()
      act(() => audios[0].onplaying?.())
      act(() => hook.result.current.seek(200000))
      audios[0].seeking = true
      act(() => audios[0].onseeking?.())
      act(() => audios[0].onwaiting?.())
      expect(hook.result.current.loading).toBe(true)
      audios[0].seeking = false
      act(() => audios[0].onseeked?.())
      expect(hook.result.current.loading).toBe(false)
    })

    // On a local file every seek lands within a few ms: scrubbing chains them, and none of
    // them may turn Play into a spinner while the music keeps playing.
    it('stays not loading through quick seeks that each land in a few ms', async () => {
      vi.useFakeTimers()
      try {
        const { hook } = await started()
        act(() => audios[0].onplaying?.())
        for (let i = 0; i < 20; i++) {
          act(() => hook.result.current.seek(10000 + i * 500))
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
          expect(hook.result.current.loading).toBe(false)
        }
        act(() => {
          vi.advanceTimersByTime(1000)
        })
        expect(hook.result.current.loading).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })

    it.each([
      ['a pause', (h: { current: { toggle: (ms: number) => void } }) => h.current.toggle(0)],
      ['a stop', (h: { current: { stop: () => void } }) => h.current.stop()],
    ])('forgets a seek still in flight on %s', async (_name, end) => {
      vi.useFakeTimers()
      try {
        const { hook } = await started()
        act(() => audios[0].onplaying?.())
        act(() => hook.result.current.seek(200000))
        audios[0].seeking = true
        act(() => audios[0].onseeking?.())
        act(() => end(hook.result as never))
        act(() => {
          vi.advanceTimersByTime(PLAY_SPINNER_DELAY_MS * 2)
        })
        expect(hook.result.current.loading).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })

    // Play itself seeks the element to the playhead before it sounds. That seek landing says
    // nothing about sound: Play stays loading until the element really plays.
    it('stays loading when the seek Play made lands before any sound', async () => {
      const { hook } = await started()
      audios[0].seeking = true
      act(() => audios[0].onseeking?.())
      audios[0].seeking = false
      act(() => audios[0].onseeked?.())
      expect(hook.result.current.loading).toBe(true)
      act(() => audios[0].onplaying?.())
      expect(hook.result.current.loading).toBe(false)
    })

    it('forgets a seek still in flight when sound starts', async () => {
      vi.useFakeTimers()
      try {
        const { hook } = await started()
        act(() => audios[0].onplaying?.())
        act(() => hook.result.current.seek(200000))
        audios[0].seeking = true
        act(() => audios[0].onseeking?.())
        act(() => audios[0].onplaying?.())
        act(() => {
          vi.advanceTimersByTime(PLAY_SPINNER_DELAY_MS * 2)
        })
        expect(hook.result.current.loading).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })

    it('ignores a stall while paused, since nobody asked for sound', async () => {
      const { hook } = await started()
      act(() => audios[0].onplaying?.())
      act(() => hook.result.current.toggle(0))
      act(() => audios[0].onwaiting?.())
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
