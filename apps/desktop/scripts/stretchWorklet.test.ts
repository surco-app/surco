import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import {
  checkVersion,
  patchRegister,
  patchRelease,
  patchSchedule,
  stretchWorkletSource,
} from './stretchWorklet'

describe('stretchWorkletSource', () => {
  it('returns the worklet module the package would have put in a blob, so it can be served from the app origin instead', async () => {
    const code = await stretchWorkletSource()
    expect(code).toContain('registerProcessor')
    expect(code).toContain('signalsmith-stretch')
  })

  it('keeps the package licence with the code it ships', async () => {
    expect(await stretchWorkletSource()).toMatch(/^\/\/ signalsmith-stretch .*MIT/)
  })
})

interface Processor {
  sent: unknown[][]
  closed: boolean
  wasmReady: boolean
  bufferLength: number
  buffersIn: number[]
  wasmModule: { HEAP8: Int8Array; exports?: { memory: { buffer: ArrayBuffer } } }
  port: { onmessage: (event: { data: unknown[] }) => void }
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean
}

// The audio thread's frame for each processor: the worklet reads the context's time as a global.
const frames = new WeakMap<Processor, { frame: number }>()

// The worklet as the app serves it, run in node with its real wasm.
async function processor(sampleRate = 1000): Promise<Processor> {
  let Made: (new (options: object) => Processor) | null = null
  const clock = { frame: 0 }
  const scope = {
    sampleRate,
    get currentTime() {
      return clock.frame / sampleRate
    },
    AudioWorkletProcessor: class {
      sent: unknown[][] = []
      closed = false
      port = {
        postMessage: (message: unknown[]) => this.sent.push(message),
        onmessage: null,
        close: () => {
          this.closed = true
        },
      }
    },
    registerProcessor: (_key: string, made: new (options: object) => Processor) => {
      Made = made
    },
  }
  vm.createContext(scope)
  vm.runInContext(await stretchWorkletSource(), scope)
  if (!Made) throw new Error('no processor registered')
  const p = new (Made as new (options: object) => Processor)({
    numberOfOutputs: 1,
    outputChannelCount: [2],
  })
  for (let i = 0; i < 100 && !p.wasmReady; i++) await new Promise((r) => setTimeout(r, 10))
  frames.set(p, clock)
  return p
}

const call = (p: Processor, method: string, ...args: unknown[]): void =>
  p.port.onmessage({ data: [0, method, ...args] })

// Each held sample is its track index plus one, so a zero is padding and any other value names
// the sample it was copied from.
const held = (p: Processor, lengths: number[]): void => {
  let at = 0
  for (const length of lengths) {
    const left = Float32Array.from({ length }, (_, i) => at + i + 1)
    call(p, 'addBuffers', [left, left.map((v) => -v)])
    at += length
  }
}

// A hop reads the bufferLength samples ending at its input time plus the input latency: scheduled
// at input `from` at the context's time 0, the hop of the first frame reads from exactly `from`.
// One frame is rendered, as hops follow every 30 frames at this rate.
const readFrom = (p: Processor, from: number): { left: number[]; right: number[] } => {
  call(p, 'schedule', { output: 0, active: true, input: from / 1000, rate: 1 })
  p.process([[]], [[new Float32Array(1), new Float32Array(1)]])
  const memory = p.wasmModule.exports?.memory.buffer ?? p.wasmModule.HEAP8.buffer
  const channel = (c: number) => [...new Float32Array(memory, p.buffersIn[c], p.bufferLength)]
  return { left: channel(0), right: channel(1) }
}

const expected = (p: Processor, from: number, heldFrom: number, heldTo: number): number[] =>
  Array.from({ length: p.bufferLength }, (_, i) => {
    const sample = from + i
    return sample >= heldFrom && sample < heldTo ? sample + 1 : 0
  })

