import { camelotDistance, camelotOf } from './camelot'

export function keysFit(a: string | undefined, b: string | undefined): boolean {
  const distance = camelotDistance(camelotOf(a), camelotOf(b))
  return distance !== null && distance <= 1
}

const TEMPO_TOLERANCE = 0.06

export function tempoNear(bpm: number | undefined, seedBpm: number | undefined): boolean {
  if (bpm === undefined || seedBpm === undefined) return false
  if (!Number.isFinite(bpm) || !Number.isFinite(seedBpm) || bpm <= 0 || seedBpm <= 0) return false
  return Math.abs(bpm - seedBpm) / seedBpm <= TEMPO_TOLERANCE
}
