import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const holder = vi.hoisted(() => ({ stretch: null as unknown }))
vi.mock('./stretch', () => ({ createStretch: vi.fn(async () => holder.stretch) }))

import { startLeadSec } from './deckClock'
import {
  CROSSFADE_SEC,
  createDeckVoice,
  DECLICK_SEC,
  type DeckVoice,
  WINDOW_SEC,
} from './deckVoice'

type Change = {
  output?: number
  active?: boolean
  input?: number
  rate?: number
  semitones?: number
  loopStart?: number
  loopEnd?: number
}

type ParamEvent = { t: number; v: number; ramp: boolean }

// Automation as Chromium runs it: a ramp runs from the event before it, whenever that was, and
// cancelAndHoldAtTime holds nothing when no event follows the time it is given. `at(t)` is the
// value the param has at t.
const fakeParam = (value: number) => {
  let events: ParamEvent[] = []
  const add = (e: ParamEvent) => {
    events.push(e)
    events.sort((a, b) => a.t - b.t)
  }
  const at = (t: number): number => {
    let before: ParamEvent = { t: 0, v: value, ramp: false }
    for (const e of events) {
      if (e.t <= t) {
        before = e
        continue
      }
      return e.ramp ? before.v + ((e.v - before.v) * (t - before.t)) / (e.t - before.t) : before.v
    }
    return before.v
  }
  return {
    value,
    at,
    setValueAtTime: vi.fn((v: number, t: number) => add({ t, v, ramp: false })),
    linearRampToValueAtTime: vi.fn((v: number, t: number) => add({ t, v, ramp: true })),
    cancelAndHoldAtTime: vi.fn((t: number) => {
      const next = events.find((e) => e.t > t)
      const held = at(t)
      events = events.filter((e) => e.t <= t)
      if (next?.ramp) add({ t, v: held, ramp: true })
    }),
    cancelScheduledValues: vi.fn((t: number) => {
      events = events.filter((e) => e.t < t)
    }),
  }
}

const fakeNode = () => ({ connect: vi.fn(), disconnect: vi.fn() })

type Scheduled = ReturnType<typeof fakeNode> & {
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  onended: (() => void) | null
  stopAt: number | null
  ended: boolean
}

function fakeContext(sampleRate: number) {
  const scheduled: Scheduled[] = []
  const schedulable = (): Scheduled => {
    const node: Scheduled = {
      ...fakeNode(),
      start: vi.fn(),
      stop: vi.fn((when?: number) => {
        if (when !== undefined && !Number.isFinite(when))
          throw new TypeError('non-finite stop time')
        node.stopAt = when ?? ctx.currentTime
      }),
      onended: null,
      stopAt: null,
      ended: false,
    }
    scheduled.push(node)
    return node
  }
  const sources: (Scheduled & {
    buffer: unknown
    playbackRate: ReturnType<typeof fakeParam>
    loop: boolean
    loopStart: number
    loopEnd: number
  })[] = []
  const constants: Scheduled[] = []
  const gains: (ReturnType<typeof fakeNode> & { gain: ReturnType<typeof fakeParam> })[] = []
  const ctx = {
    currentTime: 100,
    sampleRate,
    // Chromium's callback here: 256 frames.
    baseLatency: 256 / sampleRate,
    createBuffer: vi.fn((channels: number, length: number, rate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length))
      return {
        numberOfChannels: channels,
        length,
        sampleRate: rate,
        duration: length / rate,
        getChannelData: (c: number) => data[c],
        copyToChannel: (from: Float32Array, c: number) => data[c].set(from),
      }
    }),
    createBufferSource: vi.fn(() => {
      const source = Object.assign(schedulable(), {
        buffer: null as unknown,
        playbackRate: fakeParam(1),
        loop: false,
        loopStart: 0,
        loopEnd: 0,
      })
      sources.push(source)
      return source
    }),
    createConstantSource: vi.fn(() => {
      const constant = Object.assign(schedulable(), { offset: fakeParam(1) })
      constants.push(constant)
      return constant
    }),
    createGain: vi.fn(() => {
      const gain = { ...fakeNode(), gain: fakeParam(1) }
      gains.push(gain)
      return gain
    }),
    // A new task for the page: the voices read the context's time afresh after it.
    async advance(to: number) {
      ctx.currentTime = to
      for (const node of scheduled) {
        if (node.ended || node.stopAt === null || node.stopAt > to) continue
        node.ended = true
        node.onended?.()
      }
    },
  }
  return { ctx, sources, gains, constants }
}

// Mirrors the worklet's buffer bookkeeping: appended chunks, a start that moves on drop, and
// buffer seconds counted at the context's rate.
function fakeStretch(ctxRate: number) {
  let chunks: Float32Array[][] = []
  let start = 0
  let end = 0
  const stretch = {
    node: fakeNode(),
    // Handed over as the real port hands them: what was given is detached here.
    addBuffers: vi.fn(async (given: Float32Array[]) => {
      const channels = structuredClone(given, {
        transfer: [...new Set(given.map((c) => c.buffer as ArrayBuffer))],
      })
      chunks.push(channels)
      end += channels[0].length
      return end / ctxRate
    }),
    dropBuffers: vi.fn(async (toSeconds?: number) => {
      if (toSeconds === undefined) {
        chunks = []
        start = end = 0
        return { start: 0, end: 0 }
      }
      while (chunks.length && (start + chunks[0][0].length) / ctxRate <= toSeconds) {
        start += chunks[0][0].length
        chunks.shift()
      }
      return { start: start / ctxRate, end: end / ctxRate }
    }),
    schedule: vi.fn((_change: Change) => undefined),
    stop: vi.fn(),
    dispose: vi.fn(),
    heldSec: () => (end - start) / ctxRate,
    channelsFed: () => chunks[0]?.length ?? 0,
    sampleAt(bufferSec: number, channel = 0): number {
      let at = Math.round(bufferSec * ctxRate) - start
      for (const chunk of chunks) {
        if (at < chunk[0].length) return chunk[channel][at]
        at -= chunk[0].length
      }
      throw new Error(`buffer second ${bufferSec} is not held`)
    },
  }
  return stretch
}

