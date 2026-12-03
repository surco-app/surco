import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EmbeddingAsset } from '../shared/embeddingAssets'
import {
  downloadEmbeddingAssets,
  embeddingAssetsReady,
  removeEmbeddingAssets,
} from './embeddingDownload'

const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')

const makeAsset = (name: string, data: Buffer): EmbeddingAsset => ({
  name,
  bytes: data.length,
  sha256: sha(data),
  url: `https://example.test/${name}`,
})

const bodies = {
  'a.onnx': Buffer.alloc(3000, 1),
  'b.wasm': Buffer.alloc(2000, 2),
}
const assets = [makeAsset('a.onnx', bodies['a.onnx']), makeAsset('b.wasm', bodies['b.wasm'])]

const chunked = (data: Buffer, onChunk?: (index: number) => void) => {
  let offset = 0
  let index = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= data.length) {
        controller.close()
        return
      }
      onChunk?.(index++)
      controller.enqueue(new Uint8Array(data.subarray(offset, offset + 700)))
      offset += 700
    },
  })
}

const servingFetch = (overrides: Record<string, Buffer> = {}) =>
  vi.fn(async (input: string | URL) => {
    const name = String(input).split('/').pop() as keyof typeof bodies
    return new Response(chunked(overrides[name] ?? bodies[name]))
  }) as unknown as typeof fetch

let dir: string

beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), 'surco-embedding-')), 'models')
})

afterEach(async () => {
  await rm(join(dir, '..'), { recursive: true, force: true })
})

describe('downloadEmbeddingAssets', () => {
  it('downloads every asset and reports progress up to the total so the UI can show a full bar', async () => {
    const progress: Array<[number, number]> = []
    await downloadEmbeddingAssets(dir, {
      assets,
      fetchImpl: servingFetch(),
      onProgress: (received, total) => progress.push([received, total]),
    })
    expect(progress.at(-1)).toEqual([5000, 5000])
    expect(progress.every(([, total]) => total === 5000)).toBe(true)
    expect(await embeddingAssetsReady(dir, assets)).toBe(true)
  })

  it('refuses a body whose hash differs and leaves nothing loadable behind', async () => {
    const tampered = Buffer.alloc(3000, 9)
    await expect(
      downloadEmbeddingAssets(dir, {
        assets,
        fetchImpl: servingFetch({ 'a.onnx': tampered }),
      }),
    ).rejects.toThrow('embedding asset hash mismatch: a.onnx')
    expect(await readdir(dir)).toEqual([])
  })

  it('rejects a non-OK response and removes the partial file', async () => {
    const fetchImpl = (async () => new Response('nope', { status: 404 })) as unknown as typeof fetch
    await expect(downloadEmbeddingAssets(dir, { assets, fetchImpl })).rejects.toThrow(
      'embedding asset download failed: a.onnx 404',
    )
    expect(await readdir(dir)).toEqual([])
  })

  it('rejects cleanly when the partial file cannot be written instead of crashing the main process', async () => {
    await mkdir(join(dir, 'a.onnx.part'), { recursive: true })
    const uncaught = vi.fn()
    process.on('uncaughtException', uncaught)
    try {
      await expect(
        downloadEmbeddingAssets(dir, { assets, fetchImpl: servingFetch() }),
      ).rejects.toThrow()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(uncaught).not.toHaveBeenCalled()
    } finally {
      process.off('uncaughtException', uncaught)
    }
  })

  it('aborts mid-download with an AbortError and leaves no .part so a retry starts clean', async () => {
    const controller = new AbortController()
    const fetchImpl = (async (_input: string | URL, init?: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new Uint8Array(500))
          init?.signal?.addEventListener('abort', () => c.error(init.signal?.reason))
          queueMicrotask(() => controller.abort())
        },
      })
      return new Response(stream)
    }) as unknown as typeof fetch
    await expect(
      downloadEmbeddingAssets(dir, { assets, fetchImpl, signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(await readdir(dir)).toEqual([])
  })

  it('does not request an asset already present with the exact size and counts it as received', async () => {
    await downloadEmbeddingAssets(dir, { assets, fetchImpl: servingFetch() })
    const fetchImpl = servingFetch()
    const progress: number[] = []
    await downloadEmbeddingAssets(dir, {
      assets,
      fetchImpl,
      onProgress: (received) => progress.push(received),
    })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(progress.at(-1)).toBe(5000)
  })

  it('downloads only the missing asset when the other is present', async () => {
    await downloadEmbeddingAssets(dir, { assets, fetchImpl: servingFetch() })
    await rm(join(dir, 'b.wasm'))
    const fetchImpl = servingFetch()
    await downloadEmbeddingAssets(dir, { assets, fetchImpl })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})

describe('embeddingAssetsReady', () => {
  it('is false when a file has the wrong size, so a truncated file is never loaded', async () => {
    await downloadEmbeddingAssets(dir, { assets, fetchImpl: servingFetch() })
    await writeFile(join(dir, 'b.wasm'), Buffer.alloc(10))
    expect(await embeddingAssetsReady(dir, assets)).toBe(false)
  })

  it('is false when the folder does not exist', async () => {
    expect(await embeddingAssetsReady(dir, assets)).toBe(false)
  })
})

describe('removeEmbeddingAssets', () => {
  it('leaves the folder without assets so switching the feature off frees the disk', async () => {
    await downloadEmbeddingAssets(dir, { assets, fetchImpl: servingFetch() })
    await removeEmbeddingAssets(dir)
    await expect(stat(join(dir, 'a.onnx'))).rejects.toThrow()
    expect(await embeddingAssetsReady(dir, assets)).toBe(false)
  })
})
