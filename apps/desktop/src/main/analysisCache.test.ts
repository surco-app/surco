import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// cachedAnalysis persists to app.getPath('userData')/analysis-cache, so point
// Electron at a throwaway temp dir and exercise the real disk round-trip.
vi.mock('electron', () => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'surco-analysis-cache-'))
  return { app: { getPath: () => dir } }
})

// Counts the stats in flight, for the whole-cache walks: launching one per entry at once
// held the main thread for ~0.5 s at startup with 150,000 entries (measured 04/12).
// The hooks stand in for another part of the app touching an entry during the walk.
const statFlight = vi.hoisted(() => ({
  now: 0,
  max: 0,
  gone: (_path: string): boolean => false,
  after: async (_path: string): Promise<void> => {},
}))
// A write held halfway, as the disk leaves it while a big entry goes down on a slow volume, and
// renames refused the way Windows refuses one over a file another program holds.
const writeFlight = vi.hoisted(() => ({
  holds: 0,
  paused: 0,
  held: Promise.resolve(),
}))
const renameFlight = vi.hoisted(() => ({
  refuse: (_to: string, _from: string): string | 'hang' | 'slow' | null => null,
  calls: 0,
  slow: Promise.resolve(),
  inFlight: 0,
  maxInFlight: 0,
}))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...real,
    writeFile: async (...args: Parameters<typeof real.writeFile>) => {
      const [path, data] = args
      if (writeFlight.holds === 0 || typeof data !== 'string') return real.writeFile(...args)
      writeFlight.holds -= 1
      const half = Math.floor(data.length / 2)
      const handle = await real.open(String(path), 'w')
      try {
        await handle.write(data.slice(0, half), 0)
        writeFlight.paused += 1
        await writeFlight.held
        await handle.write(data.slice(half), half)
      } finally {
        await handle.close()
      }
    },
    rename: async (...args: Parameters<typeof real.rename>) => {
      renameFlight.calls += 1
      const refusal = renameFlight.refuse(String(args[1]), String(args[0]))
      if (refusal === 'hang') return new Promise<void>(() => {})
      if (refusal && refusal !== 'slow') throw Object.assign(new Error(refusal), { code: refusal })
      renameFlight.inFlight += 1
      renameFlight.maxInFlight = Math.max(renameFlight.maxInFlight, renameFlight.inFlight)
      try {
        if (refusal === 'slow') await renameFlight.slow
        return await real.rename(...args)
      } finally {
        renameFlight.inFlight -= 1
      }
    },
    stat: async (...args: Parameters<typeof real.stat>) => {
      statFlight.now += 1
      statFlight.max = Math.max(statFlight.max, statFlight.now)
      try {
        if (statFlight.gone(String(args[0])))
          throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        const result = await real.stat(...args)
        await statFlight.after(String(args[0]))
        return result
      } finally {
        statFlight.now -= 1
      }
    },
  }
})

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readdir, readFile, rename, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import {
  analysisCacheStats,
  cachedAnalysis,
  carryAnalysis,
  clearAnalysisCache,
  configureFileSignatures,
  dropAnalysis,
  peekAnalysis,
  peekVerdict,
  pendingAnalysisWrites,
  pruneAnalysisCache,
  storeAnalysis,
} from './analysisCache'

const work = mkdtempSync(join(tmpdir(), 'surco-analysis-src-'))
afterAll(() => {
  rmSync(app.getPath('userData'), { recursive: true, force: true })
  rmSync(work, { recursive: true, force: true })
})

let counter = 0
async function makeFile(): Promise<string> {
  const path = join(work, `track-${counter++}.aiff`)
  await writeFile(path, 'audio')
  return path
}

