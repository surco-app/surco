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

describe('rankSimilar', () => {
  it('puts tracks of the same sound first so the top of the list is what the DJ expects', () => {
    const vectors = new Map<string, Float32Array>()
    const ids: string[] = []
    for (let n = 0; n < 4; n++) {
      vectors.set(`a${n}`, clusterVec(0, n))
      vectors.set(`b${n}`, clusterVec(1, n + 10))
      ids.push(`b${n}`, `a${n}`)
    }
    const ranked = rankSimilar('a0', vectors, ids, 10)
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
    expect(rankSimilar('s', vectors, ids, 2)).toHaveLength(2)
  })

  it('returns nothing when the seed has no vector yet, since there is nothing to compare against', () => {
    const vectors = new Map([['x', clusterVec(0, 1)]])
    expect(rankSimilar('s', vectors, ['s', 'x'], 5)).toEqual([])
  })

  it('ignores candidates still without a vector', () => {
    const vectors = new Map([
      ['s', clusterVec(0, 0)],
      ['x', clusterVec(0, 1)],
    ])
    expect(rankSimilar('s', vectors, ['s', 'x', 'missing'], 5).map((r) => r.id)).toEqual(['x'])
  })

  it('lists a repeated candidate once', () => {
    const vectors = new Map([
      ['s', clusterVec(0, 0)],
      ['x', clusterVec(0, 1)],
    ])
    expect(rankSimilar('s', vectors, ['x', 'x', 's'], 5)).toHaveLength(1)
  })

  it('centres on the collection mean so a component shared by every track does not drown the real differences', () => {
    const common = 10
    const seed = vec((i) => common + (i === 0 ? 1 : 0))
    const near = vec((i) => common + (i === 0 ? 1 : 0) + (i === 2 ? 0.2 : 0))
    const far = vec((i) => common + (i === 1 ? 1 : 0) + (i === 0 ? -0.5 : 0))
    const vectors = new Map([
      ['seed', seed],
      ['near', near],
      ['far', far],
    ])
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
    expect(raw(seed, far)).toBeGreaterThan(0.999)
    const ranked = rankSimilar('seed', vectors, ['far', 'near'], 2)
    expect(ranked.map((r) => r.id)).toEqual(['near', 'far'])
    expect(ranked[0].score - ranked[1].score).toBeGreaterThan(0.1)
  })

  it('gives a score of zero, never NaN, when centring leaves a vector with no direction', () => {
    const flat = vec(() => 3)
    const vectors = new Map([
      ['s', flat],
      ['x', flat],
    ])
    expect(rankSimilar('s', vectors, ['x'], 5)).toEqual([{ id: 'x', score: 0 }])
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
    const start = performance.now()
    const ranked = rankSimilar('t0', vectors, ids, 100)
    const elapsed = performance.now() - start
    expect(ranked).toHaveLength(100)
    expect(elapsed).toBeLessThan(100)
  })
})
