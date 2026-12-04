export type SimilarStatus =
  | { state: 'off' }
  | { state: 'downloading'; received: number; total: number }
  | { state: 'ready' }
  | { state: 'failed' }

// Sound alone keeps sung tracks with sung ones, and two voices clash in a mix: within the
// closest tracks by sound, the other kind goes first. Measured on 2,392 tracks, the 50 closest
// (2 %) hold 6 of the other kind on average, enough to fill the sheet; 30 held 3. The pool is a
// share of the collection so a small one keeps its order by sound, where every track would
// otherwise count as close, and it never depends on the limit asked for. The seed's kind is used
// whatever its margin: on titles the probe's misses come as sure as its hits (mostly dubs that
// keep the vocal hook), so a margin dropped seeds without making the rest more right.
const VOICE_POOL = 50
const VOICE_SHARE = 0.02

export function rankSimilar(
  seed: string,
  vectors: ReadonlyMap<string, Float32Array>,
  candidates: readonly string[],
  limit: number,
  isVocal: (vector: Float32Array) => boolean,
): { id: string; score: number }[] {
  const seedVector = vectors.get(seed)
  if (!seedVector) return []

  const ids: string[] = []
  const seen = new Set<string>([seed])
  for (const id of candidates) {
    if (seen.has(id) || !vectors.has(id)) continue
    seen.add(id)
    ids.push(id)
  }

  const dims = seedVector.length
  const mean = new Float64Array(dims)
  for (let i = 0; i < dims; i++) mean[i] = seedVector[i]
  for (const id of ids) {
    const v = vectors.get(id) as Float32Array
    for (let i = 0; i < dims; i++) mean[i] += v[i]
  }
  const count = ids.length + 1
  for (let i = 0; i < dims; i++) mean[i] /= count

  // Every track shares a large common component; without removing it all cosines bunch near 1.
  const centeredSeed = new Float64Array(dims)
  let seedNorm = 0
  for (let i = 0; i < dims; i++) {
    centeredSeed[i] = seedVector[i] - mean[i]
    seedNorm += centeredSeed[i] * centeredSeed[i]
  }
  seedNorm = Math.sqrt(seedNorm)

  const scored = ids.map((id) => {
    const v = vectors.get(id) as Float32Array
    let dot = 0
    let norm = 0
    for (let i = 0; i < dims; i++) {
      const c = v[i] - mean[i]
      dot += c * centeredSeed[i]
      norm += c * c
    }
    const denominator = seedNorm * Math.sqrt(norm)
    return { id, score: denominator > 1e-12 ? dot / denominator : 0 }
  })

  const bySound = scored.sort((a, b) => b.score - a.score)
  const seedVocal = isVocal(seedVector)
  const pool = Math.min(VOICE_POOL, Math.floor(bySound.length * VOICE_SHARE))
  const other: typeof bySound = []
  const same: typeof bySound = []
  for (const r of bySound.slice(0, pool))
    (isVocal(vectors.get(r.id) as Float32Array) !== seedVocal ? other : same).push(r)
  return [...other, ...same, ...bySound.slice(pool)].slice(0, limit)
}
