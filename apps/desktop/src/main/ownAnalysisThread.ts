import type { Worker } from 'node:worker_threads'
import type { OwnAnalysisJob, OwnAnalysisRun } from './ownAnalysis'
import type { AnalysisWaves } from './rekordboxWaveWrite'
import { createWorkerClient, type WorkerClient } from './workerClient'
import type { WorkerJob } from './workerJobs'

// An analysis holds its thread through two ffmpeg decodes and every waveform, up to minutes a
// track: in the analysis pool, one thread below 8 cores, the selected track's BPM and key, the
// cue editor's waveforms and a conversion's tags waited behind it. So it gets a thread of its
// own, started on the first analysis, as the embedding thread is; ending it once a run is over
// gives back the samples it held. Today's waves of a relocated save, a whole decode too, are
// drawn on it as well, one job at a time with the analyses.
export function createOwnAnalysisThread(
  load: () => Promise<(() => Worker) | null>,
  inline: (job: WorkerJob) => Promise<unknown>,
) {
  let client: Promise<WorkerClient | null> | null = null
  let worker: Worker | null = null
  let busy = 0
  // A release while a job is under way ends that thread once the job is done: the own
  // analyses release it when their run is over, which may come while a save's waves are drawn.
  const ending = new Set<Worker>()
  const end = (): void => {
    if (busy > 0) return
    for (const w of ending) void w.terminate()
    ending.clear()
  }
  const send = async (job: WorkerJob): Promise<unknown> => {
    client ??= load().then((make) =>
      make
        ? createWorkerClient(() => {
            worker = make()
            return worker
          })
        : null,
    )
    const pending = client
    busy++
    try {
      const ready = await pending
      if (pending !== client) throw new Error('own analysis thread released')
      if (!ready) return await inline(job)
      return await ready.run(job)
    } finally {
      busy--
      end()
    }
  }
  return {
    run: async (analysis: OwnAnalysisJob): Promise<OwnAnalysisRun | null> =>
      (await send({ type: 'ownAnalysis', ...analysis })) as OwnAnalysisRun | null,
    waves: async (job: OwnAnalysisJob): Promise<AnalysisWaves | null> =>
      (await send({ type: 'analysisWaves', ...job })) as AnalysisWaves | null,
    release() {
      client = null
      if (worker) ending.add(worker)
      worker = null
      end()
    },
  }
}