describe('the worklet walking its held buffers', () => {
  it('reads a block inside one buffer of several, as the deck feeds it in chunks', async () => {
    const p = await processor()
    held(p, [1000, 1000, 1000])
    const read = readFrom(p, 100)
    expect(read.left).toEqual(expected(p, 100, 0, 3000))
    expect(read.right).toEqual(expected(p, 100, 0, 3000).map((v) => -v))
  })

  it('reads a block across the boundary of two buffers', async () => {
    const p = await processor()
    held(p, [100, 100, 100])
    expect(readFrom(p, 50).left).toEqual(expected(p, 50, 0, 300))
  })

  it('reads a block spanning three buffers', async () => {
    const p = await processor()
    held(p, [50, 50, 50, 50])
    expect(p.bufferLength).toBeGreaterThan(100)
    expect(readFrom(p, 30).left).toEqual(expected(p, 30, 0, 200))
  })

  it('pads with silence a block starting before the first buffer', async () => {
    const p = await processor()
    held(p, [50, 50, 50])
    expect(readFrom(p, -40).left).toEqual(expected(p, -40, 0, 150))
  })

  // The plain voice goes round a loop sample after sample. Rounded once per stretch read, a loop
  // whose ends fall between samples repeated or skipped one sample at the seam.
  it.each([
    [60.4, 50.3, 130.7],
    [60.7, 50.6, 130.2],
    [60.1, 50.5, 130.9],
    [60.9, 50.2, 130.45],
  ])(
    'reads a loop round sample after sample at a seam between samples (from %s, loop %s to %s)',
    async (from, loopStart, loopEnd) => {
      const p = await processor()
      held(p, [100, 100, 100])
      call(p, 'schedule', {
        output: 0,
        active: true,
        input: from / 1000,
        rate: 1,
        loopStart: loopStart / 1000,
        loopEnd: loopEnd / 1000,
      })
      p.process([[]], [[new Float32Array(1), new Float32Array(1)]])
      const memory = p.wasmModule.exports?.memory.buffer ?? p.wasmModule.HEAP8.buffer
      const read = [...new Float32Array(memory, p.buffersIn[0], p.bufferLength)]
      const round = Array.from({ length: p.bufferLength }, (_, i) => {
        const at = from + i
        const looped = at < loopEnd ? at : loopStart + ((at - loopStart) % (loopEnd - loopStart))
        return Math.round(looped) + 1
      })
      expect(read).toEqual(round)
    },
  )

  it('reads from the right place once the oldest buffers are dropped', async () => {
    const p = await processor()
    held(p, [50, 50, 50, 50])
    call(p, 'dropBuffers', 0.1)
    expect(readFrom(p, 80).left).toEqual(expected(p, 80, 100, 200))
  })
})

const SR = 44_100
const LEAD = 512
const KICK_SEC = 0.25

// A kick as a perfect key lock plays it at `rate`: its own frequencies, every time in it shortened
// by the rate. Played at 1 it is the kick in the track.
const kick = (rate: number): Float32Array => {
  const out = new Float32Array(Math.round((KICK_SEC * SR) / rate))
  let phase = 0
  for (let i = 0; i < out.length; i++) {
    const t = (i * rate) / SR
    phase += (2 * Math.PI * (45 + 110 * Math.exp(-t / 0.03))) / SR
    out[i] = 0.6 * Math.min(1, (i * rate) / 22) * Math.exp(-t / 0.09) * Math.sin(phase)
  }
  return out
}

// A kick on every beat at 120 BPM, its beats as track frames.
const kickTrack = (secs: number): { track: Float32Array; beats: number[] } => {
  const track = new Float32Array(secs * SR)
  const beats: number[] = []
  const one = kick(1)
  for (let at = Math.round(0.5 * SR); at + one.length < track.length; at += SR / 2) {
    beats.push(at)
    track.set(one, at)
  }
  return { track, beats }
}

// In one-second chunks, as the deck feeds it.
const feed = (p: Processor, track: Float32Array): void => {
  for (let at = 0; at < track.length; at += SR) {
    const chunk = track.slice(at, at + SR)
    call(p, 'addBuffers', [chunk, chunk.slice()])
  }
}

const schedule = (p: Processor, change: object): void => call(p, 'schedule', change)

