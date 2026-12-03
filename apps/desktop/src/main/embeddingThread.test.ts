import { EventEmitter } from 'node:events'
import type { Worker } from 'node:worker_threads'
import { describe, expect, it, vi } from 'vitest'
import { createEmbeddingThread } from './embeddingThread'

function fakeWorker() {
  const w = new EventEmitter() as EventEmitter & {
    postMessage: ReturnType<typeof vi.fn>
    terminate: ReturnType<typeof vi.fn>
  }
  w.postMessage = vi.fn((message: { id: number }) =>
    queueMicrotask(() =>
      w.emit('message', { id: message.id, ok: true, result: new Float32Array(1024) }),
    ),
  )
  w.terminate = vi.fn(async () => 0)
  return w
}

const setup = () => {
  const workers: ReturnType<typeof fakeWorker>[] = []
  const make = vi.fn(() => {
    const w = fakeWorker()
    workers.push(w)
    return w as unknown as Worker
  })
  const thread = createEmbeddingThread(async () => make, vi.fn())
  return { thread, make, workers }
}

describe('createEmbeddingThread', () => {
  // The analysis pool serves the sheet's beat grid, BPM and clicks; a second of inference per
  // track in one of its slots made those wait behind the background indexer.
  it('starts its own thread on the first track only and reuses it', async () => {
    const { thread, make } = setup()
    expect(make).not.toHaveBeenCalled()

    await thread.embed('/assets', new Float32Array(32000))
    await thread.embed('/assets', new Float32Array(32000))

    expect(make).toHaveBeenCalledTimes(1)
  })

  // A whole track at 16 kHz is tens of megabytes; copying it per track doubles the memory
  // the indexer holds for nothing, since main never reads it again.
  it('hands the decoded audio over to the thread instead of copying it', async () => {
    const { thread, workers } = setup()
    const pcm = new Float32Array(32000)

    await thread.embed('/assets', pcm)

    expect(workers[0].postMessage.mock.calls[0][1]).toEqual([pcm.buffer])
  })

  // The model session lives as long as its thread; switching the feature off must give
  // that memory back.
  it('ends the thread on release and starts a new one for the next track', async () => {
    const { thread, make, workers } = setup()
    await thread.embed('/assets', new Float32Array(32000))

    thread.release()

    expect(workers[0].terminate).toHaveBeenCalled()
    await thread.embed('/assets', new Float32Array(32000))
    expect(make).toHaveBeenCalledTimes(2)
  })

  it('runs inline where there is no worker bundle, as under test', async () => {
    const inline = vi.fn(async () => new Float32Array(1024))
    const thread = createEmbeddingThread(async () => null, inline)
    const pcm = new Float32Array(32000)

    await thread.embed('/assets', pcm)

    expect(inline).toHaveBeenCalledWith({ type: 'embedding', assetsDir: '/assets', pcm })
  })
})
