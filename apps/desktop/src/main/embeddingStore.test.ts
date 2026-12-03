import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EMBEDDING_MODEL } from '../shared/embeddingAssets'
import { openEmbeddingStore } from './embeddingStore'

const DIM = 1024
const vec = (seed: number) => Float32Array.from({ length: DIM }, (_, i) => seed + i / 1000)

let dir: string

beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), 'surco-embedding-store-')), 'similar')
})

afterEach(async () => {
  await rm(join(dir, '..'), { recursive: true, force: true })
})

describe('embeddingStore', () => {
  it('keeps embeddings across a reopen so hours of analysis survive a restart', async () => {
    const store = await openEmbeddingStore(dir)
    await store.put('/a.mp3', 10, vec(1))
    await store.put('/b.mp3', 20, vec(2))
    const reopened = await openEmbeddingStore(dir)
    expect(Array.from(reopened.get('/a.mp3', 10) ?? [])).toEqual(Array.from(vec(1)))
    expect(Array.from(reopened.get('/b.mp3', 20) ?? [])).toEqual(Array.from(vec(2)))
  })

  it('returns nothing when the mtime differs because the track was edited outside Surco', async () => {
    const store = await openEmbeddingStore(dir)
    await store.put('/a.mp3', 10, vec(1))
    expect(store.get('/a.mp3', 11)).toBeUndefined()
  })

  it('reuses the row of a path put again so the data file does not grow on every edit', async () => {
    const store = await openEmbeddingStore(dir)
    await store.put('/a.mp3', 10, vec(1))
    await store.put('/a.mp3', 11, vec(3))
    expect((await stat(join(dir, `${EMBEDDING_MODEL}.f32`))).size).toBe(DIM * 4)
    const reopened = await openEmbeddingStore(dir)
    expect(Array.from(reopened.get('/a.mp3', 11) ?? [])).toEqual(Array.from(vec(3)))
  })

  it('carry keeps the embedding under the new mtime because rewriting tags does not change the audio', async () => {
    const store = await openEmbeddingStore(dir)
    await store.put('/a.mp3', 10, vec(1))
    await store.carry('/a.mp3', 50)
    const reopened = await openEmbeddingStore(dir)
    expect(reopened.get('/a.mp3', 10)).toBeUndefined()
    expect(Array.from(reopened.get('/a.mp3', 50) ?? [])).toEqual(Array.from(vec(1)))
  })

  it('carry on an unknown path does nothing', async () => {
    const store = await openEmbeddingStore(dir)
    await store.carry('/nope.mp3', 5)
    expect(store.entries().size).toBe(0)
  })

  it('opens empty when the index is corrupt instead of blocking the feature', async () => {
    const store = await openEmbeddingStore(dir)
    await store.put('/a.mp3', 10, vec(1))
    await writeFile(join(dir, `${EMBEDDING_MODEL}.json`), '{not json')
    const reopened = await openEmbeddingStore(dir)
    expect(reopened.entries().size).toBe(0)
    await reopened.put('/b.mp3', 1, vec(2))
    expect(reopened.get('/b.mp3', 1)).toBeDefined()
  })

  it('drops index entries whose rows are missing from a truncated data file', async () => {
    const store = await openEmbeddingStore(dir)
    await store.put('/a.mp3', 10, vec(1))
    await store.put('/b.mp3', 20, vec(2))
    await writeFile(join(dir, `${EMBEDDING_MODEL}.f32`), Buffer.from(vec(1).buffer))
    const reopened = await openEmbeddingStore(dir)
    expect([...reopened.entries().keys()]).toEqual(['/a.mp3'])
  })

  it('rejects a vector of the wrong length so a bad row never shifts the others', async () => {
    const store = await openEmbeddingStore(dir)
    await expect(store.put('/a.mp3', 1, new Float32Array(10))).rejects.toThrow(
      'embedding must have 1024 values',
    )
  })

  it('keeps every entry when puts run concurrently', async () => {
    const store = await openEmbeddingStore(dir)
    await Promise.all(Array.from({ length: 30 }, (_, i) => store.put(`/t${i}.mp3`, i, vec(i))))
    const reopened = await openEmbeddingStore(dir)
    expect(reopened.entries().size).toBe(30)
    for (let i = 0; i < 30; i++) {
      expect(Array.from(reopened.get(`/t${i}.mp3`, i) ?? [])).toEqual(Array.from(vec(i)))
    }
  })

  it('clear removes both files but leaves the shared directory alone', async () => {
    const store = await openEmbeddingStore(dir)
    await store.put('/a.mp3', 10, vec(1))
    await writeFile(join(dir, 'yamnet.onnx'), 'model')
    await store.clear()
    expect((await readdir(dir)).sort()).toEqual(['yamnet.onnx'])
    expect(store.entries().size).toBe(0)
    expect((await openEmbeddingStore(dir)).entries().size).toBe(0)
  })

  it('reopens 2000 embeddings fast enough not to delay the first similar lookup', async () => {
    const store = await openEmbeddingStore(dir)
    const v = vec(1)
    for (let i = 0; i < 2000; i++) await store.put(`/t${i}.mp3`, i, v)
    const start = performance.now()
    const reopened = await openEmbeddingStore(dir)
    const elapsed = performance.now() - start
    expect(reopened.entries().size).toBe(2000)
    expect(elapsed).toBeLessThan(200)
  })
})
