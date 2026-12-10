import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deckPcmUrl } from '../../../../shared/media'
import { MAX_VOICE_FRAMES } from './elementVoice'
import {
  type DeckPcm,
  DecodeLetGo,
  type FillingPcm,
  loadDeckPcm,
  TooLongForMemory,
} from './loadDeckPcm'

// Interleaved stereo as main sends it: left frame i is i + 0.25, right is -(i + 0.5), so a
// frame read one sample off or a channel swapped shows at once.
function interleaved(frames: number): Uint8Array {
  const f = new Float32Array(frames * 2)
  for (let i = 0; i < frames; i++) {
    f[2 * i] = i + 0.25
    f[2 * i + 1] = -(i + 0.5)
  }
  return new Uint8Array(f.buffer)
}

// Cut where the network cuts, which is anywhere: inside a float and between a frame's two
// samples alike.
function cut(bytes: Uint8Array, sizes: number[]): Uint8Array[] {
  const out: Uint8Array[] = []
  let at = 0
  for (let i = 0; at < bytes.length; i++) {
    const size = sizes[i % sizes.length]
    out.push(bytes.slice(at, at + size))
    at += size
  }
  return out
}

interface Served {
  cancelled: boolean
  push: (chunk: Uint8Array) => void
  fail: (err: Error) => void
  end: () => void
}

function serve(status = 200): Served {
  const served: Served = { cancelled: false, push: () => {}, fail: () => {}, end: () => {} }
  // Chromium's fetch body is a byte stream.
  const body = new ReadableStream({
    type: 'bytes',
    start(controller) {
      served.push = (chunk) => controller.enqueue(chunk as Uint8Array<ArrayBuffer>)
      served.fail = (err) => controller.error(err)
      served.end = () => controller.close()
    },
    cancel() {
      served.cancelled = true
    },
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, { status })),
  )
  return served
}

// Stands for Chromium's AudioBuffer: its channels are the arrays getChannelData hands out, the
// storage the voice plays.
class FakeAudioBuffer {
  static made: FakeAudioBuffer[] = []
  readonly numberOfChannels: number
  readonly length: number
  readonly sampleRate: number
  readonly channels: Float32Array[]
  constructor(o: { numberOfChannels: number; length: number; sampleRate: number }) {
    this.numberOfChannels = o.numberOfChannels
    this.length = o.length
    this.sampleRate = o.sampleRate
    this.channels = Array.from({ length: o.numberOfChannels }, () => new Float32Array(o.length))
    FakeAudioBuffer.made.push(this)
  }
  getChannelData(c: number): Float32Array {
    return this.channels[c]
  }
}

