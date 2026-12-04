import { describe, expect, it } from 'vitest'
import { rankSimilar } from './similar'

const DIMS = 1024

function vec(fill: (i: number) => number): Float32Array {
  const v = new Float32Array(DIMS)
  for (let i = 0; i < DIMS; i++) v[i] = fill(i)
  return v
}

function clusterVec(cluster: 0 | 1, seed: number): Float32Array {
  return vec((i) => {
    const base = Math.floor(i / 512) === cluster ? 1 : 0
    return base + 0.05 * Math.sin(i * 12.9898 + seed * 78.233)
  })
}

// Tracks the detector reads all one way rank by sound alone, as before voices counted
const rankOneKind = (
  ...args: Parameters<typeof rankSimilar> extends [...infer A, unknown] ? A : never
) => rankSimilar(...args, () => false)

describe('rankSimilar', () => {
  it('puts tracks of the same sound first so the top of the list is what the DJ expects', () => {
    const vectors = new Map<string, Float32Array>()
    const ids: string[] = []
    for (let n = 0; n < 4; n++) {
      vectors.set(`a${n}`, clusterVec(0, n))
      vectors.set(`b${n}`, clusterVec(1, n + 10))
      ids.push(`b${n}`, `a${n}`)
    }
    const ranked = rankOneKind('a0', vectors, ids, 10)
    expect(
      ranked
        .slice(0, 3)
        .map((r) => r.id)
        .sort(),
    ).toEqual(['a1', 'a2', 'a3'])
    expect(ranked.map((r) => r.id)).not.toContain('a0')
    expect(ranked[0].score).toBeGreaterThan(ranked[ranked.length - 1].score)
  })

  it('cuts the list at the limit', () => {
    const vectors = new Map<string, Float32Array>()
    const ids = ['s', 'x', 'y', 'z']
    for (const [n, id] of ids.entries()) vectors.set(id, clusterVec(0, n))
    expect(rankOneKind('s', vectors, ids, 2)).toHaveLength(2)
  })

  it('returns nothing when the seed has no vector yet, since there is nothing to compare against', () => {
    const vectors = new Map([['x', clusterVec(0, 1)]])
    expect(rankOneKind('s', vectors, ['s', 'x'], 5)).toEqual([])
  })

  it('ignores candidates still without a vector', () => {
    const vectors = new Map([
      ['s', clusterVec(0, 0)],
      ['x', clusterVec(0, 1)],
    ])
    expect(rankOneKind('s', vectors, ['s', 'x', 'missing'], 5).map((r) => r.id)).toEqual(['x'])
  })

  it('lists a repeated candidate once', () => {
    const vectors = new Map([
      ['s', clusterVec(0, 0)],
      ['x', clusterVec(0, 1)],
    ])
    expect(rankOneKind('s', vectors, ['x', 'x', 's'], 5).map((r) => r.id)).toEqual(['x'])
  })

  it('centres on the collection mean so a component shared by every track does not drown the real differences', () => {
    const common = (i: number) => (i < 8 ? 0 : 10)
    const seed = vec((i) => common(i) + (i === 0 ? 30 : 0))
    const near = vec((i) => common(i) + (i === 0 ? 20 : 0) + (i === 3 ? 40 : 0))
    const far = vec((i) => common(i) + (i === 1 ? 3 : 0))
    const vectors = new Map([
      ['seed', seed],
      ['near', near],
      ['far', far],
    ])
    const ids = ['far', 'near']
    for (let n = 0; n < 20; n++) {
      vectors.set(`filler${n}`, vec(common))
      ids.push(`filler${n}`)
    }
    const raw = (a: Float32Array, b: Float32Array) => {
      let d = 0
      let na = 0
      let nb = 0
      for (let i = 0; i < DIMS; i++) {
        d += a[i] * b[i]
        na += a[i] * a[i]
        nb += b[i] * b[i]
      }
      return d / Math.sqrt(na * nb)
    }
    const rawOrder = ['far', 'near'].sort((x, y) => {
      const vx = vectors.get(x) as Float32Array
      const vy = vectors.get(y) as Float32Array
      return raw(seed, vy) - raw(seed, vx)
    })
    expect(rawOrder).toEqual(['far', 'near'])
    const ranked = rankOneKind('seed', vectors, ids, ids.length).map((r) => r.id)
    expect(ranked.indexOf('near')).toBeLessThan(ranked.indexOf('far'))
  })

  it('gives a score of zero, never NaN, when centring leaves a vector with no direction', () => {
    const flat = vec(() => 3)
    const vectors = new Map([
      ['s', flat],
      ['x', flat],
    ])
    expect(rankOneKind('s', vectors, ['x'], 5)).toEqual([{ id: 'x', score: 0 }])
  })

  it('ranks ten thousand tracks fast enough to feel instant when opening a track', {
    timeout: 20_000,
  }, () => {
    const vectors = new Map<string, Float32Array>()
    const ids: string[] = []
    for (let n = 0; n < 10_000; n++) {
      const id = `t${n}`
      ids.push(id)
      vectors.set(
        id,
        vec((i) => Math.sin(i * 0.37 + n * 1.13)),
      )
    }
    expect(rankOneKind('t0', vectors, ids, 100)).toHaveLength(100)
    // The best of several runs measures the ranking itself, not a busy machine running the rest of the suite
    const runs = Array.from({ length: 5 }, () => {
      const start = performance.now()
      rankOneKind('t0', vectors, ids, 100)
      return performance.now() - start
    })
    expect(Math.min(...runs)).toBeLessThan(100)
  })
  describe('with voices', () => {
    const vectors = new Map<string, Float32Array>()
    const ids: string[] = []
    for (let n = 0; n < 60; n++) {
      vectors.set(
        `t${n}`,
        vec((i) => Math.cos(i * 0.01) * (60 - n) + Math.sin(i * (n + 1))),
      )
      ids.push(`t${n}`)
    }
    vectors.set(
      'seed',
      vec((i) => Math.cos(i * 0.01) * 70),
    )
    const sung = new Set(['seed', 't0', 't1', 't2', 't4', 't7', 't55', 't56'])
    const vocal = (v: Float32Array) => [...vectors].some(([id, x]) => x === v && sung.has(id))
    const bySound = rankSimilar('seed', vectors, ids, 60, () => false).map((r) => r.id)

    // A DJ lays a sung track over an instrumental, never two voices at once: among the
    // tracks that sound close, the other kind comes first.
    it('brings up the instrumentals among the close ones for a sung track', () => {
      const top = rankSimilar('seed', vectors, ids, 5, vocal).map((r) => r.id)
      expect(top.every((id) => !sung.has(id))).toBe(true)
      expect(top).toEqual(bySound.filter((id) => !sung.has(id)).slice(0, 5))
    })

    // Voices only reorder what already sounds close: a sung track far down the ranking
    // never jumps over closer ones just for being the other kind.
    it('keeps the tracks past the close ones in sound order', () => {
      const all = rankSimilar('seed', vectors, ids, 60, vocal).map((r) => r.id)
      expect(all.slice(50)).toEqual(bySound.slice(50))
      expect(all.indexOf('t55')).toBeGreaterThan(all.indexOf('t49'))
    })

    // The sheet shows the head of the very list «Mostrar más» opens: both must agree.
    it('gives the sheet the head of the same order the full view shows', () => {
      const all = rankSimilar('seed', vectors, ids, 60, vocal).map((r) => r.id)
      expect(rankSimilar('seed', vectors, ids, 5, vocal).map((r) => r.id)).toEqual(all.slice(0, 5))
    })

    it('brings up the sung ones first for an instrumental', () => {
      const singers = new Set(['t3', 't9', 't20'])
      const voiced = (v: Float32Array) => [...vectors].some(([id, x]) => x === v && singers.has(id))
      const top = rankSimilar('seed', vectors, ids, 3, voiced).map((r) => r.id)
      expect(top).toEqual(['t3', 't9', 't20'])
      expect(bySound.slice(0, 3)).not.toEqual(top)
    })
  })
})
