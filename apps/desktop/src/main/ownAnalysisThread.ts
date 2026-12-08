import type { Worker } from 'node:worker_threads'
import type { OwnAnalysisJob, OwnAnalysisRun } from './ownAnalysis'
import { createWorkerClient, type WorkerClient } from './workerClient'
import type { WorkerJob } from './workerJobs'

// An analysis holds its thread through two ffmpeg decodes and every waveform, up to minutes a
// track: in the analysis pool, one thread below 8 cores, the selected track's BPM and key, the
// cue editor's waveforms and a conversion's tags waited behind it. So it gets a thread of its
// own, started on the first analysis, as the embedding thread is; ending it once a run is over
// gives back the samples it held.
export function createOwnAnalysisThread(
  load: () => Promise<(() => Worker) | null>,
  inline: (job: WorkerJob) => Promise<unknown>,
) {
  let client: Promise<WorkerClient | null> | null = null
  let worker: Worker | null = null
  return {
    async run(analysis: OwnAnalysisJob): Promise<OwnAnalysisRun | null> {
      const job: WorkerJob = { type: 'ownAnalysis', ...analysis }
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
      if (pending !== client) throw new Error('own analysis thread released')
      if (!ready) return (await inline(job)) as OwnAnalysisRun | null
      return (await ready.run(job)) as OwnAnalysisRun | null
    },
    release() {
      client = null
      const ending = worker
      worker = null
      void ending?.terminate()
    },
  }
}