describe('cachedAnalysis', () => {
  beforeEach(() => {
    rmSync(join(app.getPath('userData'), 'analysis-cache'), { recursive: true, force: true })
  })

  // The whole point: a second analysis of an unchanged file must not re-run the
  // (expensive) compute — that's the ffmpeg work we're trying to avoid on reopen.
  it('runs compute once for an unchanged file and serves the rest from disk', async () => {
    const file = await makeFile()
    const compute = vi.fn().mockResolvedValue({ value: 42 })

    const first = await cachedAnalysis('demo', file, compute)
    const second = await cachedAnalysis('demo', file, compute)

    expect(first).toEqual({ value: 42 })
    expect(second).toEqual({ value: 42 })
    expect(compute).toHaveBeenCalledTimes(1)
  })

  // An edited or replaced file gets a new mtime, so its stale spectrum/loudness
  // must be recomputed rather than served from the old key.
  it('recomputes when the file mtime changes', async () => {
    const file = await makeFile()
    const compute = vi.fn().mockResolvedValueOnce({ v: 1 }).mockResolvedValueOnce({ v: 2 })

    expect(await cachedAnalysis('demo', file, compute)).toEqual({ v: 1 })
    const later = new Date(Date.now() + 60_000)
    await utimes(file, later, later)
    expect(await cachedAnalysis('demo', file, compute)).toEqual({ v: 2 })
    expect(compute).toHaveBeenCalledTimes(2)
  })

  // Different analyses of the same file must not collide on one key.
  it('keys by namespace so different analyses cache independently', async () => {
    const file = await makeFile()
    const spectrum = vi.fn().mockResolvedValue({ kind: 'spectrum' })
    const loudness = vi.fn().mockResolvedValue({ kind: 'loudness' })

    expect(await cachedAnalysis('spectrum', file, spectrum)).toEqual({ kind: 'spectrum' })
    expect(await cachedAnalysis('loudness', file, loudness)).toEqual({ kind: 'loudness' })
    expect(await cachedAnalysis('spectrum', file, spectrum)).toEqual({ kind: 'spectrum' })
    expect(spectrum).toHaveBeenCalledTimes(1)
    expect(loudness).toHaveBeenCalledTimes(1)
  })

  // A missing/unreadable file can't be keyed by mtime, so it must fall through to
  // a live compute every time rather than caching against a bogus key.
  it('computes without caching when the file cannot be stat-ed', async () => {
    const compute = vi.fn().mockResolvedValue({ v: 1 })
    const gone = join(work, 'does-not-exist.aiff')

    await cachedAnalysis('demo', gone, compute)
    await cachedAnalysis('demo', gone, compute)
    expect(compute).toHaveBeenCalledTimes(2)
  })

  // The cache dir comes from app.getPath, which unit tests of the conversion
  // pipeline stub out (and Electron could conceivably fail) — the documented
  // contract is that every failure path degrades to a live compute.
  it('computes without caching when the cache location cannot be resolved', async () => {
    const file = await makeFile()
    const compute = vi.fn().mockResolvedValue({ v: 7 })
    const spy = vi.spyOn(app, 'getPath').mockImplementation(() => {
      throw new Error('no userData')
    })
    try {
      await expect(cachedAnalysis('demo', file, compute)).resolves.toEqual({ v: 7 })
      await expect(cachedAnalysis('demo', file, compute)).resolves.toEqual({ v: 7 })
      expect(compute).toHaveBeenCalledTimes(2)
    } finally {
      spy.mockRestore()
    }
  })

  // A failed measurement (null) must not be pinned: the next request should retry
  // rather than serve the failure forever.
  it('does not cache a null result, so a later attempt retries', async () => {
    const file = await makeFile()
    const compute = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ v: 9 })

    expect(await cachedAnalysis('demo', file, compute)).toBeNull()
    expect(await cachedAnalysis('demo', file, compute)).toEqual({ v: 9 })
    expect(compute).toHaveBeenCalledTimes(2)
  })

  // The shouldCache predicate lets the spectrogram handler skip pinning a transient
  // cutoff failure while still caching the (always-present) image on full success.
  it('honors a custom shouldCache predicate', async () => {
    const file = await makeFile()
    const compute = vi
      .fn()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValue({ ok: true })

    await cachedAnalysis<{ ok: boolean }>('demo', file, compute, (r) => r.ok)
    await cachedAnalysis<{ ok: boolean }>('demo', file, compute, (r) => r.ok)
    await cachedAnalysis<{ ok: boolean }>('demo', file, compute, (r) => r.ok)
    // First (ok:false) not cached → recomputed; second (ok:true) cached → third served.
    expect(compute).toHaveBeenCalledTimes(2)
  })
  // The Grid section's Auto: the user explicitly asked to redo an analysis, so
  // the pinned entry must be forgotten — same key, next call recomputes.
  it('recomputes after dropAnalysis forgets the entry', async () => {
    const src = join(app.getPath('userData'), 'redo.wav')
    await writeFile(src, 'bytes')
    const compute = vi.fn().mockResolvedValueOnce({ v: 1 }).mockResolvedValueOnce({ v: 2 })
    expect(await cachedAnalysis('redo-ns', src, compute)).toEqual({ v: 1 })
    expect(await cachedAnalysis('redo-ns', src, compute)).toEqual({ v: 1 })
    await dropAnalysis('redo-ns', src)
    expect(await cachedAnalysis('redo-ns', src, compute)).toEqual({ v: 2 })
    expect(compute).toHaveBeenCalledTimes(2)
  })
})

// A verdict reached outside the main process (the renderer's auto-match) is kept the same
// way as an analysis: it holds only while the file is the one it was reached for.
describe('storeAnalysis', () => {
  beforeEach(() => {
    rmSync(join(app.getPath('userData'), 'analysis-cache'), { recursive: true, force: true })
  })

  it('keeps a value for the unchanged file and replaces it when stored again', async () => {
    const file = await makeFile()
    await storeAnalysis('demo', file, { value: 1 })
    expect(await peekAnalysis('demo', file)).toEqual({ value: 1 })

    await storeAnalysis('demo', file, { value: 2 })
    expect(await peekAnalysis('demo', file)).toEqual({ value: 2 })
  })

  it('stops serving the value once the file changes', async () => {
    const file = await makeFile()
    await storeAnalysis('demo', file, { value: 1 })
    const later = new Date(Date.now() + 60_000)
    await utimes(file, later, later)

    expect(await peekAnalysis('demo', file)).toBeNull()
  })

  it('stores nothing for a file that is gone', async () => {
    await storeAnalysis('demo', join(work, 'gone.aiff'), { value: 1 })
    expect(existsSync(join(app.getPath('userData'), 'analysis-cache'))).toBe(false)
  })
})

