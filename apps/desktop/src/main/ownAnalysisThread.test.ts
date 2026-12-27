import { EventEmitter } from 'node:events'
import type { Worker } from 'node:worker_threads'
import { describe, expect, it, vi } from 'vitest'
import type { OwnAnalysisJob } from './ownAnalysis'
import { createOwnAnalysisThread } from './ownAnalysisThread'

const JOB: OwnAnalysisJob = {
  input: '/m/a.wav',
  ffmpegPath: '/bin/ffmpeg',
  sampleRate: 44100,
  shiftMs: 0,
  durationMs: 1000,
}

// Answers each job only when the test says so, so what is in flight can be counted.
function fakeWorker() {
  const w = new EventEmitter() as EventEmitter & {
    postMessage: ReturnType<typeof vi.fn>
    terminate: ReturnType<typeof vi.fn>
    answer: () => void
  }
  const waiting: number[] = []
  w.postMessage = vi.fn((message: { id: number }) => void waiting.push(message.id))
  w.answer = () => w.emit('message', { id: waiting.shift(), ok: true, result: null })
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
  const thread = createOwnAnalysisThread(async () => make, vi.fn())
  return { thread, make, workers }
}

describe('createOwnAnalysisThread', () => {
  // With the setting off no analysis ever runs, and Surco must not start a thread it did not
  // start before.
  it('starts its own thread on the first analysis only and reuses it', async () => {
    const { thread, make, workers } = setup()
    expect(make).not.toHaveBeenCalled()

    const first = thread.run(JOB)
    await vi.waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalledTimes(1))
    workers[0].answer()
    await first
    const second = thread.run(JOB)
    await vi.waitFor(() => expect(workers[0].postMessage).toHaveBeenCalledTimes(2))
    workers[0].answer()
    await second

    expect(make).toHaveBeenCalledTimes(1)
    expect(workers[0].postMessage.mock.calls[0][0].job).toEqual({ type: 'ownAnalysis', ...JOB })
  })

  // An analysis holds hundreds of megabytes of samples: two at once on the thread would double
  // them.
  it('runs one analysis at a time on its thread', async () => {
    const { thread, workers } = setup()
    const first = thread.run(JOB)
    const second = thread.run({ ...JOB, input: '/m/b.wav' })
    await vi.waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(workers[0].postMessage).toHaveBeenCalledTimes(1)
    workers[0].answer()
    await vi.waitFor(() => expect(workers[0].postMessage).toHaveBeenCalledTimes(2))
    workers[0].answer()
    await Promise.all([first, second])
  })

  it('ends the thread on release and starts a new one for the next analysis', async () => {
    const { thread, make, workers } = setup()
    const first = thread.run(JOB)
    await vi.waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalledTimes(1))
    workers[0].answer()
    await first

    thread.release()

    expect(workers[0].terminate).toHaveBeenCalled()
    const next = thread.run(JOB)
    await vi.waitFor(() => expect(workers[1]?.postMessage).toHaveBeenCalledTimes(1))
    workers[1].answer()
    await next
    expect(make).toHaveBeenCalledTimes(2)
  })

  // Today's waves of a relocated save hold a whole decode of samples too: on the analysis pool
  // they would stand beside the BPM and the editor's waveforms, on this thread one at a time.
  it("draws today's waves on the same thread, one job at a time with the analyses", async () => {
    const { thread, make, workers } = setup()
    const analysis = thread.run(JOB)
    const waves = thread.waves(JOB)
    await vi.waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalledTimes(1))
    workers[0].answer()
    await vi.waitFor(() => expect(workers[0].postMessage).toHaveBeenCalledTimes(2))
    workers[0].answer()
    await Promise.all([analysis, waves])
    expect(make).toHaveBeenCalledTimes(1)
    expect(workers[0].postMessage.mock.calls[1][0].job).toEqual({ type: 'analysisWaves', ...JOB })
  })

  // The own analyses release the thread once their run is over, which may come while a save's
  // waves are being drawn: ended then, the save would be refused.
  it('ends the thread on a release only once the job under way is done', async () => {
    const { thread, workers } = setup()
    const waves = thread.waves(JOB)
    await vi.waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalledTimes(1))
    thread.release()
    expect(workers[0].terminate).not.toHaveBeenCalled()
    workers[0].answer()
    await waves
    expect(workers[0].terminate).toHaveBeenCalled()
  })

  // Released while it still waits for its thread to start, a save's waves are drawn there all
  // the same: thrown away, the save would be refused as if the file had no wave.
  it('draws a job asked just before a release on the thread it was asked of', async () => {
    const { thread, workers } = setup()
    const waves = thread.waves(JOB)
    thread.release()
    await vi.waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalledTimes(1))
    workers[0].answer()
    await expect(waves).resolves.toBeNull()
    expect(workers[0].terminate).toHaveBeenCalled()
  })

  // A thread released while busy ends with its own last job, not with the next thread's.
  it('ends a released thread once its own jobs are done, whatever the next thread runs', async () => {
    const { thread, workers } = setup()
    const first = thread.run(JOB)
    await vi.waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalledTimes(1))
    thread.release()
    const next = thread.run(JOB)
    await vi.waitFor(() => expect(workers[1]?.postMessage).toHaveBeenCalledTimes(1))
    workers[0].answer()
    await first
    expect(workers[0].terminate).toHaveBeenCalled()
    expect(workers[1].terminate).not.toHaveBeenCalled()
    workers[1].answer()
    await next
  })

  // The own analyses release the thread when their run is over; a thread started only for a
  // save's waves has no run to end it, and would keep its samples for good.
  it('ends a thread started only for waves once it is idle', async () => {
    const { thread, workers } = setup()
    const waves = thread.waves(JOB)
    await vi.waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalledTimes(1))
    workers[0].answer()
    await waves
    expect(workers[0].terminate).toHaveBeenCalled()
  })

  it('leaves to the run of analyses a thread they use, waves drawn in between', async () => {
    const { thread, workers } = setup()
    const analysis = thread.run(JOB)
    await vi.waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalledTimes(1))
    workers[0].answer()
    await analysis
    const waves = thread.waves(JOB)
    await vi.waitFor(() => expect(workers[0].postMessage).toHaveBeenCalledTimes(2))
    workers[0].answer()
    await waves
    expect(workers[0].terminate).not.toHaveBeenCalled()
  })

  it('runs inline where there is no worker bundle, as under test', async () => {
    const inline = vi.fn(async () => null)
    const thread = createOwnAnalysisThread(async () => null, inline)

    await thread.run(JOB)

    expect(inline).toHaveBeenCalledWith({ type: 'ownAnalysis', ...JOB })
  })
})
