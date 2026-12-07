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

// A pass over one row costs about 3 microseconds, so this many rows between pauses keep each
// stretch of a long playlist near 3 ms.
const STEP_ROWS = 1000

function distinctWithVector(
  seed: string,
  vectors: ReadonlyMap<string, Float32Array>,
  candidates: readonly string[],
): string[] {
  const ids: string[] = []
  const seen = new Set<string>([seed])
  for (const id of candidates) {
    if (seen.has(id) || !vectors.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  return ids
}

function* centredCosinesSteps(
  seedVector: Float32Array,
  vectors: ReadonlyMap<string, Float32Array>,
  ids: readonly string[],
): Generator<void, { id: string; score: number }[]> {
  const dims = seedVector.length
  const mean = new Float64Array(dims)
  for (let i = 0; i < dims; i++) mean[i] = seedVector[i]
  for (let n = 0; n < ids.length; n++) {
    if (n > 0 && n % STEP_ROWS === 0) yield
    const v = vectors.get(ids[n]) as Float32Array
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

  const scored: { id: string; score: number }[] = []
  for (let n = 0; n < ids.length; n++) {
    if (n > 0 && n % STEP_ROWS === 0) yield
    const id = ids[n]
    const v = vectors.get(id) as Float32Array
    let dot = 0
    let norm = 0
    for (let i = 0; i < dims; i++) {
      const c = v[i] - mean[i]
      dot += c * centeredSeed[i]
      norm += c * c
    }
    const denominator = seedNorm * Math.sqrt(norm)
    scored.push({ id, score: denominator > 1e-12 ? dot / denominator : 0 })
  }
  return scored
}

function finish<T>(steps: Generator<void, T>): T {
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

export function rankSimilar(
  seed: string,
  vectors: ReadonlyMap<string, Float32Array>,
  candidates: readonly string[],
  limit: number,
  isVocal: (vector: Float32Array) => boolean,
): { id: string; score: number }[] {
  const seedVector = vectors.get(seed)
  if (!seedVector) return []

  const ids = distinctWithVector(seed, vectors, candidates)
  const scored = finish(centredCosinesSteps(seedVector, vectors, ids))

  const bySound = scored.sort((a, b) => b.score - a.score)
  const seedVocal = isVocal(seedVector)
  const pool = Math.min(VOICE_POOL, Math.floor(bySound.length * VOICE_SHARE))
  const other: typeof bySound = []
  const same: typeof bySound = []
  for (const r of bySound.slice(0, pool))
    (isVocal(vectors.get(r.id) as Float32Array) !== seedVocal ? other : same).push(r)
  return [...other, ...same, ...bySound.slice(pool)].slice(0, limit)
}

export interface FitSounds {
  seedVocal: boolean | null
  rows: { id: string; vocal: boolean; sound?: number }[]
}

// Yields between slices of rows so a caller on the main process can let other work run; the
// generator holds no state outside itself, so a second call for another seed never disturbs it.
export function* fitSoundsSteps(
  seed: string,
  vectors: ReadonlyMap<string, Float32Array>,
  candidates: readonly string[],
  isVocal: (vector: Float32Array) => boolean,
): Generator<void, FitSounds> {
  const seedVector = vectors.get(seed)
  const ids = distinctWithVector(seed, vectors, candidates)
  const rows: FitSounds['rows'] = []
  const addRows = function* (sound: (id: string, n: number) => number | undefined) {
    for (let n = 0; n < ids.length; n++) {
      if (n > 0 && n % STEP_ROWS === 0) yield
      const id = ids[n]
      const vocal = isVocal(vectors.get(id) as Float32Array)
      const value = sound(id, n)
      rows.push(value === undefined ? { id, vocal } : { id, vocal, sound: value })
    }
  }
  if (!seedVector) {
    yield* addRows(() => undefined)
    return { seedVocal: null, rows }
  }

  const scored = yield* centredCosinesSteps(seedVector, vectors, ids)
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY
  for (const { score } of scored) {
    if (score < min) min = score
    if (score > max) max = score
  }
  // One candidate, or all alike, has no spread to read: it counts as the nearest.
  const span = max - min
  yield* addRows((_id, n) => (span > 1e-12 ? (scored[n].score - min) / span : 1))
  return { seedVocal: isVocal(seedVector), rows }
}

export function fitSounds(
  seed: string,
  vectors: ReadonlyMap<string, Float32Array>,
  candidates: readonly string[],
  isVocal: (vector: Float32Array) => boolean,
): FitSounds {
  return finish(fitSoundsSteps(seed, vectors, candidates, isVocal))
}
