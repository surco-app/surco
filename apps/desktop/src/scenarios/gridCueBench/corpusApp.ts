import { beatGrid } from '../../main/anlz'
import { ffmpegPath } from '../../main/binaries'
import { measureGridAudit, probeDuration, probeProperties } from '../../main/ffmpeg'
import { runOwnAnalysis } from '../../main/ownAnalysis'
import { openRekordboxDb } from '../../main/rekordboxDb'
import { ownAnalysisRunner } from '../../main/rekordboxOwnAnalysed'
import { rekordboxShiftOfFile } from '../../main/rekordboxTimeline'
import { TEMPO_SAMPLE_RATE } from '../../main/tempo'
import type { GridSignals } from '../../shared/gridSure'
import type { CorpusApp } from './corpus'

// The app's own functions behind the corpus script, apart from corpus.ts so its tests load
// nothing that needs Electron. Each one reads: the database opens read-only, the decodes write
// to a pipe, and Surco's own analysis is built in memory and never put in place.
export function corpusApp(engine: string): CorpusApp {
  return {
    openDb: (path) => openRekordboxDb(path, { readonly: true }),
    measureGridAudit,
    shiftOfFile: rekordboxShiftOfFile,
    // The path a track added to rekordbox takes to its own grid (index.ts ownAnalysis), with the
    // gate opened so the grid is built whatever its signals say; they are kept to report the
    // verdict apart.
    ownGrid: async (file) => {
      let signals: GridSignals | null = null
      const run = ownAnalysisRunner({
        ffmpegPath,
        properties: probeProperties,
        duration: (path) => probeDuration(path),
        shift: rekordboxShiftOfFile,
        limit: (task) => task(),
        // The job's rate is only the rate of the waveform decode, made after the grid and not
        // read here; at the detector's rate it costs a quarter of a full-rate decode. There is no
        // option to skip it, so it is still made.
        work: (job) =>
          runOwnAnalysis({ ...job, sampleRate: TEMPO_SAMPLE_RATE }, (heard) => {
            signals = heard
            return true
          }),
      })
      const analysis = await run(file)
      if (!analysis) return null
      return { beats: beatGrid(Buffer.from(analysis.files.dat)), bpm: analysis.bpm, signals }
    },
    engine,
  }
}