// With the dates seen last time, a lookup asks the disk nothing; anything computed is still
// keyed by the date the disk gives now, so a changed file never lends its result an old key.
describe('analysis cache with remembered dates', () => {
  beforeEach(() => {
    rmSync(join(app.getPath('userData'), 'analysis-cache'), { recursive: true, force: true })
  })
  afterAll(() => configureFileSignatures(null))

  it('finds an entry by the remembered date, before the disk is asked', async () => {
    const file = await makeFile()
    const seen = (await stat(file)).mtimeMs
    await cachedAnalysis('demo', file, vi.fn().mockResolvedValue({ value: 1 }))
    const later = new Date(Date.now() + 60_000)
    await utimes(file, later, later)
    const fresh = vi.fn(async (p: string) => (await stat(p)).mtimeMs)
    configureFileSignatures({ mtimeOf: async () => seen, fresh })

    expect(await peekAnalysis('demo', file)).toEqual({ value: 1 })
    expect(await cachedAnalysis('demo', file, vi.fn())).toEqual({ value: 1 })
    expect(fresh).not.toHaveBeenCalled()
    configureFileSignatures(null)
  })

  it('asks the date for the list peeks through the shared stat queue, as without remembered dates', async () => {
    const file = await makeFile()
    const mtimeOf = vi.fn(async (p: string) => (await stat(p)).mtimeMs)
    configureFileSignatures({ mtimeOf, fresh: vi.fn() })

    await peekAnalysis('demo', file, { urgent: true })
    await peekVerdict('demo', file, (entry) => entry)
    configureFileSignatures(null)

    expect(mtimeOf).toHaveBeenNthCalledWith(1, file, { urgent: true })
    expect(mtimeOf).toHaveBeenNthCalledWith(2, file, { urgent: false })
  })

  it('keys a fresh computation by the date the disk gives now', async () => {
    const file = await makeFile()
    const stale = (await stat(file)).mtimeMs - 60_000
    const fresh = vi.fn(async (p: string) => (await stat(p)).mtimeMs)
    configureFileSignatures({ mtimeOf: async () => stale, fresh })

    await cachedAnalysis('demo', file, vi.fn().mockResolvedValue({ value: 2 }))
    configureFileSignatures(null)

    expect(fresh).toHaveBeenCalledWith(file)
    expect(await peekAnalysis('demo', file)).toEqual({ value: 2 })
  })

  it('serves an entry already kept under the date the disk gives now instead of computing', async () => {
    const file = await makeFile()
    await cachedAnalysis('demo', file, vi.fn().mockResolvedValue({ value: 3 }))
    const stale = (await stat(file)).mtimeMs - 60_000
    configureFileSignatures({
      mtimeOf: async () => stale,
      fresh: async (p) => (await stat(p)).mtimeMs,
    })
    const compute = vi.fn()

    expect(await cachedAnalysis('demo', file, compute)).toEqual({ value: 3 })
    expect(compute).not.toHaveBeenCalled()
    configureFileSignatures(null)
  })
})

describe('peekAnalysis', () => {
  beforeEach(() => {
    rmSync(join(app.getPath('userData'), 'analysis-cache'), { recursive: true, force: true })
  })

  // The batch hydration's whole point: read a cached entry without ever running the
  // (expensive) compute the normal cachedAnalysis path falls back to on a miss.
  it('returns the cached payload for a warm entry without computing', async () => {
    const file = await makeFile()
    await cachedAnalysis('demo', file, vi.fn().mockResolvedValue({ value: 42 }))

    expect(await peekAnalysis('demo', file)).toEqual({ value: 42 })
  })

  // No entry yet for this namespace/path/mtime — the batch response must simply omit
  // the track rather than trigger a live compute (peek never computes).
  it('returns null for a cold entry', async () => {
    const file = await makeFile()
    expect(await peekAnalysis('demo', file)).toBeNull()
  })

  // A missing source file can't be stat-ed for its mtime, so there is no key to look
  // up — degrades to null like every other cache miss, never throws.
  it('returns null when the source file cannot be stat-ed', async () => {
    const gone = join(work, 'does-not-exist.aiff')
    expect(await peekAnalysis('demo', gone)).toBeNull()
  })

  // An edited file's old entry lives under a stale mtime key; the peek must follow the
  // live file, not serve the superseded analysis.
  it('returns null after the file mtime changes', async () => {
    const file = await makeFile()
    await cachedAnalysis('demo', file, vi.fn().mockResolvedValue({ value: 1 }))
    const later = new Date(Date.now() + 60_000)
    await utimes(file, later, later)

    expect(await peekAnalysis('demo', file)).toBeNull()
  })
})

// The track list only needs a verdict per row, but its hydration parsed each whole entry
// (a spectrogram with its image, a channel scan with its lanes: hundreds of KB a track)
// on every open of a big library. The projection is kept beside the entry after the
// first read, so later opens parse a few hundred bytes instead.
describe('peekVerdict', () => {
  beforeEach(() => {
    rmSync(join(app.getPath('userData'), 'analysis-cache'), { recursive: true, force: true })
  })

  it('projects the entry once and then serves the projection without reading the entry', async () => {
    const file = await makeFile()
    await cachedAnalysis('demo', file, vi.fn().mockResolvedValue({ big: 'x'.repeat(1000), v: 7 }))
    const project = vi.fn((entry: { v: number }) => ({ v: entry.v }))

    expect(await peekVerdict('demo', file, project)).toEqual({ v: 7 })
    const dirPath = join(app.getPath('userData'), 'analysis-cache')
    for (const name of await readdir(dirPath))
      if (!name.endsWith('.verdict.json')) await writeFile(join(dirPath, name), 'corrupt')

    expect(await peekVerdict('demo', file, project)).toEqual({ v: 7 })
    expect(project).toHaveBeenCalledTimes(1)
  })

  it('is null for a cold entry, like peekAnalysis', async () => {
    const file = await makeFile()
    expect(await peekVerdict('demo', file, (e) => e)).toBeNull()
  })

  // A recomputed entry (the old one dropped or evicted) must never be shadowed by the
  // verdict projected from the one before it.
  it('never serves a projection of the entry that was replaced', async () => {
    const file = await makeFile()
    const compute = vi.fn().mockResolvedValueOnce({ v: 1 }).mockResolvedValueOnce({ v: 2 })
    await cachedAnalysis('demo', file, compute)
    expect(await peekVerdict('demo', file, (e: { v: number }) => e.v)).toBe(1)
    await dropAnalysis('demo', file)
    await cachedAnalysis('demo', file, compute)

    expect(await peekVerdict('demo', file, (e: { v: number }) => e.v)).toBe(2)
  })
})