const render = (p: Processor, length: number): Float32Array => {
  const clock = frames.get(p) as { frame: number }
  const out = new Float32Array(length)
  for (let at = 0; at < length; at += 128) {
    const block = [new Float32Array(128), new Float32Array(128)]
    p.process([[]], [block])
    out.set(block[0].subarray(0, length - at), at)
    clock.frame += 128
  }
  return out
}

// How many frames late the kick expected at `at` is heard, by cross-correlating what came out
// with the kick a perfect key lock would play there: the timing of the sound, not of a peak.
const lateness = (out: Float32Array, at: number, rate: number): number => {
  const ideal = kick(rate)
  const score = (lag: number): number => {
    let sum = 0
    for (let i = 0; i < ideal.length; i++) sum += (out[at + lag + i] ?? 0) * ideal[i]
    return sum
  }
  let best = -300
  for (let lag = -300; lag <= 300; lag++) if (score(lag) > score(best)) best = lag
  const [a, b, c] = [score(best - 1), score(best), score(best + 1)]
  return best + (0.5 * (a - c)) / (a - 2 * b + c)
}

// How many spectra the stretcher was asked for since the last look.
const spectra = (p: Processor): (() => number) => {
  const wasm = p.wasmModule as unknown as Record<string, (...args: number[]) => number>
  const seek = wasm._seek
  let seeks = 0
  // Emscripten's export puts the wasm function in its own place on its first call.
  const counted = (...args: number[]) => {
    seeks++
    const result = seek(...args)
    wasm._seek = counted
    return result
  }
  wasm._seek = counted
  return () => {
    const made = seeks
    seeks = 0
    return made
  }
}

// One render quantum at a time, with the spectra each asked for.
const renderCounting = (
  p: Processor,
  length: number,
): { out: Float32Array; perQuantum: number[] } => {
  const made = spectra(p)
  const out = new Float32Array(length)
  const perQuantum: number[] = []
  for (let at = 0; at < length; at += 128) {
    out.set(render(p, 128).subarray(0, length - at), at)
    perQuantum.push(made())
  }
  return { out, perQuantum }
}

const energy = (out: Float32Array, at: number): number =>
  out.subarray(at, at + 4000).reduce((sum, v) => sum + v * v, 0)

// Playing at `rate` from the track's frame 0, started at the context's frame `start`: the frame
// each beat should be heard at, from 1.5 s on, once whatever a start does has passed.
const steadyLateness = async (rate: number): Promise<number[]> => {
  const p = await processor(SR)
  const { track, beats } = kickTrack(10)
  feed(p, track)
  const start = 0.5 * SR
  schedule(p, { output: start / SR, active: true, input: 0, rate })
  const out = render(p, 9 * SR)
  return beats
    .map((beat) => Math.round(start + beat / rate))
    .filter((at) => at > 1.5 * SR && at < 8.5 * SR)
    .map((at) => lateness(out, at, rate))
}

