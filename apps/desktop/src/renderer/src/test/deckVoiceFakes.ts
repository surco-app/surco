import { type Mock, vi } from 'vitest'

// The audio graph and the worklet as the deck voice and its stretcher window use them, for the
// tests of both.
export type Change = {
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
export const fakeParam = (value: number) => {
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

// Typed as a bare Mock, so the fakes' types can be named outside this file.
const spy = (): Mock => vi.fn()
export const fakeNode = () => ({ connect: spy(), disconnect: spy() })

type Scheduled = ReturnType<typeof fakeNode> & {
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  onended: (() => void) | null
  stopAt: number | null
  ended: boolean
}

export function fakeContext(sampleRate: number) {
  const scheduled: Scheduled[] = []
  const schedulable = (): Scheduled => {
    const node: Scheduled = {
      ...fakeNode(),
      start: spy(),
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
    // Suspended, the context's time stands still: the mixer rests 3 s after nothing plays.
    state: 'running' as AudioContextState,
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
export function fakeStretch(ctxRate: number) {
  let chunks: Float32Array[][] = []
  let start = 0
  let end = 0
  let fed = 0
  const stretch = {
    node: fakeNode(),
    // Handed over as the real port hands them: what was given is detached here.
    addBuffers: vi.fn(async (given: Float32Array[]) => {
      const channels = structuredClone(given, {
        transfer: [...new Set(given.map((c) => c.buffer as ArrayBuffer))],
      })
      chunks.push(channels)
      end += channels[0].length
      fed += channels[0].length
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
    dispose: spy(),
    heldSec: () => (end - start) / ctxRate,
    fedSec: () => fed / ctxRate,
    channelsFed: () => chunks[0]?.length ?? 0,
    furthestHeld: (): number => Math.max(...chunks.map((c) => c[0][c[0].length - 1])),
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
export const decoded = (channels: Float32Array[], rate: number, frames = channels[0].length) => ({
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
export const ramp = (seconds: number, rate: number) => {
  const left = Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => i)
  return decoded([left, left.slice()], rate)
}

// The decode as the loader hands it out while it still writes it, each sample its own index:
// `write` lands the track up to a second and `finish` ends the decode where it got to. What is
// not written yet reads 0, and the buffer has a second of room past the track.
export const filling = (seconds: number, rate: number) => {
  const length = Math.round(seconds * rate)
  const channels = [new Float32Array(length + rate), new Float32Array(length + rate)]
  let frames = 0
  let done = false
  let finish = (): void => {}
  const pcm = {
    buffer: decoded(channels, rate).buffer,
    get frames() {
      return frames
    },
    get done() {
      return done
    },
    whole: new Promise<void>((resolve) => {
      finish = resolve
    }),
  }
  const flushed = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) await Promise.resolve()
  }
  return {
    pcm,
    async write(toSec: number) {
      const to = Math.min(length, Math.round(toSec * rate))
      for (let i = frames; i < to; i++) channels[0][i] = channels[1][i] = i
      frames = Math.max(frames, to)
      await flushed()
    },
    async finish() {
      done = true
      finish()
      await flushed()
    },
  }
}