describe('clearAnalysisCache', () => {
  beforeEach(() => {
    rmSync(join(app.getPath('userData'), 'analysis-cache'), { recursive: true, force: true })
  })

  // The settings "empty cache" button: every analysis must be gone so the next open
  // recomputes from scratch (the whole point of the manual clear).
  it('deletes every cached entry so each file recomputes', async () => {
    const files = await Promise.all([makeFile(), makeFile()])
    for (const f of files) await cachedAnalysis('demo', f, vi.fn().mockResolvedValue({ v: 1 }))

    await clearAnalysisCache()

    const recompute = vi.fn().mockResolvedValue({ v: 2 })
    for (const f of files) await cachedAnalysis('demo', f, recompute)
    expect(recompute).toHaveBeenCalledTimes(files.length)
  })

  // Clearing a cache that was never written (fresh install, no analysis yet) is a
  // no-op, not an error — the button must work before any track is opened.
  it('is a no-op when the cache directory does not exist', async () => {
    await expect(clearAnalysisCache()).resolves.toBeUndefined()
  })
})

describe('analysisCacheStats', () => {
  beforeEach(() => {
    rmSync(join(app.getPath('userData'), 'analysis-cache'), { recursive: true, force: true })
  })

  // The settings hint shows how much is cached; an empty/absent cache reads as zero
  // rather than throwing, so the row renders on a fresh install.
  it('reports zero for an absent cache', async () => {
    expect(await analysisCacheStats()).toEqual({ files: 0, bytes: 0 })
  })

  // Counts every entry and sums their sizes so the hint reflects real disk use.
  it('counts entries and sums their bytes', async () => {
    const files = await Promise.all([makeFile(), makeFile(), makeFile()])
    for (const f of files) await cachedAnalysis('demo', f, vi.fn().mockResolvedValue({ v: 1 }))

    const stats = await analysisCacheStats()
    expect(stats.files).toBe(files.length)
    expect(stats.bytes).toBeGreaterThan(0)
  })
})

describe('walking a big cache', () => {
  const ENTRIES = 3000
  beforeEach(() => {
    const dir = join(app.getPath('userData'), 'analysis-cache')
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    for (let i = 0; i < ENTRIES; i++) writeFileSync(join(dir, `${i}.json`), '{}')
    statFlight.max = 0
  })

  it('prunes a few hundred entries at a time, as one stat per entry at once held the main thread for half a second at startup', async () => {
    await pruneAnalysisCache()
    expect(statFlight.max).toBeGreaterThan(0)
    expect(statFlight.max).toBeLessThanOrEqual(ENTRIES / 4)
    expect(await readdir(join(app.getPath('userData'), 'analysis-cache'))).toHaveLength(ENTRIES)
  })

  it('sizes the cache for Settings a few hundred entries at a time, for the same reason', async () => {
    expect(await analysisCacheStats()).toEqual({ files: ENTRIES, bytes: ENTRIES * 2 })
    expect(statFlight.max).toBeGreaterThan(0)
    expect(statFlight.max).toBeLessThanOrEqual(ENTRIES / 4)
  })
})