describe('the key-locked voice in time', () => {
  // The worklet looked the input up once per render quantum of 128 frames, but the stretcher
  // takes its spectra every 1323: each was analysed where the quantum began and heard up to 127
  // frames later, a different amount for every kick. Two synced decks drifted 2.8 ms apart.
  it('is sample exact when there is nothing to stretch, wherever its hops fall in the render quantum', async () => {
    const late = await steadyLateness(1)
    expect(late.length).toBeGreaterThan(10)
    for (const frames of late) expect(Math.abs(frames)).toBeLessThan(1)
  })

  // What is left is the stretcher's own: a spectrum is not stretched inside itself, so a kick
  // moves by the tempo change times its distance from the spectrum's centre, a few hundredths
  // of a millisecond for each percent. Within 1 ms each, two synced decks stay within the 2 ms.
  it.each([1.034, 0.96])(
    'puts every kick within 1 ms of where the tempo puts it at a rate of %s, so two synced decks stay within 2 ms of each other',
    async (rate) => {
      for (const frames of await steadyLateness(rate))
        expect(Math.abs(frames)).toBeLessThan(SR / 1000)
    },
  )

  // Told 512 frames ahead, the stretcher only started its spectra then, 60 ms short of what it
  // needed: the first kick came out at a sixth of its energy and late, and PLAY under key lock
  // sounded 15 ms after the plain voice.
  it('sounds a start made one start lead ahead whole and on its beat, as a plain start does', async () => {
    const p = await processor(SR)
    const { track, beats } = kickTrack(6)
    feed(p, track)
    render(p, 300 * 128)
    const rate = 1.034
    schedule(p, { output: (300 * 128 + LEAD) / SR, active: true, input: beats[4] / SR, rate })
    const out = render(p, SR)
    const next = Math.round(LEAD + (beats[5] - beats[4]) / rate)
    expect(energy(out, LEAD)).toBeGreaterThan(0.9 * energy(out, next))
    expect(Math.abs(lateness(out, LEAD, rate))).toBeLessThan(SR / 1000)
  })

  // The spectra a start needs before its frame cost a millisecond of the audio thread, two decks
  // started together two, a third of a 5.8 ms callback. From silence nothing is playing to keep,
  // so they are made in the render quanta the start lead leaves before it, one in each.
  it('makes a start from silence one spectrum at a time in the quanta before it, sounding as one made all at once', async () => {
    const { track, beats } = kickTrack(6)
    const rate = 1.034
    const quanta = 300
    const when = quanta * 128 + LEAD
    const start = { active: true, input: beats[4] / SR, rate }

    const spread = await processor(SR)
    feed(spread, track)
    render(spread, quanta * 128)
    schedule(spread, { output: when / SR, ...start })
    const { out, perQuantum } = renderCounting(spread, LEAD + SR)

    const atOnce = await processor(SR)
    feed(atOnce, track)
    render(atOnce, when)
    schedule(atOnce, { output: when / SR, ...start })
    const whole = render(atOnce, SR)

    expect(Math.max(...perQuantum)).toBe(1)
    expect(Math.max(...whole.map((v, i) => Math.abs(v - out[LEAD + i])))).toBeLessThan(1e-6)
  })

  // A second press before the first is heard replaces it: what was made ahead for the first must
  // not be heard in the second.
  it.each([
    ['due on the same frame', 128, LEAD],
    ['due at once', 3 * 128, 3 * 128],
  ])(
    'makes a start replaced by one %s from its own place only, a spectrum a quantum',
    async (_, after, ahead) => {
      const { track, beats } = kickTrack(8)
      const rate = 1.034
      const when = 300 * 128 + LEAD
      // Off the beat: every beat of the track sounds the same, and spectra made for one would pass
      // for another's.
      const second = {
        output: (300 * 128 + ahead) / SR,
        active: true,
        input: (beats[6] + 5000) / SR,
        rate,
      }

      const replaced = await processor(SR)
      feed(replaced, track)
      render(replaced, 300 * 128)
      schedule(replaced, { output: when / SR, active: true, input: beats[4] / SR, rate })
      render(replaced, after)
      schedule(replaced, second)
      const { out, perQuantum } = renderCounting(replaced, ahead - after + SR)

      const only = await processor(SR)
      feed(only, track)
      render(only, 300 * 128 + ahead)
      schedule(only, second)
      const whole = render(only, SR)

      expect(Math.max(...whole.map((v, i) => Math.abs(v - out[ahead - after + i])))).toBeLessThan(
        1e-6,
      )
      if (ahead - after >= 3 * 128) expect(Math.max(...perQuantum)).toBe(1)
    },
  )

  // Sync moves the follower's tempo a few milliseconds after its start, before the start is due.
  // The library took a change as replacing every change still to come, the start with it, and
  // the deck began at the second change instead, its first kick cut.
  it('keeps a start when a change for a later instant is made before it is due', async () => {
    const p = await processor(SR)
    const { track, beats } = kickTrack(6)
    feed(p, track)
    render(p, 300 * 128)
    const rate = 0.9677
    const when = (300 * 128 + LEAD) / SR
    schedule(p, { output: when, active: true, input: beats[4] / SR, rate })
    render(p, 256)
    const later = when + 256 / SR
    schedule(p, {
      output: later,
      active: true,
      input: (beats[4] + 256 * rate) / SR,
      rate: rate + 1e-9,
    })
    const out = render(p, SR)
    const at = LEAD - 256
    const next = Math.round(at + (beats[5] - beats[4]) / rate)
    expect(energy(out, at)).toBeGreaterThan(0.9 * energy(out, next))
    expect(Math.abs(lateness(out, at, rate))).toBeLessThan(SR / 1000)
  })

  // A hot cue or a beat jump on a playing deck: where it lands must not depend on where the
  // press falls against the render quanta or the stretcher's own hops.
  it('lands a jump the same wherever it falls against the render quanta and the hops', async () => {
    const { track, beats } = kickTrack(8)
    const rate = 1.034
    const heard: Float32Array[] = []
    for (const quanta of [300, 337, 371]) {
      const p = await processor(SR)
      feed(p, track)
      schedule(p, { output: 0.1, active: true, input: 1, rate })
      render(p, quanta * 128)
      schedule(p, { output: (quanta * 128 + LEAD) / SR, active: true, input: beats[8] / SR, rate })
      heard.push(render(p, LEAD + SR).subarray(LEAD))
    }
    for (const other of heard.slice(1))
      expect(Math.max(...other.map((v, i) => Math.abs(v - heard[0][i])))).toBeLessThan(1e-4)
    expect(Math.abs(lateness(heard[0], 0, rate))).toBeLessThan(SR / 1000)
  })

  // The loop is read round as the plain voice plays it, so the kick on its first beat comes back
  // in place on every round.
  it('goes round a loop with the kick on its first beat in place every round', async () => {
    const p = await processor(SR)
    const { track, beats } = kickTrack(8)
    feed(p, track)
    render(p, 300 * 128)
    const rate = 1.034
    const [loopStart, loopEnd] = [beats[4], beats[8]]
    schedule(p, {
      output: (300 * 128 + LEAD) / SR,
      active: true,
      input: loopStart / SR,
      rate,
      loopStart: loopStart / SR,
      loopEnd: loopEnd / SR,
    })
    const out = render(p, 9 * SR)
    for (let round = 0; round < 4; round++) {
      const at = Math.round(LEAD + (round * (loopEnd - loopStart)) / rate)
      expect(Math.abs(lateness(out, at, rate))).toBeLessThan(SR / 1000)
    }
  })

  // A file at another rate than the context's is fed as it is and shifted back by the semitones the
  // deck sends: a 48 kHz file on a 44.1 kHz output played 1.47 semitones off its key.
  it('plays at the semitones the segment asks for', async () => {
    const p = await processor(SR)
    const tone = Float32Array.from(
      { length: 4 * SR },
      (_, i) => 0.5 * Math.sin((2 * Math.PI * 1000 * i) / SR),
    )
    feed(p, tone)
    schedule(p, { output: 0.1, active: true, input: 1, rate: 1.034, semitones: 12 })
    const out = render(p, SR).subarray(0.4 * SR, 0.9 * SR)
    let crossings = 0
    for (let i = 1; i < out.length; i++) if (out[i - 1] < 0 && out[i] >= 0) crossings++
    expect(crossings / 0.5).toBeGreaterThan(1980)
    expect(crossings / 0.5).toBeLessThan(2020)
  })

  // As the deck feeds it: the file's own samples, the rate and position scaled into the context's
  // count, and the pitch that leaves shifted back.
  it('plays a 48 kHz file`s 1 kHz tone at 1 kHz on a 44.1 kHz output, key-locked', async () => {
    const p = await processor(SR)
    const fileRate = 48_000
    const tone = Float32Array.from(
      { length: 4 * fileRate },
      (_, i) => 0.5 * Math.sin((2 * Math.PI * 1000 * i) / fileRate),
    )
    feed(p, tone)
    const scale = fileRate / SR
    schedule(p, {
      output: 0.1,
      active: true,
      input: scale,
      rate: 1.034 * scale,
      semitones: 12 * Math.log2(scale),
    })
    const out = render(p, SR).subarray(0.4 * SR, 0.9 * SR)
    let crossings = 0
    for (let i = 1; i < out.length; i++) if (out[i - 1] < 0 && out[i] >= 0) crossings++
    expect(Math.abs(crossings / 0.5 - 1000)).toBeLessThan(10)
  })

  // Every start falls on a callback's edge, and a message handled there (a sync correction, a
  // second press) moved the jump in force before the stretcher saw it: no fresh start, and the
  // jump came out nearly silent.
  it('starts a jump afresh though a message handled on its frame moved it in first', async () => {
    const { track, beats } = kickTrack(8)
    const rate = 1.034
    const p = await processor(SR)
    feed(p, track)
    schedule(p, { output: 0.1, active: true, input: 1, rate })
    render(p, 300 * 128)
    const jump = 300 * 128 + LEAD
    schedule(p, { output: jump / SR, active: true, input: beats[8] / SR, rate })
    render(p, LEAD)
    schedule(p, {
      output: (jump + LEAD) / SR,
      active: true,
      input: (beats[8] + LEAD * rate) / SR,
      rate,
    })
    const out = render(p, SR)
    const next = Math.round((beats[9] - beats[8]) / rate)
    expect(energy(out, 0)).toBeGreaterThan(0.9 * energy(out, next))
  })

  // As the library did: the deck reads nothing from a stopped stretcher's time.
  it('tells its input time only while it plays', async () => {
    const p = await processor(SR)
    feed(p, kickTrack(4).track)
    render(p, SR)
    expect(p.sent.filter((m) => m[0] === 'time')).toEqual([])
    schedule(p, { output: SR / SR + 0.01, active: true, input: 0, rate: 1.034 })
    render(p, SR)
    expect(p.sent.filter((m) => m[0] === 'time').length).toBeGreaterThan(0)
  })

  // A sync bend or a loop set on a playing deck carries on from where the stretcher is: starting
  // it again there would cut the sound with nothing to hide the cut.
  it('carries on without a step through a tempo change and a loop set while it plays', async () => {
    const p = await processor(SR)
    const tone = Float32Array.from({ length: 6 * SR }, (_, i) =>
      Math.sin((2 * Math.PI * 1000 * i) / SR),
    )
    feed(p, tone)
    schedule(p, { output: 0.1, active: true, input: 1, rate: 1.034 })
    render(p, SR)
    const bend = (SR + LEAD) / SR
    const there = 1 + (bend - 0.1) * 1.034
    schedule(p, { output: bend, active: true, input: there, rate: 1.02 })
    const bent = render(p, SR)
    const looped = (2 * SR + LEAD) / SR
    const here = there + (looped - bend) * 1.02
    schedule(p, {
      output: looped,
      active: true,
      input: here,
      rate: 1.02,
      loopStart: here - 0.5,
      loopEnd: here + 1,
    })
    const loopSet = render(p, SR)
    const step = (out: Float32Array): number =>
      Math.max(...out.subarray(1, 4000).map((v, i) => Math.abs(v - out[i])))
    const toneStep = (2 * Math.PI * 1000) / SR
    expect(step(bent)).toBeLessThan(1.2 * toneStep)
    expect(step(loopSet)).toBeLessThan(1.2 * toneStep)
  })
})