beforeEach(() => {
  FakeAudioBuffer.made = []
  vi.stubGlobal('AudioBuffer', FakeAudioBuffer)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function expectFrames(pcm: DeckPcm, frames: number): void {
  expect(pcm.frames).toBe(frames)
  expect(pcm.buffer.length).toBeGreaterThanOrEqual(frames)
  const [left, right] = [pcm.buffer.getChannelData(0), pcm.buffer.getChannelData(1)]
  for (let i = 0; i < frames; i++) {
    expect(left[i]).toBe(i + 0.25)
    expect(right[i]).toBe(-(i + 0.5))
  }
}

describe('loadDeckPcm', () => {
  // The voice plays left and right as given: a frame read across two chunks one sample off
  // would swap the channels and shift every sample after it.
  it('splits a body cut anywhere into its left and right channels', async () => {
    const served = serve()
    const loading = loadDeckPcm('/m/a.flac', 48000, new AbortController().signal, 0.02)
    for (const chunk of cut(interleaved(1000), [3, 5, 7, 13, 1, 8, 16, 2])) served.push(chunk)
    served.end()

    const pcm = await loading

    expectFrames(pcm, 1000)
    expect(pcm.buffer.sampleRate).toBe(48000)
    expect(fetch).toHaveBeenCalledWith(deckPcmUrl('/m/a.flac', 48000), {
      signal: expect.any(AbortSignal),
    })
  })

  // A file gone or one ffmpeg cannot read answers 200 and then fails in the body: the deck
  // must hear that as a failed load, not hold half a track.
  it('fails when the body fails partway', async () => {
    const served = serve()
    const loading = loadDeckPcm('/m/gone.flac', 48000, new AbortController().signal, 0.02)
    served.push(interleaved(10))
    served.fail(new Error('deck decode failed'))

    await expect(loading).rejects.toThrow('deck decode failed')
  })

  // A save landing over the track has main let go of the decode, and the body ends inside a
  // frame, which no finished decode does: the deck takes it for let go of, not a file it could
  // not read, and decodes it again on its next use.
  it('fails as let go of when the body ends inside a frame', async () => {
    const served = serve()
    const loading = loadDeckPcm('/m/a.flac', 48000, new AbortController().signal, 0.02)
    served.push(interleaved(10))
    served.push(new Uint8Array(4))
    served.end()

    await expect(loading).rejects.toBeInstanceOf(DecodeLetGo)
  })

  it('fails when the request is refused', async () => {
    serve(403)

    await expect(
      loadDeckPcm('/m/a.flac', 48000, new AbortController().signal, 0.02),
    ).rejects.toThrow(/403/)
  })

  // Another track put on the deck abandons this one: the reader is let go, which is what tells
  // main to stop ffmpeg, and nothing of the old track is handed on.
  it('cancels its reader and rejects as aborted when the load is abandoned mid-stream', async () => {
    const served = serve()
    const abort = new AbortController()
    const loading = loadDeckPcm('/m/a.flac', 48000, abort.signal, 0.02)
    served.push(interleaved(10))
    await new Promise((resolve) => setTimeout(resolve, 0))

    abort.abort()

    await expect(loading).rejects.toMatchObject({ name: 'AbortError' })
    expect(served.cancelled).toBe(true)
  })

  // Decoded data is about 150 MB a deck for seven minutes: held as chunks, split parts, joined
  // channels and then a copy in the voice's buffer, the renderer kept two and a half times that.
  it('writes the stream straight into one buffer sized from the known length, with room to spare', async () => {
    const served = serve()
    const loading = loadDeckPcm('/m/a.flac', 1000, new AbortController().signal, 1.5)
    for (const chunk of cut(interleaved(1500), [3, 5, 7, 13, 1, 8, 16, 2])) served.push(chunk)
    served.end()

    const pcm = await loading

    expect(FakeAudioBuffer.made).toHaveLength(1)
    expect(pcm.buffer).toBe(FakeAudioBuffer.made[0])
    expect(pcm.buffer.length).toBeGreaterThan(1500)
    expect(pcm.buffer.length).toBeLessThanOrEqual(1500 + 1000 * 2)
    expectFrames(pcm, 1500)
  })

  // A length known to the program can be longer than what ffmpeg decodes: the deck plays what
  // came, and ends where it ends.
  it('counts only the frames that came when the stream is shorter than the length known', async () => {
    const served = serve()
    const loading = loadDeckPcm('/m/a.flac', 1000, new AbortController().signal, 5)
    served.push(interleaved(1200))
    served.end()

    const pcm = await loading

    expect(FakeAudioBuffer.made).toHaveLength(1)
    expectFrames(pcm, 1200)
  })

  it('grows once, keeping every frame, when the stream runs past the length known', async () => {
    const served = serve()
    const loading = loadDeckPcm('/m/a.flac', 1000, new AbortController().signal, 1)
    for (const chunk of cut(interleaved(4000), [999, 1001])) served.push(chunk)
    served.end()

    const pcm = await loading

    expect(FakeAudioBuffer.made).toHaveLength(2)
    expect(pcm.buffer).toBe(FakeAudioBuffer.made[1])
    expectFrames(pcm, 4000)
  })

  it('loads a track whose length nobody knows', async () => {
    const served = serve()
    const loading = loadDeckPcm('/m/a.flac', 1000, new AbortController().signal, 0)
    for (const chunk of cut(interleaved(3000), [4096])) served.push(chunk)
    served.end()

    expectFrames(await loading, 3000)
  })

  // The room is never written past what comes, but it is what the deck may come to hold: at
  // 96 kHz a cap in seconds gave a track of unknown length twice the room it has at 44.1 kHz.
  it.each([44_100, 48_000, 96_000])(
    'gives a track whose length nobody knows room for the same frames at %i Hz',
    async (rate) => {
      // Only the length is looked at: the room itself is hundreds of MB.
      class Lean extends FakeAudioBuffer {
        constructor(o: { numberOfChannels: number; length: number; sampleRate: number }) {
          super({ ...o, length: 0 })
          Object.defineProperty(this, 'length', { value: o.length })
          this.channels.splice(0, 2, new Float32Array(8192), new Float32Array(8192))
        }
      }
      vi.stubGlobal('AudioBuffer', Lean)
      const served = serve()
      const loading = loadDeckPcm('/m/a.flac', rate, new AbortController().signal, 0)
      served.push(interleaved(3000))
      served.end()

      await loading
      expect(FakeAudioBuffer.made).toHaveLength(1)
      expect(FakeAudioBuffer.made[0].length).toBe(MAX_VOICE_FRAMES + rate)
    },
  )

  // A set no one knows the length of, or one the collection has wrong, decoded on without a
  // limit: an hour was over a gigabyte in the renderer. Past the cap it is let go of, ffmpeg
  // stopped, for the deck to stream it instead.
  it.each([
    ['nobody knows', 0],
    ['is said to be 10 s', 10],
  ])(
    'stops a track whose length %s once it runs past the frames a deck holds',
    async (_how, seconds) => {
      class Lean extends FakeAudioBuffer {
        constructor(o: { numberOfChannels: number; length: number; sampleRate: number }) {
          super({ ...o, length: 0 })
          Object.defineProperty(this, 'length', { value: o.length })
          this.channels.splice(0, 2, new Float32Array(8), new Float32Array(8))
        }
      }
      vi.stubGlobal('AudioBuffer', Lean)
      const served = serve()
      const loading = loadDeckPcm('/m/set.flac', 44_100, new AbortController().signal, seconds)
      const chunkFrames = 1 << 20
      for (let sent = 0; sent <= MAX_VOICE_FRAMES; sent += chunkFrames)
        served.push(new Uint8Array(chunkFrames * 8))
      served.end()

      await expect(loading).rejects.toBeInstanceOf(TooLongForMemory)
      expect(served.cancelled).toBe(true)
    },
  )

  // Chunks the stream allocates for each read, and the joins and slices made of them, were freed
  // memory the renderer kept resident beside the track.
  it('reads the stream into one buffer of its own, reused for every read', async () => {
    const served = serve()
    const getReader = vi.spyOn(ReadableStream.prototype, 'getReader')
    const reads = vi.spyOn(ReadableStreamBYOBReader.prototype, 'read')
    const loading = loadDeckPcm('/m/a.flac', 1000, new AbortController().signal, 2)
    for (const chunk of cut(interleaved(1500), [3, 5, 7, 13, 1, 8, 16, 2])) served.push(chunk)
    served.end()

    expectFrames(await loading, 1500)
    expect(getReader).toHaveBeenCalledWith({ mode: 'byob' })
    const sizes = new Set(reads.mock.calls.map(([view]) => (view as Uint8Array).buffer.byteLength))
    expect(sizes.size).toBe(1)
  })

  // A deck plays the track while it is still decoded into: PLAY waited 1.8 s for a whole five
  // minutes from a NAS before. What it is handed is the buffer the decode writes, never a copy,
  // and how far the decode got in it.
  it('hands out the buffer it writes, telling after each read how far it got and when it is done', async () => {
    const served = serve()
    const seen: { frames: number; done: boolean }[] = []
    let view: FillingPcm | undefined
    const loading = loadDeckPcm('/m/a.flac', 1000, new AbortController().signal, 3, (pcm) => {
      view = pcm
      seen.push({ frames: pcm.frames, done: pcm.done })
    })
    served.push(interleaved(1000))
    await new Promise((resolve) => setTimeout(resolve, 0))
    let whole = false
    void view?.whole.then(() => {
      whole = true
    })
    await Promise.resolve()
    expect(whole).toBe(false)
    served.push(interleaved(1000).slice(0, 4000))
    served.end()
    const pcm = await loading
    await Promise.resolve()

    expect(seen).toEqual([
      { frames: 1000, done: false },
      { frames: 1500, done: false },
    ])
    expect(view?.buffer).toBe(pcm.buffer)
    expect(view?.frames).toBe(pcm.frames)
    expect(view?.done).toBe(true)
    expect(whole).toBe(true)
  })

  // A collection's length is rounded and an MP3's an estimate: a decode outgrowing the buffer
  // the deck already plays costs a seam when it is swapped for a whole one, so the room has a
  // share of the length to spare as well as a second. Pages never written are not resident.
  it('gives a known length 5 % and a second of room', async () => {
    const served = serve()
    const loading = loadDeckPcm('/m/a.flac', 1000, new AbortController().signal, 100, () => {})
    served.end()

    await loading
    expect(FakeAudioBuffer.made[0].length).toBe(100_000 + 5000 + 1000)
  })

  // A track whose length nobody knows may be a set that never fits: a deck playing it as it
  // decodes would be cut off at the cap. Handed on whole, it streams instead from the start.
  it.each([
    ['nobody knows', 0],
    ['is past what a deck holds', MAX_VOICE_FRAMES / 1000 + 1],
  ])('hands nothing out for a track whose length %s', async (_how, seconds) => {
    class Lean extends FakeAudioBuffer {
      constructor(o: { numberOfChannels: number; length: number; sampleRate: number }) {
        super({ ...o, length: 0 })
        Object.defineProperty(this, 'length', { value: o.length })
        this.channels.splice(0, 2, new Float32Array(8192), new Float32Array(8192))
      }
    }
    vi.stubGlobal('AudioBuffer', Lean)
    const served = serve()
    const handOut = vi.fn()
    const loading = loadDeckPcm('/m/a.flac', 1000, new AbortController().signal, seconds, handOut)
    served.push(interleaved(1000))
    served.end()

    expectFrames(await loading, 1000)
    expect(handOut).not.toHaveBeenCalled()
  })

  // Past the room the decode goes on in a buffer of its own: the one handed out keeps what it
  // holds and never reads done, and the deck takes the whole track the decode resolves with.
  it('stops telling of the buffer handed out once the decode outgrows it, and resolves with every frame', async () => {
    const served = serve()
    let view: FillingPcm | undefined
    const handOut = vi.fn((pcm: FillingPcm) => {
      view = pcm
    })
    const loading = loadDeckPcm('/m/a.flac', 1000, new AbortController().signal, 1, handOut)
    served.push(interleaved(2000))
    await new Promise((resolve) => setTimeout(resolve, 0))
    served.push(interleaved(4000).slice(2000 * 8))
    served.end()

    const pcm = await loading

    expectFrames(pcm, 4000)
    expect(handOut).toHaveBeenCalledTimes(1)
    expect(view?.buffer).not.toBe(pcm.buffer)
    expect(view?.frames).toBe(2000)
    expect(view?.done).toBe(false)
  })

  // Said to fit, a set that runs past the frames a deck holds still fails as too long, which
  // has the deck stream it, whatever it handed out before.
  it('fails as too long for memory after handing out a track that runs past what a deck holds', async () => {
    class Lean extends FakeAudioBuffer {
      constructor(o: { numberOfChannels: number; length: number; sampleRate: number }) {
        super({ ...o, length: 0 })
        Object.defineProperty(this, 'length', { value: o.length })
        this.channels.splice(0, 2, new Float32Array(8), new Float32Array(8))
      }
    }
    vi.stubGlobal('AudioBuffer', Lean)
    const served = serve()
    const handOut = vi.fn()
    const loading = loadDeckPcm('/m/set.flac', 44_100, new AbortController().signal, 10, handOut)
    const chunkFrames = 1 << 20
    for (let sent = 0; sent <= MAX_VOICE_FRAMES; sent += chunkFrames)
      served.push(new Uint8Array(chunkFrames * 8))
    served.end()

    await expect(loading).rejects.toBeInstanceOf(TooLongForMemory)
    expect(handOut).toHaveBeenCalled()
    expect(served.cancelled).toBe(true)
  })
})