describe('pruneAnalysisCache', () => {
  beforeEach(() => {
    rmSync(join(app.getPath('userData'), 'analysis-cache'), { recursive: true, force: true })
    statFlight.gone = () => false
    statFlight.after = async () => {}
  })

  const cacheDir = (): string => join(app.getPath('userData'), 'analysis-cache')

  async function entryAged(file: string, secondsAgo: number): Promise<string> {
    const before = new Set(await readdir(cacheDir()).catch(() => []))
    await cachedAnalysis('demo', file, vi.fn().mockResolvedValue({ v: 1 }))
    const name = (await readdir(cacheDir())).find((n) => !before.has(n)) as string
    const when = (Date.now() - secondsAgo * 1000) / 1000
    await utimes(join(cacheDir(), name), when, when)
    return join(cacheDir(), name)
  }

  // The cap is a disk budget, not a file count: a track writes up to nine entries of
  // wildly different sizes (a 15 KB tag read next to a 400 KB channel scan), so a count
  // cap sized for "N tracks" held a fraction of that once the heavy probes ran.
  it('deletes the oldest entries until the cache fits the byte budget', async () => {
    const files = await Promise.all([makeFile(), makeFile(), makeFile()])
    const newest = await entryAged(files[0], 10)
    await entryAged(files[1], 30)
    await entryAged(files[2], 20)
    const oneEntry = (await stat(newest)).size

    await pruneAnalysisCache(oneEntry, undefined, 0)

    const recompute = vi.fn().mockResolvedValue({ v: 2 })
    expect(await cachedAnalysis('demo', files[0], recompute)).toEqual({ v: 1 })
    expect(recompute).not.toHaveBeenCalled()
    await cachedAnalysis('demo', files[1], recompute)
    await cachedAnalysis('demo', files[2], recompute)
    expect(recompute).toHaveBeenCalledTimes(2)
  })

  // The walk over a big cache takes seconds, and the app keeps dropping entries meanwhile
  // (a re-analysis, a recompute's projection, Settings' empty cache): one of them gone
  // must not cancel the whole run and leave the cache over its budget.
  it('still prunes when an entry disappears during the walk', async () => {
    const files = await Promise.all([makeFile(), makeFile(), makeFile()])
    const vanished = await entryAged(files[0], 10)
    const oldest = await entryAged(files[1], 30)
    const kept = await entryAged(files[2], 20)
    const oneEntry = (await stat(kept)).size
    statFlight.gone = (path) => path === vanished

    await pruneAnalysisCache(oneEntry, undefined, 0)

    expect(existsSync(oldest)).toBe(false)
    expect(existsSync(kept)).toBe(true)
  })

  // A hit during the walk makes the entry recent after its date was taken: evicting it on
  // that old date threw away what the list had just shown.
  it('keeps an entry read after the walk took its date', async () => {
    const [old, newer] = await Promise.all([makeFile(), makeFile()])
    const oldEntry = await entryAged(old, 100)
    await entryAged(newer, 50)
    const oneEntry = (await stat(oldEntry)).size
    statFlight.after = async (path) => {
      if (path !== oldEntry) return
      statFlight.after = async () => {}
      const now = new Date()
      await utimes(oldEntry, now, now)
    }

    await pruneAnalysisCache(oneEntry, undefined, 0)

    expect(existsSync(oldEntry)).toBe(true)
  })

  // Reading an entry is what makes it worth keeping. Ordering by write time alone
  // evicted a library's tag reads first (written at import, read on every reopen), so
  // each launch re-read every file off the NAS; a hit must count as recent use.
  it('keeps an entry that was read recently over one written more recently', async () => {
    const [used, unused] = await Promise.all([makeFile(), makeFile()])
    const usedEntry = await entryAged(used, 100)
    await entryAged(unused, 50)
    await cachedAnalysis('demo', used, vi.fn())
    const oneEntry = (await stat(usedEntry)).size

    await pruneAnalysisCache(oneEntry, undefined, 0)

    const recompute = vi.fn().mockResolvedValue({ v: 2 })
    expect(await cachedAnalysis('demo', used, recompute)).toEqual({ v: 1 })
    expect(recompute).not.toHaveBeenCalled()
  })

  // The list's hydration reads entries through peek, never through cachedAnalysis, so
  // peek has to count as use too or a library that is only reopened ages out anyway.
  it('counts a peek as recent use', async () => {
    const [peeked, unused] = await Promise.all([makeFile(), makeFile()])
    const peekedEntry = await entryAged(peeked, 100)
    await entryAged(unused, 50)
    await peekAnalysis('demo', peeked)

    await pruneAnalysisCache((await stat(peekedEntry)).size, undefined, 0)

    expect(await peekAnalysis('demo', peeked)).toEqual({ v: 1 })
    expect(await peekAnalysis('demo', unused)).toBeNull()
  })

  // A library bigger than the budget evicts its heavy entries every day. The list's verdict
  // is a few hundred bytes and is what marks a track analysed: losing it with the image sent
  // the sweep back over tracks it had already measured, so the analysis never added up.
  it('keeps every verdict and leaves them out of the byte budget', async () => {
    const [old, recent] = await Promise.all([makeFile(), makeFile()])
    const oldEntry = await entryAged(old, 100)
    await peekVerdict('demo', old, (e: { v: number }) => e.v)
    const longAgo = (Date.now() - 100_000) / 1000
    await utimes(oldEntry, longAgo, longAgo)
    const recentEntry = await entryAged(recent, 50)

    await pruneAnalysisCache((await stat(recentEntry)).size, undefined, 0)

    expect(await peekAnalysis('demo', old)).toBeNull()
    expect(await peekAnalysis('demo', recent)).toEqual({ v: 1 })
    expect(await peekVerdict('demo', old, () => 'recomputed')).toBe(1)
  })

  async function heavyEntryAged(file: string, secondsAgo: number): Promise<string> {
    const before = new Set(await readdir(cacheDir()).catch(() => []))
    await cachedAnalysis('demo', file, vi.fn().mockResolvedValue({ peaks: 'x'.repeat(4096) }))
    const name = (await readdir(cacheDir())).find((n) => !before.has(n)) as string
    const when = (Date.now() - secondsAgo * 1000) / 1000
    await utimes(join(cacheDir(), name), when, when)
    return join(cacheDir(), name)
  }

  // A library of 8000 tracks writes about 1 MB of wave, scan and spectrum image for each,
  // well past the budget. Evicting those by age took the tag reads, the BPM and the key of
  // the same tracks with them: a few KB each, yet each one a read off the NAS to get back.
  it('keeps the small results of a library whose heavy entries overflow the budget', async () => {
    const [small, heavyOld, heavyNew] = await Promise.all([makeFile(), makeFile(), makeFile()])
    await entryAged(small, 300)
    await heavyEntryAged(heavyOld, 200)
    const recent = await heavyEntryAged(heavyNew, 100)

    await pruneAnalysisCache((await stat(recent)).size, undefined, 1024)

    const recompute = vi.fn().mockResolvedValue({ v: 2 })
    expect(await cachedAnalysis('demo', small, recompute)).toEqual({ v: 1 })
    expect(await peekAnalysis('demo', heavyNew)).not.toBeNull()
    expect(await peekAnalysis('demo', heavyOld)).toBeNull()
    expect(recompute).not.toHaveBeenCalled()
  })

  it('bounds the small results by a budget of their own', async () => {
    const [old, recent] = await Promise.all([makeFile(), makeFile()])
    await entryAged(old, 200)
    const recentEntry = await entryAged(recent, 100)

    await pruneAnalysisCache(undefined, undefined, 1024, (await stat(recentEntry)).size)

    expect(await peekAnalysis('demo', recent)).toEqual({ v: 1 })
    expect(await peekAnalysis('demo', old)).toBeNull()
  })

  // A 0.70.0 spectrogram entry could persist a decode error carrying the child's
  // whole stdout — a 237 MB JSON that froze the main process on every re-parse.
  // Legit entries top out around 0.5 MB, so anything enormous is poison, not data,
  // and the startup prune must repair caches those builds left behind.
  it('deletes oversized entries even when under the count cap', async () => {
    rmSync(join(app.getPath('userData'), 'analysis-cache'), { recursive: true, force: true })
    const file = await makeFile()
    await cachedAnalysis('demo', file, vi.fn().mockResolvedValue({ v: 1 }))
    const dir = join(app.getPath('userData'), 'analysis-cache')
    await writeFile(join(dir, 'poisoned.json'), `"${'x'.repeat(2048)}"`)

    await pruneAnalysisCache(1024 * 1024, 1024)

    expect(existsSync(join(dir, 'poisoned.json'))).toBe(false)
    const recompute = vi.fn().mockResolvedValue({ v: 2 })
    expect(await cachedAnalysis('demo', file, recompute)).toEqual({ v: 1 })
    expect(recompute).not.toHaveBeenCalled()
  })
})