// The deck's window over the track, as the page feeds it to this worklet. Imported by a path
// the node tsconfig does not follow: the window is page code, typed against the DOM.
type Window = {
  refill(at: number, loop: null): boolean
  bufferSec(sec: number): number
}
const windowModule = '../src/renderer/src/lib/deckEngine/stretchWindow'
const windowOver = async (
  p: Processor,
  track: Float32Array,
): Promise<{ window: Window; ctx: { currentTime: number } }> => {
  const { createStretchWindow } = (await import(/* @vite-ignore */ windowModule)) as {
    createStretchWindow: (ctx: object, stretch: object, track: object) => Window
  }
  const clock = frames.get(p) as { frame: number }
  const ctx = {
    sampleRate: SR,
    state: 'running',
    baseLatency: 256 / SR,
    get currentTime() {
      return clock.frame / SR
    },
  }
  const stretch = {
    addBuffers: async (channels: Float32Array[]) => call(p, 'addBuffers', channels),
    dropBuffers: async (toSeconds?: number) => call(p, 'dropBuffers', toSeconds),
    schedule: (change: object) => call(p, 'schedule', change),
  }
  const window = createStretchWindow(ctx, stretch, {
    left: track,
    right: track,
    rate: SR,
    length: () => track.length,
    done: () => true,
  })
  return { window, ctx }
}