// The decoded track as the loader hands it: an AudioBuffer that may have room past its frames.
const decoded = (channels: Float32Array[], rate: number, frames = channels[0].length) => ({
  buffer: {
    numberOfChannels: 2,
    length: channels[0].length,
    sampleRate: rate,
    duration: channels[0].length / rate,
    getChannelData: (c: number) => channels[c],
  } as unknown as AudioBuffer,
  frames,
})

// Each sample holds its own index, so a value read back out of the stretcher names the track
// sample it came from.
const ramp = (seconds: number, rate: number) => {
  const left = Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => i)
  return decoded([left, left.slice()], rate)
}

// Every change reaches the audio this far after it is made.
const LEAD = startLeadSec(fakeContext(1000).ctx as unknown as BaseAudioContext)
const LEAD_192 = startLeadSec(fakeContext(192_000).ctx as unknown as BaseAudioContext)

let fake: ReturnType<typeof fakeContext>
let pcm: ReturnType<typeof ramp>
let stretch: ReturnType<typeof fakeStretch>
let voice: DeckVoice

const make = async (
  seconds = 600,
  opts: { pcmRate?: number; ctxRate?: number } = {},
): Promise<DeckVoice> => {
  const ctxRate = opts.ctxRate ?? 1000
  fake = fakeContext(ctxRate)
  stretch = fakeStretch(ctxRate)
  holder.stretch = stretch
  pcm = ramp(seconds, opts.pcmRate ?? ctxRate)
  voice = await createDeckVoice(fake.ctx as unknown as AudioContext, pcm)
  return voice
}

const lastChange = (): Change => stretch.schedule.mock.calls.at(-1)?.[0] ?? {}
const trackSecAt = (bufferSec: number, pcmRate = 1000): number =>
  stretch.sampleAt(bufferSec) / pcmRate
const plainGain = () => fake.sources[0].connect.mock.calls[0][0]
const lockedGain = () => stretch.node.connect.mock.calls[0][0]

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  voice?.dispose()
  vi.useRealTimers()
})

describe('createDeckVoice: which voice plays', () => {
  it('plays key lock off through one plain buffer source from the clock position at the rate, so nothing processes the sound', async () => {
    await make()
    voice.preservesPitch = false
    voice.playbackRate = 1.03
    voice.currentTime = 12
    await voice.play()

    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0].start).toHaveBeenCalledWith(100 + LEAD, 12)
    expect(fake.sources[0].playbackRate.value).toBe(1.03)
    expect(stretch.schedule).not.toHaveBeenCalled()
    expect(voice.paused).toBe(false)
  })

  it('plays key lock on at +3 % through the stretcher from the same track second, starting no buffer source', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.currentTime = 12
    await voice.play()

    expect(lastChange()).toMatchObject({
      output: 100 + LEAD,
      active: true,
      rate: 1.03,
      semitones: 0,
    })
    expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(12, 6)
    expect(fake.sources).toHaveLength(0)
  })

  it('hands key lock on at 0 % to the plain voice, because the stretcher is not transparent at unity', async () => {
    await make()
    voice.preservesPitch = true
    await voice.play()

    expect(fake.sources).toHaveLength(1)
    expect(stretch.schedule).not.toHaveBeenCalled()
  })
})

describe('createDeckVoice: swapping voices', () => {
  it('crosses into the stretcher when the tempo leaves 0 % with key lock on, at the same position, with a short crossfade', async () => {
    await make()
    voice.preservesPitch = true
    voice.currentTime = 30
    await voice.play()
    await fake.ctx.advance(101)
    const before = voice.currentTime

    voice.playbackRate = 1.03

    expect(voice.currentTime).toBe(before)
    expect(lastChange()).toMatchObject({ output: 101 + LEAD, active: true, rate: 1.03 })
    expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(before, 6)
    expect(fake.sources[0].stop).toHaveBeenCalledWith(101 + LEAD + CROSSFADE_SEC)
    expect(plainGain().gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(
      0,
      101 + LEAD + CROSSFADE_SEC,
    )
    expect(lockedGain().gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(
      1,
      101 + LEAD + CROSSFADE_SEC,
    )
  })

  it('crosses back to a plain source when key lock goes off, from where the stretcher had got to', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.currentTime = 30
    await voice.play()
    await fake.ctx.advance(102)
    const before = voice.currentTime

    voice.preservesPitch = false
    await fake.ctx.advance(102.005)

    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0].start).toHaveBeenCalledWith(102 + LEAD, before)
    expect(fake.sources[0].playbackRate.value).toBe(1.03)
    expect(lastChange()).toEqual({ output: 102 + LEAD + CROSSFADE_SEC, active: false })
    expect(voice.currentTime - before).toBeLessThanOrEqual(0.005 * 1.03 + 1e-9)
    expect(plainGain().gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(
      1,
      102 + LEAD + CROSSFADE_SEC,
    )
  })

  it('crosses back to the plain voice when a locked deck returns to 0 %', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 0.98
    await voice.play()
    await fake.ctx.advance(101)
    const before = voice.currentTime

    voice.playbackRate = 1

    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0].start).toHaveBeenCalledWith(101 + LEAD, before)
    expect(lastChange()).toEqual({ output: 101 + LEAD + CROSSFADE_SEC, active: false })
  })

  it('bends a playing voice in place when the tempo moves without changing voice', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(101)

    voice.playbackRate = 1.02

    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0].playbackRate.setValueAtTime).toHaveBeenCalledWith(1.02, 101 + LEAD)
    await fake.ctx.advance(102)
    expect(voice.currentTime).toBeCloseTo(1 + 1.02, 9)
  })
})