describe('carryAnalysis', () => {
  beforeEach(() => {
    rmSync(join(app.getPath('userData'), 'analysis-cache'), { recursive: true, force: true })
  })

  it("carries an entry to the file's new date so a tag-only rewrite does not re-measure", async () => {
    const file = await makeFile()
    const before = (await stat(file)).mtimeMs
    await cachedAnalysis('ns', file, async () => ({ value: 1 }))
    const later = new Date(Date.now() + 60_000)
    await utimes(file, later, later)
    await carryAnalysis(file, before, later.getTime(), ['ns'])
    const compute = vi.fn().mockResolvedValue({ value: 2 })

    const result = await cachedAnalysis('ns', file, compute)

    expect(result).toEqual({ value: 1 })
    expect(compute).not.toHaveBeenCalled()
  })

  it('does not carry a namespace it was not given, so tag reads are read again', async () => {
    const file = await makeFile()
    const before = (await stat(file)).mtimeMs
    await cachedAnalysis('ns', file, async () => ({ value: 1 }))
    const later = new Date(Date.now() + 60_000)
    await utimes(file, later, later)
    await carryAnalysis(file, before, later.getTime(), ['otro'])
    const compute = vi.fn().mockResolvedValue({ value: 2 })

    await cachedAnalysis('ns', file, compute)

    expect(compute).toHaveBeenCalledTimes(1)
  })
})