// The track samples each spectrum is made of, from the moment this is called.
const reads = (p: Processor): (() => number[][]) => {
  const wasm = p.wasmModule as unknown as Record<string, (...args: number[]) => number>
  const seek = wasm._seek
  const made: number[][] = []
  const counted = (...args: number[]) => {
    const memory = p.wasmModule.exports?.memory.buffer ?? p.wasmModule.HEAP8.buffer
    made.push([...new Float32Array(memory, p.buffersIn[0], p.bufferLength)])
    const result = seek(...args)
    wasm._seek = counted
    return result
  }
  wasm._seek = counted
  return () => made
}

describe('a key-locked jump outside the window', () => {
  // The window a far jump starts was put right after the old one in the worklet's count of its
  // samples, beginning on the target: the spectra that lead up to the jump read the old window's
  // tail, and the first kick after it was built from unrelated audio.
  it.each([
    ['far into the track', 50, 20],
    ['to just after its start, with silence before it', 0.05, 30],
  ])(
    'makes the spectra leading up to a jump %s of the track before the target',
    async (_, target, from) => {
      const p = await processor(SR)
      const track = Float32Array.from({ length: 60 * SR }, (_, i) => i + 1)
      const { window, ctx } = await windowOver(p, track)
      const rate = 1.034
      window.refill(from, null)
      schedule(p, { output: 0.1, active: true, input: window.bufferSec(from), rate })
      render(p, 300 * 128)

      expect(window.refill(target, null)).toBe(true)
      const jump = ctx.currentTime + LEAD / SR
      schedule(p, { output: jump, active: true, input: window.bufferSec(target), rate })
      render(p, LEAD)
      const made = reads(p)
      render(p, 128)

      const at = Math.round(target * SR)
      const spectra = made()
      expect(spectra.length).toBeGreaterThan(1)
      const read = spectra.flat()
      const off = read.filter((v) => v !== 0).map((v) => v - 1 - at)
      expect(Math.min(...off)).toBeGreaterThan(-0.5 * SR)
      expect(Math.max(...off)).toBeLessThan(0.5 * SR)
      // Silence only for what lies before the track's first sample.
      expect(read.filter((v) => v === 0).length > 0).toBe(at < 0.5 * SR)
    },
  )

  // A jump near the track's start leaves its window beginning before the first sample, in silence;
  // a second one to earlier still has its spectra lead up from before that.
  it('makes the spectra leading up to a second jump to the very start of the track and silence, as for the first', async () => {
    const p = await processor(SR)
    const track = Float32Array.from({ length: 60 * SR }, (_, i) => i + 1)
    const { window, ctx } = await windowOver(p, track)
    const rate = 1.034
    window.refill(30, null)
    schedule(p, { output: 0.1, active: true, input: window.bufferSec(30), rate })
    render(p, 300 * 128)
    window.refill(0.2, null)
    schedule(p, {
      output: ctx.currentTime + LEAD / SR,
      active: true,
      input: window.bufferSec(0.2),
      rate,
    })
    render(p, 100 * 128)

    window.refill(0.02, null)
    schedule(p, {
      output: ctx.currentTime + LEAD / SR,
      active: true,
      input: window.bufferSec(0.02),
      rate,
    })
    render(p, LEAD)
    const made = reads(p)
    render(p, 128)

    const read = made().flat()
    expect(read.length).toBeGreaterThan(0)
    expect(Math.max(...read)).toBeLessThan(0.5 * SR)
    expect(read.some((v) => v === 0)).toBe(true)
  })

  // A second jump landing just after where the first one's window begins has its spectra lead up
  // from before that window: it starts one of its own, as the first did.
  it("makes the spectra leading up to a second jump just past the first's window of the track before it", async () => {
    const p = await processor(SR)
    const track = Float32Array.from({ length: 60 * SR }, (_, i) => i + 1)
    const { window, ctx } = await windowOver(p, track)
    const rate = 1.034
    window.refill(20, null)
    schedule(p, { output: 0.1, active: true, input: window.bufferSec(20), rate })
    render(p, 300 * 128)
    window.refill(50, null)
    schedule(p, {
      output: ctx.currentTime + LEAD / SR,
      active: true,
      input: window.bufferSec(50),
      rate,
    })
    render(p, 100 * 128)

    const { LEAD_UP_SEC } = (await import(/* @vite-ignore */ windowModule)) as {
      LEAD_UP_SEC: number
    }
    const target = 50 - LEAD_UP_SEC + 0.05
    window.refill(target, null)
    schedule(p, {
      output: ctx.currentTime + LEAD / SR,
      active: true,
      input: window.bufferSec(target),
      rate,
    })
    render(p, LEAD)
    const made = reads(p)
    render(p, 128)

    const read = made().flat()
    const off = read.map((v) => v - 1 - Math.round(target * SR))
    expect(read.length).toBeGreaterThan(0)
    expect(Math.min(...off)).toBeGreaterThan(-0.5 * SR)
    expect(Math.max(...off)).toBeLessThan(0.5 * SR)
  })
})