describe('createDeckVoice: jumps', () => {
  it('restarts a playing plain voice at the new place at once', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(101)

    voice.currentTime = 50

    expect(fake.sources[0].stop).toHaveBeenCalledWith(101 + LEAD)
    expect(fake.sources[1].start).toHaveBeenCalledWith(101 + LEAD, 50)
    expect(voice.currentTime).toBe(50)
  })

  it('restarts a playing locked voice at the new place at once', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    await voice.play()
    await fake.ctx.advance(101)

    voice.currentTime = 50

    expect(lastChange()).toMatchObject({ output: 101 + LEAD, active: true, rate: 1.03 })
    expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(50, 6)
  })

  it('only moves the clock while paused', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 1.03

    voice.currentTime = 50
    await fake.ctx.advance(110)

    expect(fake.sources).toHaveLength(0)
    expect(stretch.schedule).not.toHaveBeenCalled()
    expect(voice.currentTime).toBe(50)
    expect(voice.paused).toBe(true)
  })
})

describe('createDeckVoice: loops', () => {
  it('loops the playing plain source in place, reports the position inside the loop, and plays on once it is lifted', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 10.5
    await voice.play()

    voice.setLoop({ start: 10, end: 12 })
    await fake.ctx.advance(103)

    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0]).toMatchObject({ loop: true, loopStart: 10, loopEnd: 12 })
    expect(voice.currentTime).toBeCloseTo(11.5, 9)

    voice.setLoop(null)
    await fake.ctx.advance(105)

    expect(fake.sources[0].loop).toBe(false)
    expect(voice.currentTime).toBeCloseTo(13.5, 9)
  })

  it('hands the locked voice the loop in its buffer time without moving its playhead', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 1.25
    voice.currentTime = 10.5
    await voice.play()
    await fake.ctx.advance(101)

    voice.setLoop({ start: 10, end: 12 })

    const change = lastChange()
    expect(change).toMatchObject({ output: 101 + LEAD, active: true, rate: 1.25 })
    expect(trackSecAt(change.input ?? -1)).toBeCloseTo(11.75, 6)
    expect(trackSecAt(change.loopStart ?? -1)).toBeCloseTo(10, 6)
    expect(trackSecAt(change.loopEnd ?? -1)).toBeCloseTo(12, 6)
    await fake.ctx.advance(102)
    expect(voice.currentTime).toBeCloseTo(10 + ((1.75 + 1.25) % 2), 9)

    voice.setLoop(null)

    expect(lastChange().loopStart).toBe(lastChange().loopEnd)
  })

  it('never ends a looping deck, however long it plays', async () => {
    await make(20)
    voice.preservesPitch = false
    voice.currentTime = 10
    const ended = vi.fn()
    voice.onended = ended
    await voice.play()
    voice.setLoop({ start: 10, end: 12 })

    await fake.ctx.advance(200.5)

    expect(ended).not.toHaveBeenCalled()
    expect(voice.paused).toBe(false)
    expect(voice.currentTime).toBeCloseTo(10.5, 9)
  })

  it('keeps counting a loop near the end once its rounds add up past the track, so a tempo change restarts where the loop is', async () => {
    await make(360)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.currentTime = 350
    await voice.play()
    voice.setLoop({ start: 350, end: 358 })

    await fake.ctx.advance(120)
    const inLoop = 350 + ((20 * 1.03) % 8)
    expect(voice.currentTime).toBeCloseTo(inLoop, 9)

    voice.playbackRate = 1.05
    expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(inLoop, 6)

    voice.setLoop(null)
    await fake.ctx.advance(121)
    expect(voice.currentTime).toBeCloseTo(inLoop + 1.05, 9)
  })

  it.each([
    ['plain', false],
    ['locked', true],
  ])(
    'brings a %s playhead already past a new loop back into it, so the voice and the clock agree at once',
    async (_kind, keyLock) => {
      await make()
      voice.preservesPitch = keyLock
      voice.playbackRate = 1.03
      voice.currentTime = 13
      await voice.play()

      voice.setLoop({ start: 10, end: 12 })

      expect(voice.currentTime).toBeCloseTo(11, 9)
      if (keyLock) expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(11, 6)
      else
        expect(fake.sources.at(-1)?.start).toHaveBeenCalledWith(100 + LEAD, expect.closeTo(11, 9))
    },
  )
})

describe('createDeckVoice: the end', () => {
  it('leaves at most one end marker running however often the tempo moves, as sync bends and fader sweeps do', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    for (let i = 1; i <= 200; i++) {
      await fake.ctx.advance(100 + i * 0.01)
      voice.playbackRate = 1 + (i % 7) * 0.001
      voice.currentTime = 30
    }

    const running = fake.constants.filter(
      (m) => m.stopAt === null || m.stopAt > fake.ctx.currentTime,
    )
    expect(running.length).toBeLessThanOrEqual(1)
  })

  it.each([
    ['plain', false, 1],
    ['locked', true, 1.03],
  ])(
    'starts a %s voice that ran out from the top on PLAY, as the media element does',
    async (_kind, keyLock, rate) => {
      await make(1)
      voice.preservesPitch = keyLock
      voice.playbackRate = rate
      voice.currentTime = 0.9
      const ended = vi.fn()
      voice.onended = ended
      await voice.play()
      await fake.ctx.advance(101)
      expect(ended).toHaveBeenCalledTimes(1)

      await voice.play()
      await fake.ctx.advance(101.01)

      expect(voice.paused).toBe(false)
      expect(ended).toHaveBeenCalledTimes(1)
      expect(voice.currentTime).toBeCloseTo(0.01 * rate, 9)
      if (keyLock) expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(0, 6)
      else expect(fake.sources.at(-1)?.start).toHaveBeenCalledWith(101 + LEAD, 0)
    },
  )

  it('never ends a deck held at rate 0, and does not throw arming its end', async () => {
    await make(1)
    voice.preservesPitch = false
    const ended = vi.fn()
    voice.onended = ended
    await voice.play()

    expect(() => {
      voice.playbackRate = 0
    }).not.toThrow()
    await fake.ctx.advance(1000)

    expect(ended).not.toHaveBeenCalled()
    expect(voice.paused).toBe(false)
  })
})