describe('an entry written while it is read', () => {
  const cacheDir = (): string => join(app.getPath('userData'), 'analysis-cache')
  const temps = async (): Promise<string[]> =>
    (await readdir(cacheDir())).filter((name) => !name.endsWith('.json'))
  let release: () => void = () => {}

  beforeEach(() => {
    rmSync(cacheDir(), { recursive: true, force: true })
    writeFlight.paused = 0
    writeFlight.held = new Promise<void>((resolve) => {
      release = resolve
    })
    renameFlight.refuse = () => null
    renameFlight.calls = 0
    renameFlight.slow = Promise.resolve()
    renameFlight.inFlight = 0
    renameFlight.maxInFlight = 0
  })
  afterEach(() => {
    writeFlight.holds = 0
    release()
    renameFlight.refuse = () => null
  })

  // A read that met the entry half rewritten took it for a miss and decoded the track again,
  // seconds off a NAS, for a track measured long before.
  it('keeps a whole entry while a new one is being written, so a measured track is not measured again', async () => {
    const file = await makeFile()
    const before = { round: 1, data: 'a'.repeat(4000) }
    const after = { round: 2, data: 'b'.repeat(4000) }
    await storeAnalysis('ns', file, before)
    const [entry] = await readdir(cacheDir())
    writeFlight.holds = 1
    const writing = storeAnalysis('ns', file, after)
    await vi.waitFor(() => expect(writeFlight.paused).toBe(1))
    const compute = vi.fn().mockResolvedValue({ round: 3 })

    const read = await cachedAnalysis('ns', file, compute)

    expect(compute).not.toHaveBeenCalled()
    expect(read).toEqual(after)
    expect(JSON.parse(readFileSync(join(cacheDir(), entry), 'utf-8'))).toEqual(before)
    release()
    await writing
    expect(await peekAnalysis('ns', file)).toEqual({ round: 2, data: 'b'.repeat(4000) })
  })

  it('keeps the later of two writes of the same entry whole, never a mix of both', async () => {
    const file = await makeFile()
    const first = { round: 1, data: 'a'.repeat(1000) }
    const second = { round: 2, data: 'b'.repeat(3000) }
    writeFlight.holds = 1
    const firstWrite = storeAnalysis('ns', file, first)
    await vi.waitFor(() => expect(writeFlight.paused).toBe(1))
    const secondWrite = storeAnalysis('ns', file, second)
    await vi.waitFor(async () => expect(await peekAnalysis('ns', file)).toEqual(second))
    release()
    await Promise.all([firstWrite, secondWrite])

    expect(await peekAnalysis('ns', file)).toEqual(second)
    expect(pendingAnalysisWrites()).toBe(0)
    expect(await temps()).toEqual([])
  })

  // Windows refuses the rename while an antivirus or the indexer holds the entry, for as long as
  // its scan lasts: every analysis waited up to 3 s for it, where writeFile over the open entry
  // had simply worked.
  describe('held by another program', () => {
    const platform = process.platform
    const realPause = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setInterval(() => {
          clearInterval(t)
          resolve()
        }, ms)
      })
    const until = async (check: () => Promise<boolean> | boolean) => {
      for (let i = 0; i < 100 && !(await check()); i++) await realPause(20)
    }
    // Lets the retries' waits go by until the check holds.
    const drive = async (check: () => Promise<boolean> | boolean) => {
      for (let i = 0; i < 200 && !(await check()); i++) {
        await vi.advanceTimersByTimeAsync(100)
        await realPause(5)
      }
    }
    const allLanded = async () => pendingAnalysisWrites() === 0 && (await temps()).length === 0
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout'] })
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    })
    afterEach(() => {
      vi.useRealTimers()
      Object.defineProperty(process, 'platform', { value: platform, configurable: true })
    })

    it('hands the result back at once and lands the entry once the holder lets go', async () => {
      const file = await makeFile()
      let refusals = 2
      renameFlight.refuse = () => (refusals-- > 0 ? 'EPERM' : null)

      const measured = cachedAnalysis('ns', file, async () => ({ round: 1 }))
      const first = await Promise.race([measured.then(() => 'back'), realPause(2000)])

      expect(first).toBe('back')
      expect(await temps()).toHaveLength(1)
      await drive(allLanded)
      expect(await peekAnalysis('ns', file)).toEqual({ round: 1 })
      expect(renameFlight.calls).toBe(3)
      expect(await temps()).toEqual([])
    })

    // A second ask in that window read the grid kept before and heard the track again.
    it('serves the value still landing to a read in the meantime, without measuring', async () => {
      const file = await makeFile()
      await storeAnalysis('ns', file, { round: 1 })
      renameFlight.calls = 0
      let refusals = 2
      renameFlight.refuse = () => (refusals-- > 0 ? 'EPERM' : null)
      await storeAnalysis('ns', file, { round: 2 })
      const compute = vi.fn().mockResolvedValue({ round: 3 })

      expect(await cachedAnalysis('ns', file, compute)).toEqual({ round: 2 })
      expect(await peekAnalysis('ns', file)).toEqual({ round: 2 })
      expect(compute).not.toHaveBeenCalled()
      expect(pendingAnalysisWrites()).toBe(1)

      await drive(allLanded)
      expect(pendingAnalysisWrites()).toBe(0)
      const [entry] = (await readdir(cacheDir())).filter((name) => name.endsWith('.json'))
      expect(JSON.parse(await readFile(join(cacheDir(), entry), 'utf-8'))).toEqual({ round: 2 })
      expect(await peekAnalysis('ns', file)).toEqual({ round: 2 })
    })

    it('goes back to the entry on disk once the held value gives up', async () => {
      const file = await makeFile()
      await storeAnalysis('ns', file, { round: 1 })
      renameFlight.refuse = () => 'EPERM'
      await storeAnalysis('ns', file, { round: 2 })
      expect(await peekAnalysis('ns', file)).toEqual({ round: 2 })

      await drive(allLanded)

      expect(pendingAnalysisWrites()).toBe(0)
      expect(await peekAnalysis('ns', file)).toEqual({ round: 1 })
    })

    // Auto on the Grid section forgets the entry to hear the track again.
    it('forgets a value still landing when the entry is dropped', async () => {
      const file = await makeFile()
      await storeAnalysis('ns', file, { round: 1 })
      renameFlight.calls = 0
      let refusals = 2
      renameFlight.refuse = () => (refusals-- > 0 ? 'EPERM' : null)
      await storeAnalysis('ns', file, { round: 2 })

      await dropAnalysis('ns', file)
      await drive(allLanded)
      renameFlight.refuse = () => null
      const compute = vi.fn().mockResolvedValue({ round: 3 })

      expect(await cachedAnalysis('ns', file, compute)).toEqual({ round: 3 })
      expect(compute).toHaveBeenCalledTimes(1)
      expect(pendingAnalysisWrites()).toBe(0)
    })

    const roundOf = (from: string): number =>
      (JSON.parse(readFileSync(from, 'utf-8')) as { round: number }).round

    // A big value still going down to its temporary when a newer one, held, was asked after it.
    it('lands the newer value when an older, slower write finishes its temporary after it', async () => {
      const file = await makeFile()
      renameFlight.refuse = (_to, from) =>
        roundOf(from) === 2 && refusalsOf2-- > 0 ? 'EPERM' : null
      let refusalsOf2 = 2
      writeFlight.holds = 1
      const older = storeAnalysis('ns', file, { round: 1, data: 'a'.repeat(4000) })
      await until(() => writeFlight.paused === 1)
      const newer = storeAnalysis('ns', file, { round: 2 })
      await until(async () => (await peekAnalysis<{ round: number }>('ns', file))?.round === 2)
      release()
      await Promise.all([older, newer])
      await drive(allLanded)

      expect(await peekAnalysis('ns', file)).toEqual({ round: 2 })
    })

    it('forgets a value whose rename was under way when the entry was dropped', async () => {
      const file = await makeFile()
      let slowRelease: () => void = () => {}
      renameFlight.slow = new Promise<void>((resolve) => {
        slowRelease = resolve
      })
      renameFlight.refuse = () => 'slow'
      const writing = storeAnalysis('ns', file, { round: 1 })
      await until(() => renameFlight.inFlight === 1)

      await dropAnalysis('ns', file)
      slowRelease()
      await writing
      await drive(allLanded)
      const compute = vi.fn().mockResolvedValue({ round: 2 })

      expect(await cachedAnalysis('ns', file, compute)).toEqual({ round: 2 })
      expect(compute).toHaveBeenCalledTimes(1)
    })

    // Two renames of one entry in flight can land in either order, the older one last.
    it('never renames one entry twice at once', async () => {
      const file = await makeFile()
      let slowRelease: () => void = () => {}
      renameFlight.slow = new Promise<void>((resolve) => {
        slowRelease = resolve
      })
      renameFlight.refuse = (_to, from) => (roundOf(from) === 2 ? 'slow' : null)
      writeFlight.holds = 1
      const older = storeAnalysis('ns', file, { round: 1, data: 'a'.repeat(4000) })
      await until(() => writeFlight.paused === 1)
      const newer = storeAnalysis('ns', file, { round: 2 })
      await until(async () => (await peekAnalysis<{ round: number }>('ns', file))?.round === 2)
      await realPause(50)
      release()
      await older
      slowRelease()
      await newer
      await drive(allLanded)

      expect(renameFlight.maxInFlight).toBe(1)
      expect(await peekAnalysis('ns', file)).toEqual({ round: 2 })
    })

    // A retry of the older value already inside its rename when the newer one lands.
    it('lands the newer value when a retry of the older one was already renaming', async () => {
      const file = await makeFile()
      let slowRelease: () => void = () => {}
      renameFlight.slow = new Promise<void>((resolve) => {
        slowRelease = resolve
      })
      let tries = 0
      renameFlight.refuse = (_to, from) => {
        if (roundOf(from) !== 1) return null
        tries += 1
        return tries <= 2 ? 'EPERM' : 'slow'
      }
      await storeAnalysis('ns', file, { round: 1 })
      await drive(() => tries === 3)

      await storeAnalysis('ns', file, { round: 2 })
      slowRelease()
      await drive(allLanded)

      expect(await peekAnalysis('ns', file)).toEqual({ round: 2 })
    })

    // A later write that fails hard must not take down the older one still retrying.
    it('still lands the older value when a newer one fails hard while it retries', async () => {
      const file = await makeFile()
      let refusalsOf1 = 2
      renameFlight.refuse = (_to, from) => {
        const round = roundOf(from)
        if (round === 2) return 'ENOENT'
        return refusalsOf1-- > 0 ? 'EPERM' : null
      }
      await storeAnalysis('ns', file, { round: 1 })
      await storeAnalysis('ns', file, { round: 2 })
      await drive(allLanded)
      const compute = vi.fn().mockResolvedValue({ round: 3 })

      expect(await cachedAnalysis('ns', file, compute)).toEqual({ round: 1 })
      expect(compute).not.toHaveBeenCalled()
    })

    // A recompute drops the projection of the entry it replaces, also one Windows still holds.
    it('never serves, nor lands, the projection of the entry a recompute replaced', async () => {
      const file = await makeFile()
      await cachedAnalysis('ns', file, async () => ({ round: 1 }))
      let verdictRefusals = 2
      renameFlight.refuse = (to) =>
        to.endsWith('.verdict.json') && verdictRefusals-- > 0 ? 'EPERM' : null
      const project = (entry: { round: number }) => entry.round
      expect(await peekVerdict('ns', file, project)).toBe(1)
      await dropAnalysis('ns', file)

      await cachedAnalysis('ns', file, async () => ({ round: 2 }))
      expect(await peekVerdict('ns', file, project)).toBe(2)
      await drive(allLanded)

      expect(await peekVerdict('ns', file, project)).toBe(2)
    })

    it('never puts back an older value that lands after a newer one', async () => {
      const file = await makeFile()
      await storeAnalysis('ns', file, { round: 1 })
      renameFlight.calls = 0
      let refusals = 2
      renameFlight.refuse = () => (refusals-- > 0 ? 'EPERM' : null)
      await storeAnalysis('ns', file, { round: 2 })

      await storeAnalysis('ns', file, { round: 3 })
      await drive(allLanded)

      expect(await peekAnalysis('ns', file)).toEqual({ round: 3 })
      expect(await temps()).toEqual([])
    })

    it('leaves the entry kept before, and no temporary, when the holder never lets go', async () => {
      const file = await makeFile()
      await storeAnalysis('ns', file, { round: 1 })
      renameFlight.refuse = () => 'EPERM'

      await storeAnalysis('ns', file, { round: 2 })
      await drive(allLanded)

      expect(await peekAnalysis('ns', file)).toEqual({ round: 1 })
      expect(await temps()).toEqual([])
    })
  })

  // The app closed between writing an entry and putting it in place.
  it('never serves a temporary left behind, and sweeps it once it is old', async () => {
    const file = await makeFile()
    await storeAnalysis('ns', file, { round: 1 })
    const [entry] = await readdir(cacheDir())
    const orphan = `${entry}.4242-1.tmp`
    await rename(join(cacheDir(), entry), join(cacheDir(), orphan))

    expect(await peekAnalysis('ns', file)).toBeNull()
    expect(await temps()).toEqual([orphan])
    await pruneAnalysisCache()
    expect(await temps()).toEqual([orphan])
    const old = (Date.now() - 2 * 60 * 60 * 1000) / 1000
    await utimes(join(cacheDir(), orphan), old, old)
    await pruneAnalysisCache()
    expect(await temps()).toEqual([])
  })
})