// Every track loaded on a deck makes a stretcher. The library's process() always says it is still
// needed, so each one, its WASM instance with it, stayed alive in the mixer's context until the
// player was left. A deck letting go of one tells it to say so no more.
describe('a stretcher let go of', () => {
  it('stops asking the audio thread to keep it, and closes its port', async () => {
    const p = await processor(SR)
    feed(p, kickTrack(2).track)
    schedule(p, { output: 0.01, active: true, input: 0, rate: 1.034 })
    const quantum = () => p.process([[]], [[new Float32Array(128), new Float32Array(128)]])
    expect(quantum()).toBe(true)

    call(p, 'release')

    expect(quantum()).toBe(false)
    expect(p.closed).toBe(true)
  })
})

describe('the timing patch', () => {
  it('fails the build when the package no longer registers the processor it takes over, rather than ship it untimed', () => {
    expect(() => patchRegister('registerProcessor()')).toThrow(/signalsmith-stretch/)
  })

  it('fails the build when the package no longer replaces later changes the way it is fixed, rather than ship it unfixed', () => {
    expect(() => patchSchedule('registerProcessor()')).toThrow(/signalsmith-stretch/)
  })

  it('fails the build when the package no longer lists its worklet methods the way the release is added, rather than ship stretchers that are never let go of', () => {
    expect(() => patchRelease('registerProcessor()')).toThrow(/signalsmith-stretch/)
  })

  it('fails the build on another release of the package, whose fields the timing reads may have moved', () => {
    expect(() => checkVersion('1.3.3')).toThrow(/signalsmith-stretch 1\.3\.3/)
    expect(() => checkVersion('1.3.2')).not.toThrow()
  })
})

describe('the dev server`s worklet', () => {
  // A throw left the request open and became an unhandled rejection: the deck waited on a
  // module that never came, with nothing said.
  it('answers 500 with the reason when the worklet cannot be built', async () => {
    vi.resetModules()
    vi.doMock('signalsmith-stretch', () => ({
      default: async () => {
        new Blob(['registerProcessor()'])
      },
    }))
    try {
      const { stretchWorklet } = await import('./stretchWorklet')
      let handler: ((req: unknown, res: unknown) => Promise<void>) | undefined
      const server = { middlewares: { use: (_path: string, h: typeof handler) => (handler = h) } }
      ;(stretchWorklet().configureServer as (s: unknown) => void)(server)
      const res = { statusCode: 200, setHeader: vi.fn(), end: vi.fn() }

      await handler?.({}, res)

      expect(res.statusCode).toBe(500)
      expect(res.end).toHaveBeenCalledWith(expect.stringMatching(/registration was found 0 times/))
    } finally {
      vi.doUnmock('signalsmith-stretch')
      vi.resetModules()
    }
  })
})
