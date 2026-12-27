export interface FitWeights {
  type: number
  key: number
  tempo: number
  sound: number
  rise: number
}

// Judgment from 07/12/2026, not a fit: the DJ's session history cannot tell orderings apart (every
// one is at chance inside a playlist), while his saved pairs are 86 % complementary in type and only
// 15 % fit in key, so type weighs most and key least of the tonal parts.
// The rise weighs like tempo because, in the Matching pairs of 17/12/2026, when one track of a saved
// pair has a long rise its partner has one 55 % of the time against 12 % overall; 0.25 was chosen by
// Vicent. The part exists only when the track on the deck climbs for long, otherwise it is left out.
export const FIT_WEIGHTS: FitWeights = { type: 0.45, key: 0.2, tempo: 0.25, sound: 0.1, rise: 0.25 }

// Past this shift in % the pitch change is audible, so the tempo part is worth nothing.
export const TEMPO_LIMIT = 6

export interface FitParts {
  complementary?: boolean
  keyFits?: boolean
  tempoShift?: number
  sound?: number
  rise?: number | null
  history?: 'saved' | 'played'
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))

// A part that cannot be judged counts as neutral (halfway) instead of dropping out and letting the
// rest rescale: dropping it let a track missing its key or sound outrank a fully judged good one,
// while neutral keeps an unknown above a known clash and below a known fit. Only a row with no
// judged part at all has no score.
export function fitScore(parts: FitParts, weights: FitWeights = FIT_WEIGHTS): number | null {
  const judged = {
    type: parts.complementary === undefined ? null : parts.complementary ? 1 : 0,
    key: parts.keyFits === undefined ? null : parts.keyFits ? 1 : 0,
    tempo:
      parts.tempoShift !== undefined && Number.isFinite(parts.tempoShift)
        ? clamp01(1 - Math.abs(parts.tempoShift) / TEMPO_LIMIT)
        : null,
    sound: parts.sound !== undefined && Number.isFinite(parts.sound) ? clamp01(parts.sound) : null,
    rise:
      parts.rise !== undefined && parts.rise !== null && Number.isFinite(parts.rise)
        ? clamp01(parts.rise)
        : null,
  }
  if (parts.history === 'saved') return 100
  if (Object.values(judged).every((v) => v === null)) return null
  const riseExists = parts.rise !== undefined
  const total =
    weights.type + weights.key + weights.tempo + weights.sound + (riseExists ? weights.rise : 0)
  if (total === 0) return null
  const sum = (Object.keys(judged) as (keyof typeof judged)[]).reduce(
    (acc, k) => (k === 'rise' && !riseExists ? acc : acc + weights[k] * (judged[k] ?? 0.5)),
    0,
  )
  const mean = sum / total
  return Math.round(100 * (parts.history === 'played' ? (mean + 1) / 2 : mean))
}