describe('createDeckVoice: review focus', () => {
  it('does not jump by the time the context slept: a suspended context holds its clock, and so does the deck', async () => {
    await make()
    voice.preservesPitch = false
    voice.playbackRate = 1.03
    await voice.play()
    await fake.ctx.advance(101)
    const before = voice.currentTime

    vi.advanceTimersByTime(30_000)

    expect(voice.currentTime).toBe(before)
    await fake.ctx.advance(101.5)
    expect(voice.currentTime).toBeCloseTo(before + 0.5 * 1.03, 9)
  })

  it('starts at a tempo moved while paused, from the same position', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 20
    voice.playbackRate = 1.05
    await voice.play()

    expect(fake.sources[0].start).toHaveBeenCalledWith(100 + LEAD, 20)
    expect(fake.sources[0].playbackRate.value).toBe(1.05)
  })

  it.each([
    ['plain', false, 1],
    ['locked', true, 1.03],
  ])(
    'ends a 50 ms %s track played 10 ms before its end once, and leaves it paused there',
    async (_kind, keyLock, rate) => {
      await make(0.05)
      voice.preservesPitch = keyLock
      voice.playbackRate = rate
      voice.currentTime = 0.04
      const ended = vi.fn()
      voice.onended = ended
      await voice.play()

      await fake.ctx.advance(100.005)
      expect(ended).not.toHaveBeenCalled()

      await fake.ctx.advance(100 + 0.01 / rate)
      await fake.ctx.advance(105)

      expect(ended).toHaveBeenCalledTimes(1)
      expect(voice.paused).toBe(true)
      expect(voice.currentTime).toBeCloseTo(0.05, 9)
      expect(voice.duration).toBeCloseTo(0.05, 9)
    },
  )

  it('moves the end with the tempo, so a deck slowed near its end does not stop early', async () => {
    await make(1)
    voice.preservesPitch = false
    voice.currentTime = 0.9
    const ended = vi.fn()
    voice.onended = ended
    await voice.play()

    voice.playbackRate = 0.5
    await fake.ctx.advance(100.15 + LEAD)

    expect(ended).not.toHaveBeenCalled()
    await fake.ctx.advance(100.2 + LEAD)
    expect(ended).toHaveBeenCalledTimes(1)
  })

  it('plays a 48 kHz file in a 44.1 kHz context at the same place and pitch through either voice', async () => {
    await make(10, { pcmRate: 48_000, ctxRate: 44_100 })
    expect(voice.duration).toBe(10)

    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.currentTime = 3
    await voice.play()

    const change = lastChange()
    expect(trackSecAt(change.input ?? -1, 48_000)).toBeCloseTo(3, 4)
    const trackSecPerSec = ((change.rate ?? 0) * 44_100) / 48_000
    expect(trackSecPerSec).toBeCloseTo(1.03, 9)
    const heard = 2 ** ((change.semitones ?? 0) / 12) * (44_100 / 48_000)
    expect(heard).toBeCloseTo(1, 9)

    voice.preservesPitch = false
    expect(fake.sources[0].start).toHaveBeenCalledWith(
      100 + startLeadSec(fake.ctx as unknown as BaseAudioContext),
      3,
    )
    expect(fake.sources[0].buffer).toMatchObject({ sampleRate: 48_000 })
  })

  it('feeds both channels of a mono file, which arrives as two equal channels', async () => {
    fake = fakeContext(1000)
    stretch = fakeStretch(1000)
    holder.stretch = stretch
    const left = Float32Array.from({ length: 5000 }, (_, i) => i)
    voice = await createDeckVoice(fake.ctx as unknown as AudioContext, decoded([left, left], 1000))

    expect(stretch.channelsFed()).toBe(2)
    expect(stretch.sampleAt(1.234, 1)).toBe(1234)
  })
})

describe('createDeckVoice: the decoded track', () => {
  // A second copy of the track in the voice is 150 MB a deck for seven minutes.
  it('plays the buffer the track was decoded into, never a copy of it', async () => {
    await make(10)
    voice.preservesPitch = false
    await voice.play()

    expect(fake.ctx.createBuffer).not.toHaveBeenCalled()
    expect(fake.sources[0].buffer).toBe(pcm.buffer)
  })

  it('lasts as long as the frames decoded, not the room the buffer was given', async () => {
    fake = fakeContext(1000)
    stretch = fakeStretch(1000)
    holder.stretch = stretch
    const left = Float32Array.from({ length: 3000 }, (_, i) => i)
    voice = await createDeckVoice(
      fake.ctx as unknown as AudioContext,
      decoded([left, left.slice()], 1000, 1000),
    )
    const ended = vi.fn()
    voice.onended = ended
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    await voice.play()

    expect(voice.duration).toBe(1)
    expect(stretch.heldSec()).toBe(1)
    await fake.ctx.advance(100 + LEAD + 1 / 1.03)
    expect(ended).toHaveBeenCalledOnce()
    expect(voice.currentTime).toBe(1)
  })
})

