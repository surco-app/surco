export interface FitWeights {
  type: number
  key: number
  tempo: number
  sound: number
}

// Provisional until the weights are measured on real sets.
export const FIT_WEIGHTS: FitWeights = { type: 0.35, key: 0.3, tempo: 0.25, sound: 0.1 }

// Past this shift in % the pitch change is audible, so the tempo part is worth nothing.
export const TEMPO_LIMIT = 6

export interface FitParts {
  complementary?: boolean
  keyFits?: boolean
  tempoShift?: number
  sound?: number
  history?: 'saved' | 'played'
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))

export function fitScore(parts: FitParts, weights: FitWeights = FIT_WEIGHTS): number | null {
  const present: [number, number][] = []
  if (parts.complementary !== undefined) present.push([weights.type, parts.complementary ? 1 : 0])
  if (parts.keyFits !== undefined) present.push([weights.key, parts.keyFits ? 1 : 0])
  if (parts.tempoShift !== undefined && Number.isFinite(parts.tempoShift))
    present.push([weights.tempo, clamp01(1 - Math.abs(parts.tempoShift) / TEMPO_LIMIT)])
  if (parts.sound !== undefined && Number.isFinite(parts.sound))
    present.push([weights.sound, clamp01(parts.sound)])

  if (parts.history === 'saved') return 100
  const total = present.reduce((sum, [w]) => sum + w, 0)
  if (total === 0) return null
  const mean = present.reduce((sum, [w, v]) => sum + w * v, 0) / total
  return Math.round(100 * (parts.history === 'played' ? (mean + 1) / 2 : mean))
}
