import type { SidePiece } from './sides'
import type {
  BpmResult,
  KeyResult,
  LimiterGlimpse,
  LoudnessResult,
  PairProbe,
  RememberedAutoMatch,
  ScanVerdict,
  SpectrumResult,
  SpectrumVerdict,
  SplitPiece,
  TrackProperties,
  WaveformResult,
  WaveformScan,
} from './types'

// One table, both sides of the IPC: the main handlers register through
// handleAudio() and the preload invokes through invokeAudio(), each compiled
// against this map, so a channel typo, an argument drift or a missing REQUIRED
// field dies at tsc instead of at a user's screen.
//
// Know the limit: most analysis fields are OPTIONAL on purpose (analyses cached
// before a field existed must stay readable), and optional fields let a
// projection typecheck — exactly how the spectrogram handler once stranded the
// evidence and bits fields on the fresh route. The dual-route and passthrough
// tests in audioIpc.test.ts guard that half; this table guards the rest.
export interface PeekableAnalyses {
  spectrogram: SpectrumResult
  loudness: LoudnessResult
  clicks: { count: number; marks: number[]; scannedSec: number }
  bpm: BpmResult
  key: KeyResult
  waveform: WaveformResult
}

export interface CachedBatchHit {
  spectrogram?: SpectrumVerdict
  scanVerdict?: ScanVerdict
  lufs?: number
}

export interface AudioAnalysisIpc {
  'audio:spectrogram': {
    args: [inputPath: string, priority?: 'high' | 'low']
    result: SpectrumResult
  }
  'audio:cached-batch': {
    args: [paths: string[]]
    result: Record<string, CachedBatchHit>
  }
  'audio:peek': {
    args: [family: keyof PeekableAnalyses, inputPath: string]
    result: PeekableAnalyses[keyof PeekableAnalyses] | null
  }
  'audio:recallAutoMatches': {
    args: [paths: string[]]
    result: Record<string, RememberedAutoMatch>
  }
  'audio:rememberAutoMatch': {
    args: [inputPath: string, verdict: RememberedAutoMatch]
    result: null
  }
  'audio:loudness': {
    args: [inputPath: string, priority?: 'high' | 'low']
    result: LoudnessResult | null
  }
  'audio:fingerprint': {
    args: [inputPath: string, priority?: 'high' | 'low']
    result: string | null
  }
  'audio:pair': {
    args: [a: string, b: string, version?: boolean]
    result: PairProbe | null
  }
  'audio:sameAudio': {
    args: [a: string, b: string]
    result: boolean | null
  }
  'audio:limiterGlimpse': {
    args: [worse: string, better: string, sampleRate: number]
    result: LimiterGlimpse | null
  }
  'audio:clicks': {
    args: [inputPath: string, priority?: 'high' | 'low']
    result: { count: number; marks: number[]; scannedSec: number } | null
  }
  'audio:properties': {
    args: [inputPath: string]
    result: TrackProperties | null
  }
  'audio:fileExists': {
    args: [path: string]
    result: boolean
  }
  'audio:bpm': {
    args: [inputPath: string, priority?: 'high' | 'low']
    result: BpmResult | null
  }
  'audio:key': {
    args: [inputPath: string, priority?: 'high' | 'low']
    result: KeyResult | null
  }
  'audio:waveform': {
    args: [inputPath: string, priority?: 'urgent' | 'high' | 'low']
    result: WaveformResult | null
  }
  'audio:waveform-scan': {
    args: [inputPath: string, priority?: 'high' | 'low']
    result: WaveformScan | null
  }
  'audio:waveformWindow': {
    args: [inputPath: string, startSec: number, durSec: number, buckets: number]
    result: { peaks: number[]; rms: number[] } | null
  }
  'audio:sideLevels': {
    args: [inputPath: string]
    result: number[] | null
  }
  'audio:sidePeaks': {
    args: [inputPath: string, pieces: SidePiece[]]
    result: (number | null)[]
  }
  'audio:splitSide': {
    args: [inputPath: string, pieces: SplitPiece[]]
    result: string[]
  }
  'audio:resplitSide': {
    args: [inputPath: string, pieces: SplitPiece[], retire: string[], beside: string | null]
    result: { paths: string[]; backups: string[]; left: string[]; undo: string }
  }
  'audio:undoResplit': {
    args: [inputPath: string, undo: string, keep: string[]]
    result: { notRemoved: string[]; notRestored: string[] }
  }
  'audio:cancelSplitSide': {
    args: [inputPath: string]
    result: undefined
  }
}