describe('createDeckVoice: the stretcher window', () => {
  const heldAround = (pos: number) => {
    const first = Math.max(0, pos - WINDOW_SEC.behind)
    const last = Math.min(600, pos + WINDOW_SEC.ahead) - 0.001
    const input = lastChange().input ?? 0
    const offset = (sec: number) => input + (sec - voice.currentTime) / 1
    expect(trackSecAt(offset(first))).toBeCloseTo(first, 2)
    expect(trackSecAt(offset(last))).toBeCloseTo(last, 2)
  }

  it('holds only a window around the playhead of a 600 s track, played and jumped across', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    await voice.play()
    voice.playbackRate = 1
    voice.playbackRate = 1.03

    const jumpInPlace = () => {
      const at = voice.currentTime
      voice.currentTime = at
      heldAround(at)
    }
    let now = 100
    // A jump outside the window keeps the old one until it is heard: two start leads at this
    // context's 1000 Hz are a second.
    const heard = async () => {
      now += 2
      await fake.ctx.advance(now)
      vi.advanceTimersByTime(2000)
      expect(stretch.heldSec()).toBeLessThanOrEqual(40)
    }
    const play = async (seconds: number) => {
      for (let i = 0; i < seconds * 2; i++) {
        now += 0.5
        await fake.ctx.advance(now)
        vi.advanceTimersByTime(500)
        expect(stretch.heldSec()).toBeLessThanOrEqual(40)
      }
    }

    await play(100)
    jumpInPlace()

    voice.currentTime = 400
    heldAround(400)
    await heard()
    await play(20)
    jumpInPlace()

    voice.currentTime = 3
    heldAround(3)
    await heard()

    voice.currentTime = 590
    heldAround(590)
    await heard()
  })

  // The stretcher plays what was set before the jump until the jump's instant, a start lead on: its
  // window was dropped at once, and for those milliseconds the old place was read from the new
  // window's audio.
  it('keeps the sound in force readable until a jump outside the window is heard, then lets it go', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.currentTime = 100
    await voice.play()
    await fake.ctx.advance(102)
    const playing = lastChange()
    const inputAt = (t: number) => (playing.input ?? 0) + (t - (playing.output ?? 0)) * 1.03

    voice.currentTime = 400
    const jump = lastChange()

    expect(trackSecAt(inputAt((jump.output ?? 0) - 0.001))).toBeCloseTo(100 + (102 + LEAD - 0.001 - (100 + LEAD)) * 1.03, 2)
    expect(trackSecAt(jump.input ?? -1)).toBeCloseTo(400, 6)
    await fake.ctx.advance(104)
    vi.advanceTimersByTime(2000)
    expect(stretch.heldSec()).toBeLessThanOrEqual(40)
  })

  // Dragging across the overview strip jumps on every mouse move, a few milliseconds apart: each
  // window was kept until the latest jump was heard, so none was let go while the drag lasted
  // and every move added 35 s of audio, about a gigabyte a second of fast scrubbing.
  it('keeps each window a scrub left behind until the jump after it is heard, and no more', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.currentTime = 590
    await voice.play()
    let now = 101
    await fake.ctx.advance(now)
    const inputAt = (c: Change, t: number) => (c.input ?? 0) + (t - (c.output ?? 0)) * 1.03
    const startOf = (c: Change) => trackSecAt(c.input ?? -1)
    // Closer together than two start leads, each far outside the window before it.
    const step = (2 * LEAD) / 3
    for (let jump = 1; jump <= 50; jump++) {
      const before = lastChange()
      const was = startOf(before)
      voice.currentTime = 590 - 10 * jump
      const after = lastChange()
      const t = (after.output ?? 0) - 0.001
      expect(trackSecAt(inputAt(before, t))).toBeCloseTo(was + (t - (before.output ?? 0)) * 1.03, 2)
      expect(stretch.heldSec()).toBeLessThanOrEqual(5 * (WINDOW_SEC.ahead + WINDOW_SEC.behind + 1))
      now += step
      await fake.ctx.advance(now)
    }
  })

  // The trim of a window held to the track's end falls off the chunks it counts by: it let go of
  // the window still sounding before a jump out of the track's last half minute was heard.
  it('keeps the window still sounding through the trim, for a jump out of the last half minute', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.currentTime = 580.4
    await voice.play()
    await fake.ctx.advance(101)
    const playing = lastChange()
    const inputAt = (t: number) => (playing.input ?? 0) + (t - (playing.output ?? 0)) * 1.03
    const was = trackSecAt(playing.input ?? -1)

    voice.currentTime = 100.3
    const jump = lastChange()
    const t = (jump.output ?? 0) - 0.001
    for (let ms = 0; ms < 2 * LEAD * 1000 - 50; ms += 50) {
      await fake.ctx.advance(101 + ms / 1000)
      vi.advanceTimersByTime(1000)
      expect(trackSecAt(inputAt(t))).toBeCloseTo(was + (t - (playing.output ?? 0)) * 1.03, 2)
    }
  })

  // A pause fades the stretcher out into its stop, a start lead on: a jump made in that time
  // let go of the window the fade still reads.
  it('keeps the window a pause is fading out of until the fade is heard', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.currentTime = 100
    await voice.play()
    await fake.ctx.advance(102)
    const playing = lastChange()
    const inputAt = (t: number) => (playing.input ?? 0) + (t - (playing.output ?? 0)) * 1.03
    const was = trackSecAt(playing.input ?? -1)

    voice.pause()
    const stop = lastChange()
    voice.currentTime = 400
    const t = (stop.output ?? 0) - 0.001
    expect(trackSecAt(inputAt(t))).toBeCloseTo(was + (t - (playing.output ?? 0)) * 1.03, 2)
  })

  it('keeps a long loop whole in the window, so going round never needs audio it dropped', async () => {
    await make(600)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    voice.currentTime = 100
    await voice.play()
    voice.setLoop({ start: 100, end: 116 })
    const resets = () => stretch.dropBuffers.mock.calls.filter((c) => c[0] === undefined).length
    const before = resets()

    let now = 100
    for (let i = 0; i < 120; i++) {
      now += 0.5
      await fake.ctx.advance(now)
      vi.advanceTimersByTime(500)
      expect(stretch.sampleAt(lastChange().loopStart ?? -1)).toBe(100_000)
    }
    expect(resets()).toBe(before)
  })
})

