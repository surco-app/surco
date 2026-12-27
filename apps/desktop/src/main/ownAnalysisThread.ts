import type { Worker } from 'node:worker_threads'
import type { OwnAnalysisJob, OwnAnalysisRun } from './ownAnalysis'
import type { AnalysisWaves } from './rekordboxWaveWrite'
import { createWorkerClient, type WorkerClient } from './workerClient'
import type { WorkerJob } from './workerJobs'

interface Thread {
  client: Promise<WorkerClient | null>
  worker: Worker | null
  busy: number
  released: boolean
  // Used by an own analysis, whose run ends it; one started only for a save's waves has no run
  // to end it, and ends itself once idle.
  analyses: boolean
}

// An analysis holds its thread through two ffmpeg decodes and every waveform, up to minutes a
// track: in the analysis pool, one thread below 8 cores, the selected track's BPM and key, the
// cue editor's waveforms and a conversion's tags waited behind it. So it gets a thread of its
// own, started on the first analysis, as the embedding thread is; ending it once a run is over
// gives back the samples it held. Today's waves of a relocated save, a whole decode too, are
// drawn on it as well, one job at a time with the analyses. A job runs to its end on the thread
// it was asked of: released meanwhile, that thread ends once its own jobs are done.
export function createOwnAnalysisThread(
  load: () => Promise<(() => Worker) | null>,
  inline: (job: WorkerJob) => Promise<unknown>,
) {
  let current: Thread | null = null
  const open = (): Thread => {
    const thread: Thread = {
      client: Promise.resolve(null),
      worker: null,
      busy: 0,
      released: false,
      analyses: false,
    }
    thread.client = load().then((make) =>
      make
        ? createWorkerClient(() => {
            thread.worker = make()
            return thread.worker
          })
        : null,
    )
    return thread
  }
  const end = (thread: Thread): void => {
    if (thread.busy > 0 || !thread.released) return
    const ending = thread.worker
    thread.worker = null
    void ending?.terminate()
  }
  const release = (thread: Thread): void => {
    if (current === thread) current = null
    thread.released = true
    end(thread)
  }
  const send = async (job: WorkerJob): Promise<unknown> => {
    current ??= open()
    const thread = current
    if (job.type === 'ownAnalysis') thread.analyses = true
    thread.busy++
    try {
      const ready = await thread.client
      return ready ? await ready.run(job) : await inline(job)
    } finally {
      thread.busy--
      if (!thread.analyses && thread.busy === 0) release(thread)
      else end(thread)
    }
  }
  return {
    run: async (analysis: OwnAnalysisJob): Promise<OwnAnalysisRun | null> =>
      (await send({ type: 'ownAnalysis', ...analysis })) as OwnAnalysisRun | null,
    waves: async (job: OwnAnalysisJob): Promise<AnalysisWaves | null> =>
      (await send({ type: 'analysisWaves', ...job })) as AnalysisWaves | null,
    release() {
      if (current) release(current)
    },
  }
}
