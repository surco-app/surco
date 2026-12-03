import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMBEDDING_MODEL } from '../shared/embeddingAssets'
import { type EmbeddingStore, openEmbeddingStore } from './embeddingStore'

const fsControl = vi.hoisted(() => ({
  openError: undefined as string | undefined,
  renames: 0,
  onRename: undefined as (() => void) | undefined,
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    open: (...args: Parameters<typeof actual.open>) => {
      if (fsControl.openError && args[1] === 'r+') {
        return Promise.reject(
          Object.assign(new Error('open failed'), { code: fsControl.openError }),
        )
      }
      return actual.open(...args)
    },
    rename: (...args: Parameters<typeof actual.rename>) => {
      fsControl.renames++
      fsControl.onRename?.()
      return actual.rename(...args)
    },
  }
})

const DIM = 1024
const vec = (seed: number) => Float32Array.from({ length: DIM }, (_, i) => seed + i / 1000)

let dir: string
let opened: EmbeddingStore[] = []

// A store left with a pending index write would fire its timer inside a later test and recreate
// this test's deleted folder, so every store is flushed before the folder goes.
const openStore = async () => {
  const store = await openEmbeddingStore(dir)
  opened.push(store)
  return store
}

beforeEach(async () => {
  fsControl.openError = undefined
  fsControl.renames = 0
  fsControl.onRename = undefined
  dir = join(await mkdtemp(join(tmpdir(), 'surco-embedding-store-')), 'similar')
})

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(opened.map((store) => store.flush().catch(() => undefined)))
  opened = []
  await rm(join(dir, '..'), { recursive: true, force: true })
})