describe('createDeckVoice: dispose', () => {
  it('stops and disconnects both voices and lets go of the stretcher', async () => {
    await make()
    voice.preservesPitch = false
    const ended = vi.fn()
    voice.onended = ended
    await voice.play()
    const source = fake.sources[0]

    voice.dispose()
    await fake.ctx.advance(10_000)
    vi.advanceTimersByTime(60_000)

    expect(source.stop).toHaveBeenCalled()
    expect(source.disconnect).toHaveBeenCalled()
    expect(plainGain().disconnect).toHaveBeenCalled()
    expect(lockedGain().disconnect).toHaveBeenCalled()
    expect(stretch.dispose).toHaveBeenCalled()
    expect(ended).not.toHaveBeenCalled()
    const adds = stretch.addBuffers.mock.calls.length
    vi.advanceTimersByTime(60_000)
    expect(stretch.addBuffers.mock.calls.length).toBe(adds)
  })
})

describe('createDeckVoice: starting ahead of the audio thread', () => {
  // Read on the main thread, the context's time is up to two render quanta behind what the
  // audio thread already rendered: a source started there begins at the next quantum with its
  // offset unmoved, and the deck's clock never sees the slip.
  it('starts both voices a few render quanta ahead of the context time, from the place asked', async () => {
    expect(LEAD).toBeCloseTo(0.512, 12)
    expect(startLeadSec(fakeContext(48_000).ctx as unknown as BaseAudioContext)).toBeCloseTo(
      512 / 48_000,
      12,
    )

    await make()
    voice.preservesPitch = false
    voice.currentTime = 12
    await voice.play()
    expect(fake.sources[0].start).toHaveBeenCalledWith(100 + LEAD, 12)

    voice.pause()
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    await voice.play()
    expect(lastChange()).toMatchObject({ output: 100 + LEAD, active: true })
  })

  it('reads where the deck is when a press made now is heard, so the place never stalls, steps or runs back', async () => {
    await make()
    voice.preservesPitch = false
    voice.playbackRate = 1.03
    voice.currentTime = 12
    const reads = [voice.currentTime]
    await voice.play()
    reads.push(voice.currentTime)
    for (const t of [100.1, 100.3, 100.5, 100.9, 101.5]) {
      await fake.ctx.advance(t)
      reads.push(voice.currentTime)
    }

    expect(reads).toEqual([
      12,
      12,
      ...[0.1, 0.3, 0.5, 0.9, 1.5].map((s) => expect.closeTo(12 + s * 1.03, 9)),
    ])
  })

  // Sync places one deck from where the other reads: both readings have to be of one instant,
  // or the deck that just started lands a lead off the other's beat.
  it('keeps a deck started from another deck`s reading in step with it from the first sample', async () => {
    await make()
    const a = voice
    a.preservesPitch = false
    await a.play()
    await fake.ctx.advance(103)
    const fakeA = fake
    await fakeA.ctx.advance(103.2)
    const placedFrom = a.currentTime
    const ctxTime = fakeA.ctx.currentTime

    const b = await createDeckVoice(fakeA.ctx as unknown as AudioContext, ramp(600, 1000))
    b.preservesPitch = false
    b.currentTime = 50
    await b.play()
    const bSource = fakeA.sources.at(-1)
    expect(bSource?.start).toHaveBeenCalledWith(ctxTime + LEAD, 50)

    for (const t of [103.3, 103.7, 104.5]) {
      await fakeA.ctx.advance(t)
      expect(b.currentTime - 50).toBeCloseTo(a.currentTime - placedFrom, 9)
    }
    b.dispose()
  })

  it('starts a deck placed from the other`s reading at that reading`s instant, though the context moved on in the same task', async () => {
    await make()
    const a = voice
    a.preservesPitch = false
    await a.play()
    await fake.ctx.advance(103.2)
    const b = await createDeckVoice(fake.ctx as unknown as AudioContext, ramp(600, 1000))
    b.preservesPitch = false
    const placedFrom = a.currentTime

    fake.ctx.currentTime = 103.2058
    b.currentTime = 50
    await b.play()

    expect(fake.sources.at(-1)?.start).toHaveBeenCalledWith(103.2 + LEAD, 50)
    await fake.ctx.advance(104)
    expect(b.currentTime - 50).toBeCloseTo(a.currentTime - placedFrom, 9)
    b.dispose()
  })

  it('stops a deck paused inside its lead at the pause, leaving no source sounding past it', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 12
    await voice.play()
    await fake.ctx.advance(100.2)
    const at = voice.currentTime

    voice.pause()
    await fake.ctx.advance(110)

    expect(fake.sources[0].stopAt).toBeCloseTo(100.2 + LEAD, 12)
    expect(voice.currentTime).toBe(at)
    expect(voice.paused).toBe(true)
  })

  it('never leaves two sources sounding at once after two jumps inside one lead', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(100.1)
    voice.currentTime = 50
    await fake.ctx.advance(100.2)
    voice.currentTime = 80

    const spans = fake.sources.map((s) => ({
      from: s.start.mock.calls[0][0] as number,
      to: s.stopAt ?? Number.POSITIVE_INFINITY,
    }))
    for (const [i, x] of spans.entries())
      for (const y of spans.slice(i + 1)) expect(x.to <= y.from || y.to <= x.from).toBe(true)
    expect(fake.sources.at(-1)?.start).toHaveBeenCalledWith(100.2 + LEAD, 80)
    expect(voice.currentTime).toBe(80)
  })

  it('bends a playing plain voice with a param write at the instant its clock takes the rate', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(101)

    voice.playbackRate = 1.02

    expect(fake.sources).toHaveLength(1)
    expect(fake.sources[0].playbackRate.setValueAtTime).toHaveBeenCalledWith(1.02, 101 + LEAD)
    await fake.ctx.advance(102)
    expect(voice.currentTime).toBeCloseTo(1 + 1.02, 9)
  })

  it('ends the track when its last sample is heard, counting the lead it started with', async () => {
    await make(1)
    voice.preservesPitch = false
    voice.currentTime = 0.5
    const ended = vi.fn()
    voice.onended = ended
    await voice.play()

    expect(fake.constants[0].start).toHaveBeenCalledWith(100 + LEAD)
    expect(fake.constants[0].stopAt).toBeCloseTo(100 + LEAD + 0.5, 12)
    await fake.ctx.advance(100 + LEAD + 0.499)
    expect(ended).not.toHaveBeenCalled()
    await fake.ctx.advance(100 + LEAD + 0.5)
    expect(ended).toHaveBeenCalledTimes(1)
  })
})

