import { describe, expect, it } from 'vitest'
import { fitSounds, fitSoundsSteps, rankSimilar } from './similar'
import { isVocal } from './voice'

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
    expect(rankSimilar('t0', vectors, ids, 100, isVocal)).toHaveLength(100)
    // The best of several runs measures the ranking itself, not a busy machine running the rest of the suite
    const runs = Array.from({ length: 5 }, () => {
      const start = performance.now()
      rankSimilar('t0', vectors, ids, 100, isVocal)
      return performance.now() - start
    })
    expect(Math.min(...runs)).toBeLessThan(100)
  })
  describe('with voices', () => {
    const vectors = new Map<string, Float32Array>()
    const ids: string[] = []
    const N = 2500
    const noise = (i: number, n: number) => {
      const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453
      return 20 * (x - Math.floor(x) - 0.5)
    }
    for (let n = 0; n < N; n++) {
      vectors.set(
        `t${n}`,
        vec((i) => Math.cos(i * 0.01) * (N - n) + noise(i, n)),
      )
      ids.push(`t${n}`)
    }
    vectors.set(
      'seed',
      vec((i) => Math.cos(i * 0.01) * (N + 10)),
    )
    const kindOf = (instrumentals: string[]) => {
      const bases = new Set(instrumentals.map((id) => vectors.get(id)))
      return (v: Float32Array) => !bases.has(v)
    }
    const bySound = rankSimilar('seed', vectors, ids, N, () => false).map((r) => r.id)
    const at = (...places: number[]) => places.map((k) => bySound[k])
    const fewBases = kindOf(at(10, 20, 30, 40, 45, 60))

    // A DJ lays a sung track over an instrumental, never two voices at once: among the
    // tracks that sound close, the other kind comes first.
    it('brings up the instrumentals among the close ones for a sung track', () => {
      const top = rankSimilar('seed', vectors, ids, 5, fewBases).map((r) => r.id)
      expect(top).toEqual(at(10, 20, 30, 40, 45))
    })

    // Voices only reorder what already sounds close: an instrumental far down the ranking
    // never jumps over closer ones just for being the other kind.
    it('keeps an instrumental past the close ones where its sound puts it', () => {
      const all = rankSimilar('seed', vectors, ids, N, fewBases).map((r) => r.id)
      expect(all.indexOf(bySound[60])).toBe(60)
      expect(all.slice(50)).toEqual(bySound.slice(50))
    })

    // In a small collection every track is near the top: the pool shrinks with it, so the
    // closest track is not pushed down by one that only shares the other kind.
    it('keeps a small collection in sound order', () => {
      const few = ids.slice(0, 30)
      const fewBySound = rankSimilar('seed', vectors, few, 30, () => false).map((r) => r.id)
      const ranked = rankSimilar('seed', vectors, few, 5, kindOf([fewBySound[29]]))
      expect(ranked.map((r) => r.id)).toEqual(fewBySound.slice(0, 5))
    })

    // The sheet asks for a few and the full view for many: the reorder must not depend on how
    // many are asked for, or the sheet would show a head the view does not start with.
    it('orders the same whatever the limit', () => {
      const all = rankSimilar('seed', vectors, ids, 100, fewBases).map((r) => r.id)
      expect(rankSimilar('seed', vectors, ids, 5, fewBases).map((r) => r.id)).toEqual(
        all.slice(0, 5),
      )
    })

    it('brings up the sung ones first for an instrumental', () => {
      const singers = new Set(at(3, 9, 20).map((id) => vectors.get(id)))
      const voiced = (v: Float32Array) => singers.has(v)
      const top = rankSimilar('seed', vectors, ids, 3, voiced).map((r) => r.id)
      expect(top).toEqual(at(3, 9, 20))
    })
  })
})

describe('fitSounds', () => {
  const store = () => {
    const vectors = new Map<string, Float32Array>()
    for (let n = 0; n < 3; n++) {
      vectors.set(`a${n}`, clusterVec(0, n))
      vectors.set(`b${n}`, clusterVec(1, n + 10))
    }
    return vectors
  }
  const never = () => false

  it('pauses several times on a long playlist and still ends with what the plain call answers', () => {
    const vectors = new Map<string, Float32Array>()
    const ids: string[] = []
    for (let n = 0; n < 2500; n++) {
      vectors.set(`t${n}`, clusterVec(n % 2 === 0 ? 0 : 1, n))
      ids.push(`t${n}`)
    }
    const steps = fitSoundsSteps('t0', vectors, ids, never)
    let pauses = 0
    let step = steps.next()
    while (!step.done) {
      pauses++
      step = steps.next()
    }
    expect(pauses).toBeGreaterThan(2)
    expect(step.value).toEqual(fitSounds('t0', vectors, ids, never))
  })

  it('puts the nearest at 1 and the farthest at 0 so the DJ reads sound as a share of the playlist', () => {
    const { rows } = fitSounds('a0', store(), ['b0', 'a1', 'b1', 'a2'], never)
    const sound = Object.fromEntries(rows.map((r) => [r.id, r.sound]))
    expect(Math.max(...Object.values(sound).map(Number))).toBe(1)
    expect(Math.min(...Object.values(sound).map(Number))).toBe(0)
    expect(sound.a1).toBeGreaterThan(sound.b0 as number)
    expect(sound.a2).toBeGreaterThan(sound.b1 as number)
  })

  it('leaves out candidates without a fingerprint, duplicates and the seed itself', () => {
    const { rows } = fitSounds('a0', store(), ['a0', 'a1', 'a1', 'unseen', 'b0'], never)
    expect(rows.map((r) => r.id)).toEqual(['a1', 'b0'])
  })

  it('gives a lone candidate sound 1 since there is nothing to compare it with', () => {
    expect(fitSounds('a0', store(), ['b0'], never).rows).toEqual([
      { id: 'b0', vocal: false, sound: 1 },
    ])
  })

  it('reports each track as vocal or not with the detector it is given', () => {
    const vectors = store()
    const vocalB = (v: Float32Array) => v === vectors.get('b0') || v === vectors.get('a0')
    const result = fitSounds('a0', vectors, ['b0', 'a1'], vocalB)
    expect(result.seedVocal).toBe(true)
    expect(result.rows.map((r) => [r.id, r.vocal])).toEqual([
      ['b0', true],
      ['a1', false],
    ])
  })

  it('still tells the type of each candidate, with no sound, when the seed has no fingerprint', () => {
    const result = fitSounds('unseen', store(), ['a1', 'nope'], never)
    expect(result.seedVocal).toBeNull()
    expect(result.rows).toEqual([{ id: 'a1', vocal: false }])
  })

  it('scores sound as rankSimilar orders it', () => {
    const vectors = store()
    const ids = ['b0', 'a1', 'b1', 'a2', 'b2']
    const ranked = rankSimilar('a0', vectors, ids, 10, never).map((r) => r.id)
    const bySound = fitSounds('a0', vectors, ids, never)
      .rows.slice()
      .sort((x, y) => (y.sound as number) - (x.sound as number))
      .map((r) => r.id)
    expect(bySound).toEqual(ranked)
  })
})
