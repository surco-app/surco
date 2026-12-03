import type { Worker } from 'node:worker_threads'
import { createWorkerClient, type WorkerClient } from './workerClient'
import type { WorkerJob } from './workerJobs'

// Inference gets a thread of its own, started on the first track: in the analysis pool it held
// a slot for a second or more per track, so the sheet's beat grid, BPM and clicks queued behind
// the background indexer, and every pool thread loaded its own model session that was never
// freed. Ending the thread is what frees the session.
export function createEmbeddingThread(
  load: () => Promise<(() => Worker) | null>,
  inline: (job: WorkerJob) => Promise<unknown>,
) {
  let client: Promise<WorkerClient | null> | null = null
  let worker: Worker | null = null
  return {
    async embed(assetsDir: string, pcm: Float32Array): Promise<Float32Array> {
      const job: WorkerJob = { type: 'embedding', assetsDir, pcm }
      client ??= load().then((make) =>
        make
          ? createWorkerClient(() => {
              worker = make()
              return worker
            })
          : null,
      )
      const pending = client
      const ready = await pending
      if (pending !== client) throw new Error('embedding thread released')
      if (!ready) return (await inline(job)) as Float32Array
      // Main never reads the decoded track again, so it moves instead of being copied
      return (await ready.run(job, [pcm.buffer as ArrayBuffer])) as Float32Array
    },
    release() {
      client = null
      const ending = worker
      worker = null
      void ending?.terminate()
    },
  }
}