describe('createDeckVoice: jumps without a click', () => {
  const dipped = (gain: ReturnType<typeof plainGain>, at: number) => {
    expect(gain.gain.cancelAndHoldAtTime).toHaveBeenLastCalledWith(at - DECLICK_SEC)
    expect(gain.gain.linearRampToValueAtTime.mock.calls.slice(-2)).toEqual([
      [0, at],
      [1, at + DECLICK_SEC],
    ])
  }

  // A ramp left to start from the last fade, seconds before, dropped the deck to near silence the
  // moment the press landed and held it there for the whole lead: a click and a gap.
  const heardLevel = (gain: ReturnType<typeof plainGain>, now: number, at: number) => {
    const level = gain.gain.at
    expect(level(now)).toBe(1)
    expect(level(at - DECLICK_SEC - 1e-6)).toBeCloseTo(1, 6)
    expect(level(at - DECLICK_SEC / 2)).toBeCloseTo(0.5, 6)
    expect(level(at)).toBe(0)
    expect(level(at + DECLICK_SEC / 2)).toBeCloseTo(0.5, 6)
    expect(level(at + DECLICK_SEC)).toBe(1)
  }

  it.each([
    ['plain', false, 1],
    ['locked', true, 1.03],
  ])(
    'keeps a playing %s deck at full level until the fade into a jump, seconds after its last one',
    async (_kind, keyLock, rate) => {
      await make()
      voice.preservesPitch = keyLock
      voice.playbackRate = rate
      await voice.play()
      await fake.ctx.advance(101.5)
      voice.currentTime = 50
      await fake.ctx.advance(103.2)

      voice.currentTime = 80

      heardLevel(keyLock ? lockedGain() : plainGain(), 103.2, 103.2 + LEAD)
    },
  )

  it('keeps full level until a pause fades out, and the voice swapped out until its crossfade', async () => {
    await make()
    voice.preservesPitch = true
    await voice.play()
    await fake.ctx.advance(102)
    voice.playbackRate = 1.03
    expect(plainGain().gain.at(102)).toBe(1)
    expect(plainGain().gain.at(102 + LEAD + CROSSFADE_SEC / 2)).toBeCloseTo(0.5, 6)
    expect(lockedGain().gain.at(102 + LEAD + CROSSFADE_SEC)).toBe(1)
    await fake.ctx.advance(104)

    voice.pause()

    const level = lockedGain().gain.at
    expect(level(104)).toBe(1)
    expect(level(104 + LEAD - DECLICK_SEC / 2)).toBeCloseTo(0.5, 6)
    expect(level(104 + LEAD)).toBe(0)
  })

  it('fades the old audio out into the jump and the new in from it, the new still starting at its place on time', async () => {
    expect(DECLICK_SEC).toBeGreaterThanOrEqual(0.003)
    expect(DECLICK_SEC).toBeLessThanOrEqual(0.005)
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(101)

    voice.currentTime = 50

    dipped(plainGain(), 101 + LEAD)
    expect(fake.sources[0].stopAt).toBeCloseTo(101 + LEAD, 12)
    expect(fake.sources[1].start).toHaveBeenCalledWith(101 + LEAD, 50)
  })

  it('fades a key-locked jump the same way around the stretcher`s new place', async () => {
    await make()
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    await voice.play()
    await fake.ctx.advance(101)

    voice.currentTime = 50

    dipped(lockedGain(), 101 + LEAD)
    expect(lastChange()).toMatchObject({ output: 101 + LEAD, active: true })
    expect(trackSecAt(lastChange().input ?? -1)).toBeCloseTo(50, 6)
  })

  it('fades in from silence on PLAY, so a start inside the waveform does not click', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 12.3456
    await voice.play()

    dipped(plainGain(), 100 + LEAD)
  })

  it('fades out into a pause instead of cutting the waveform', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(102)

    voice.pause()

    expect(plainGain().gain.cancelAndHoldAtTime).toHaveBeenLastCalledWith(102 + LEAD - DECLICK_SEC)
    expect(plainGain().gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 102 + LEAD)
    expect(fake.sources[0].stopAt).toBeCloseTo(102 + LEAD, 12)
  })
})

describe('createDeckVoice: the stretcher`s chunks', () => {
  // The stretcher takes its chunks over, detaching them: a chunk cut as a view of the decoded
  // track would take the whole track with it.
  it('feeds chunks of their own, leaving the decoded track whole and playable', async () => {
    await make(10)
    voice.preservesPitch = true
    voice.playbackRate = 1.03
    await voice.play()

    expect(stretch.addBuffers).toHaveBeenCalled()
    expect(pcm.buffer.getChannelData(0)).toHaveLength(10_000)
    expect(pcm.buffer.getChannelData(1)[9_999]).toBe(9_999)
    expect(stretch.sampleAt(7)).toBe(7_000)
  })
})

