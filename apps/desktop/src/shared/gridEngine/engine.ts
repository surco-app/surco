import type { GridFit } from '../gridEdit'

// Kept in the beat-grid cache with the fit, so it has to survive JSON as it is: numbers only,
// never NaN or Infinity.
export type GridEngineData = Readonly<Record<string, number>>

export interface GridMeasureInput {
  low: Float32Array
  full: Float32Array
  sampleRate: number
  hop: number
  fit: { bpm: number; firstMs: number; phases: { ms: number; firstMs: number }[] }
}

export interface GridLaying {
  fit: GridFit
  sameTempo: boolean
  readings: { heardMs: number; lineMs: number }[]
}

export interface GridEngine {
  // An engine that lays nothing is never handed a laying, so nothing reads the track for it.
  readonly lays: boolean
  measure(input: GridMeasureInput): GridEngineData | undefined
  laysOnHeard(laying: GridLaying): boolean
  wantsMeasure(laying: GridLaying): boolean
}

// The engine is a module of its own, out of the public tests' reach. A question it fails to answer
// is one it has no opinion on, so the public path goes on as with the basic engine.
export function engineSays(ask: () => boolean): boolean {
  try {
    return ask()
  } catch {
    return false
  }
}