describe('embeddingStore', () => {
  it('keeps embeddings across a reopen so hours of analysis survive a restart', async () => {
    const store = await openStore()
    await store.put('/a.mp3', 10, vec(1))
    await store.put('/b.mp3', 20, vec(2))
    await store.flush()
    const reopened = await openStore()
    expect(Array.from(reopened.get('/a.mp3', 10) ?? [])).toEqual(Array.from(vec(1)))
    expect(Array.from(reopened.get('/b.mp3', 20) ?? [])).toEqual(Array.from(vec(2)))
  })

  it('returns nothing when the mtime differs because the track was edited outside Surco', async () => {
    const store = await openStore()
    await store.put('/a.mp3', 10, vec(1))
    expect(store.get('/a.mp3', 11)).toBeUndefined()
  })

  it('reuses the row of a path put again so the data file does not grow on every edit', async () => {
    const store = await openStore()
    await store.put('/a.mp3', 10, vec(1))
    await store.put('/a.mp3', 11, vec(3))
    await store.flush()
    expect((await stat(join(dir, `${EMBEDDING_MODEL}.f32`))).size).toBe(DIM * 4)
    const reopened = await openStore()
    expect(Array.from(reopened.get('/a.mp3', 11) ?? [])).toEqual(Array.from(vec(3)))
  })

  it('carry keeps the embedding under the new mtime because rewriting tags does not change the audio', async () => {
    const store = await openStore()
    await store.put('/a.mp3', 10, vec(1))
    await store.carry('/a.mp3', 50)
    await store.flush()
    const reopened = await openStore()
    expect(reopened.get('/a.mp3', 10)).toBeUndefined()
    expect(Array.from(reopened.get('/a.mp3', 50) ?? [])).toEqual(Array.from(vec(1)))
  })

  it('carry on an unknown path does nothing', async () => {
    const store = await openStore()
    await store.carry('/nope.mp3', 5)
    expect(store.entries().size).toBe(0)
  })

  it('opens empty when the index is corrupt instead of blocking the feature', async () => {
    const store = await openStore()
    await store.put('/a.mp3', 10, vec(1))
    await store.flush()
    await writeFile(join(dir, `${EMBEDDING_MODEL}.json`), '{not json')
    const reopened = await openStore()
    expect(reopened.entries().size).toBe(0)
    await reopened.put('/b.mp3', 1, vec(2))
    expect(reopened.get('/b.mp3', 1)).toBeDefined()
  })

  it('drops index entries whose rows are missing from a truncated data file', async () => {
    const store = await openStore()
    await store.put('/a.mp3', 10, vec(1))
    await store.put('/b.mp3', 20, vec(2))
    await store.flush()
    await writeFile(join(dir, `${EMBEDDING_MODEL}.f32`), Buffer.from(vec(1).buffer))
    const reopened = await openStore()
    expect([...reopened.entries().keys()]).toEqual(['/a.mp3'])
  })

  it('rejects a vector of the wrong length so a bad row never shifts the others', async () => {
    const store = await openStore()
    await expect(store.put('/a.mp3', 1, new Float32Array(10))).rejects.toThrow(
      'embedding must have 1024 values',
    )
  })

  it('keeps every entry when puts run concurrently', async () => {
    const store = await openStore()
    await Promise.all(Array.from({ length: 30 }, (_, i) => store.put(`/t${i}.mp3`, i, vec(i))))
    await store.flush()
    const reopened = await openStore()
    expect(reopened.entries().size).toBe(30)
    for (let i = 0; i < 30; i++) {
      expect(Array.from(reopened.get(`/t${i}.mp3`, i) ?? [])).toEqual(Array.from(vec(i)))
    }
  })

  it('clear removes both files but leaves the shared directory alone', async () => {
    const store = await openStore()
    await store.put('/a.mp3', 10, vec(1))
    await store.flush()
    await writeFile(join(dir, 'yamnet.onnx'), 'model')
    await store.clear()
    expect((await readdir(dir)).sort()).toEqual(['yamnet.onnx'])
    expect(store.entries().size).toBe(0)
    expect((await openStore()).entries().size).toBe(0)
  })

  it('reopens 2000 embeddings fast enough not to delay the first similar lookup', async () => {
    const store = await openStore()
    const v = vec(1)
    for (let i = 0; i < 2000; i++) await store.put(`/t${i}.mp3`, i, v)
    await store.flush()
    const start = performance.now()
    const reopened = await openStore()
    const elapsed = performance.now() - start
    expect(reopened.entries().size).toBe(2000)
    expect(elapsed).toBeLessThan(200)
  }, 60_000)

  it('a transient open error rejects the put and keeps the existing data, never truncating it', async () => {
    const store = await openStore()
    await store.put('/a.mp3', 10, vec(1))
    await store.flush()
    fsControl.openError = 'EBUSY'
    await expect(store.put('/b.mp3', 20, vec(2))).rejects.toThrow('open failed')
    fsControl.openError = undefined
    const reopened = await openStore()
    expect(Array.from(reopened.get('/a.mp3', 10) ?? [])).toEqual(Array.from(vec(1)))
    expect(reopened.get('/b.mp3', 20)).toBeUndefined()
  })

  it('writes the index once every thirty seconds of puts so a long indexing run does not rewrite it after every track', async () => {
    const store = await openStore()
    vi.useFakeTimers()
    for (let i = 0; i < 20; i++) await store.put(`/t${i}.mp3`, i, vec(i))
    await vi.advanceTimersByTimeAsync(29_999)
    expect(vi.getTimerCount()).toBe(1)
    expect(fsControl.renames).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(fsControl.renames).toBe(1))
  })

  it('flush persists pending entries so a quit right after indexing loses nothing', async () => {
    const store = await openStore()
    await store.put('/a.mp3', 10, vec(1))
    await store.flush()
    expect((await openStore()).get('/a.mp3', 10)).toBeDefined()
  })

  // Quitting waits only while something is pending: holding every quit to flush nothing is
  // what left the app unable to quit.
  it('reports nothing pending until a vector waits for its index write', async () => {
    const store = await openStore()
    expect(store.pending()).toBe(false)
    await store.put('/a.mp3', 10, vec(1))
    expect(store.pending()).toBe(true)
    await store.flush()
    expect(store.pending()).toBe(false)
  })

  it('stays pending while the index is being written so a quit mid-write still waits', async () => {
    const store = await openStore()
    await store.put('/a.mp3', 10, vec(1))
    let duringWrite: boolean | undefined
    fsControl.onRename = () => {
      duringWrite = store.pending()
    }
    await store.flush()
    expect(duringWrite).toBe(true)
  })

  it('clear cancels a pending index write so cleared entries do not come back', async () => {
    const store = await openStore()
    vi.useFakeTimers()
    await store.put('/a.mp3', 10, vec(1))
    await store.clear()
    await vi.advanceTimersByTimeAsync(31_000)
    await store.flush()
    expect(fsControl.renames).toBe(0)
    expect((await openStore()).entries().size).toBe(0)
  })

  it('skips all-zero rows on open because an unflushed row after power loss looks like a vector', async () => {
    const store = await openStore()
    await store.put('/a.mp3', 10, new Float32Array(DIM))
    await store.put('/b.mp3', 20, vec(2))
    await store.flush()
    expect([...(await openStore()).entries().keys()]).toEqual(['/b.mp3'])
  })
})