describe('createDeckVoice: what is drawn', () => {
  // The playhead is drawn where the sound is: reading it a lead ahead, as placements are read,
  // put the drawing ahead of the sound by the lead.
  it('draws a deck started where it stands until its start is heard, then running from there', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 10
    await voice.play()

    expect(voice.soundingTime).toBe(10)
    await fake.ctx.advance(100 + LEAD / 2)
    expect(voice.soundingTime).toBe(10)
    await fake.ctx.advance(101 + LEAD)
    expect(voice.soundingTime).toBeCloseTo(11, 9)
    expect(voice.currentTime).toBeCloseTo(11 + LEAD, 9)
  })

  it('draws the old place running on until a jump is heard, and the new one from then', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(102)

    voice.currentTime = 50

    expect(voice.currentTime).toBe(50)
    expect(voice.soundingTime).toBeCloseTo(2 - LEAD, 9)
    await fake.ctx.advance(102 + LEAD / 2)
    expect(voice.soundingTime).toBeCloseTo(2 - LEAD / 2, 9)
    await fake.ctx.advance(103 + LEAD)
    expect(voice.soundingTime).toBeCloseTo(51, 9)
  })

  it('draws a paused deck running on until the pause is heard, then still, never stepping back', async () => {
    await make()
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(105)

    voice.pause()

    const stopped = voice.currentTime
    const drawn = [voice.soundingTime]
    for (const t of [105.1, 105 + LEAD, 106, 110]) {
      await fake.ctx.advance(t)
      drawn.push(voice.soundingTime)
    }
    expect(drawn.at(-1)).toBeCloseTo(stopped, 9)
    expect(drawn.every((d, i) => i === 0 || d >= drawn[i - 1])).toBe(true)
  })

  it('draws a loop going round where it is heard', async () => {
    await make()
    voice.preservesPitch = false
    voice.currentTime = 10
    voice.setLoop({ start: 10, end: 12 })
    await voice.play()
    await fake.ctx.advance(100 + LEAD + 5)
    expect(voice.soundingTime).toBeCloseTo(11, 9)
  })
})

describe('createDeckVoice: fades that meet', () => {
  // A jump or a pause landing inside the 20 ms swap crossfade cut the voice fading out from
  // wherever its fade had reached straight to silence: a click.
  it('fades the voice crossed out over a declick when a jump lands inside its crossfade', async () => {
    await make()
    voice.preservesPitch = true
    await voice.play()
    await fake.ctx.advance(101)
    voice.playbackRate = 1.03
    await fake.ctx.advance(101.01)

    voice.currentTime = 50

    const at = 101.01 + LEAD
    expect(plainGain().gain.at(at - DECLICK_SEC)).toBeGreaterThan(0.3)
    expect(plainGain().gain.at(at - 1e-4)).toBeLessThan(0.05)
    expect(plainGain().gain.at(at)).toBe(0)
  })

  it('fades both voices out into a pause landing inside their crossfade', async () => {
    await make()
    voice.preservesPitch = true
    await voice.play()
    await fake.ctx.advance(101)
    voice.playbackRate = 1.03
    await fake.ctx.advance(101.01)

    voice.pause()

    const at = 101.01 + LEAD
    for (const gain of [plainGain(), lockedGain()]) {
      expect(gain.gain.at(at - DECLICK_SEC)).toBeGreaterThan(0.3)
      expect(gain.gain.at(at - 1e-4)).toBeLessThan(0.05)
      expect(gain.gain.at(at)).toBe(0)
    }
  })

  // At 192 kHz four quanta are 2.7 ms, shorter than the declick: its fade began in audio
  // already rendered.
  it('never schedules a fade before the context`s time, at a high rate', async () => {
    await make(60, { ctxRate: 192_000, pcmRate: 192_000 })
    voice.preservesPitch = false
    const fadeTimes = () =>
      fake.gains.flatMap((g) => [
        ...g.gain.setValueAtTime.mock.calls.map(([, t]) => t),
        ...g.gain.cancelAndHoldAtTime.mock.calls.map(([t]) => t),
      ])
    await voice.play()
    expect(Math.min(...fadeTimes())).toBeGreaterThanOrEqual(100)
    await fake.ctx.advance(101)
    for (const g of fake.gains) {
      g.gain.setValueAtTime.mockClear()
      g.gain.cancelAndHoldAtTime.mockClear()
    }

    voice.currentTime = 30
    voice.pause()

    expect(Math.min(...fadeTimes())).toBeGreaterThanOrEqual(101)
  })

  // A task that moved the context on, though not past its start, leaves less ahead of the start
  // than a declick at a high rate: the fade is cut short rather than set in rendered audio.
  it('starts a fade at the context`s time when the task moved it on into the declick', async () => {
    await make(60, { ctxRate: 192_000, pcmRate: 192_000 })
    voice.preservesPitch = false
    await voice.play()
    await fake.ctx.advance(101)
    expect(voice.currentTime).toBeGreaterThan(0)
    for (const g of fake.gains) g.gain.cancelAndHoldAtTime.mockClear()
    fake.ctx.currentTime = 101.0025

    voice.pause()

    expect(fake.sources[0].stopAt).toBeCloseTo(101 + LEAD_192, 12)
    const from = fake.gains.flatMap((g) => g.gain.cancelAndHoldAtTime.mock.calls.map(([t]) => t))
    expect(Math.min(...from)).toBeCloseTo(101.0025, 12)
  })
})

describe('createDeckVoice: a task slower than the lead', () => {
  afterEach(() => vi.restoreAllMocks())

  // Scheduled from the task's first reading after the context moved past it, the start would
  // land in rendered audio, a quantum late, unseen by the clock.
  it('starts from a fresh reading instead, and reads the deck from there', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await make()
    voice.preservesPitch = false
    voice.currentTime = 20
    expect(voice.currentTime).toBe(20)
    fake.ctx.currentTime = 100.4

    await voice.play()

    expect(fake.sources.at(-1)?.start).toHaveBeenCalledWith(100.4 + LEAD, 20)
    expect(voice.currentTime).toBe(20)
    expect(warn).toHaveBeenCalledOnce()
    await fake.ctx.advance(101.4 + LEAD)
    expect(voice.currentTime).toBeCloseTo(21 + LEAD, 9)
  })
})
