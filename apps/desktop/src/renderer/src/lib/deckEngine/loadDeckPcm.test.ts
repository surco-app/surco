import { afterEach, describe, expect, it, vi } from 'vitest'
import { deckPcmUrl } from '../../../../shared/media'
import { loadDeckPcm } from './loadDeckPcm'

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

function serve(headers: Record<string, string> = {}, status = 200): Served {
  const served: Served = { cancelled: false, push: () => {}, fail: () => {}, end: () => {} }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      served.push = (chunk) => controller.enqueue(chunk)
      served.fail = (err) => controller.error(err)
      served.end = () => controller.close()
    },
    cancel() {
      served.cancelled = true
    },
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, { status, headers })),
  )
  return served
}

afterEach(() => {
  vi.unstubAllGlobals()
})

function expectFrames(pcm: { left: Float32Array; right: Float32Array }, frames: number): void {
  expect(pcm.left).toHaveLength(frames)
  expect(pcm.right).toHaveLength(frames)
  for (let i = 0; i < frames; i++) {
    expect(pcm.left[i]).toBe(i + 0.25)
    expect(pcm.right[i]).toBe(-(i + 0.5))
  }
}

describe('loadDeckPcm', () => {
  // The voice plays left and right as given: a frame read across two chunks one sample off
  // would swap the channels and shift every sample after it.
  it('splits a body cut anywhere into its left and right channels', async () => {
    const served = serve()
    const loading = loadDeckPcm('/m/a.flac', 48000, new AbortController().signal)
    for (const chunk of cut(interleaved(1000), [3, 5, 7, 13, 1, 8, 16, 2])) served.push(chunk)
    served.end()

    const pcm = await loading

    expectFrames(pcm, 1000)
    expect(pcm.sampleRate).toBe(48000)
    expect(fetch).toHaveBeenCalledWith(deckPcmUrl('/m/a.flac', 48000), {
      signal: expect.any(AbortSignal),
    })
  })

  // A body that says its length is read straight into channels of that size, never grown.
  it('reads a body of a declared length into channels of that length', async () => {
    const bytes = interleaved(777)
    const served = serve({ 'Content-Length': String(bytes.length) })
    const loading = loadDeckPcm('/m/a.flac', 44100, new AbortController().signal)
    for (const chunk of cut(bytes, [11, 4096, 9])) served.push(chunk)
    served.end()

    expectFrames(await loading, 777)
  })

  // A file gone or one ffmpeg cannot read answers 200 and then fails in the body: the deck
  // must hear that as a failed load, not hold half a track.
  it('fails when the body fails partway', async () => {
    const served = serve()
    const loading = loadDeckPcm('/m/gone.flac', 48000, new AbortController().signal)
    served.push(interleaved(10))
    served.fail(new Error('deck decode failed'))

    await expect(loading).rejects.toThrow('deck decode failed')
  })

  it('fails when the request is refused', async () => {
    serve({}, 403)

    await expect(loadDeckPcm('/m/a.flac', 48000, new AbortController().signal)).rejects.toThrow(
      /403/,
    )
  })

  // Another track put on the deck abandons this one: the reader is let go, which is what tells
  // main to stop ffmpeg, and nothing of the old track is handed on.
  it('cancels its reader and rejects as aborted when the load is abandoned mid-stream', async () => {
    const served = serve()
    const abort = new AbortController()
    const loading = loadDeckPcm('/m/a.flac', 48000, abort.signal)
    served.push(interleaved(10))
    await new Promise((resolve) => setTimeout(resolve, 0))

    abort.abort()

    await expect(loading).rejects.toMatchObject({ name: 'AbortError' })
    expect(served.cancelled).toBe(true)
  })
})
