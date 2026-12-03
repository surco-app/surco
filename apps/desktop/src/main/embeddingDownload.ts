import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { EmbeddingAsset } from '../shared/embeddingAssets'
import { EMBEDDING_ASSETS } from '../shared/embeddingAssets'

interface DownloadOptions {
  assets?: readonly EmbeddingAsset[]
  fetchImpl?: typeof fetch
  signal?: AbortSignal
  onProgress?: (received: number, total: number) => void
}

const hasExactSize = async (path: string, bytes: number) => {
  try {
    return (await stat(path)).size === bytes
  } catch {
    return false
  }
}

export const embeddingAssetsReady = async (
  dir: string,
  assets: readonly EmbeddingAsset[] = EMBEDDING_ASSETS,
): Promise<boolean> => {
  const present = await Promise.all(assets.map((a) => hasExactSize(join(dir, a.name), a.bytes)))
  return present.every(Boolean)
}

export const removeEmbeddingAssets = async (dir: string): Promise<void> => {
  await rm(dir, { recursive: true, force: true })
}

const writeChunk = (out: ReturnType<typeof createWriteStream>, chunk: Uint8Array) =>
  new Promise<void>((resolve, reject) => {
    out.write(chunk, (err) => (err ? reject(err) : resolve()))
  })

const closeStream = (out: ReturnType<typeof createWriteStream>) =>
  new Promise<void>((resolve, reject) => {
    out.once('error', reject)
    out.end(() => resolve())
  })

// createWriteStream opens the file asynchronously; removing the .part before it closed would let it reappear.
const destroyStream = (out: ReturnType<typeof createWriteStream>) =>
  new Promise<void>((resolve) => {
    if (out.closed) return resolve()
    out.once('close', () => resolve())
    out.destroy()
  })

export const downloadEmbeddingAssets = async (
  dir: string,
  { assets = EMBEDDING_ASSETS, fetchImpl = fetch, signal, onProgress }: DownloadOptions = {},
): Promise<void> => {
  await mkdir(dir, { recursive: true })
  const total = assets.reduce((sum, a) => sum + a.bytes, 0)
  let received = 0

  for (const asset of assets) {
    const target = join(dir, asset.name)
    if (await hasExactSize(target, asset.bytes)) {
      received += asset.bytes
      onProgress?.(received, total)
      continue
    }

    const part = `${target}.part`
    const out = createWriteStream(part)
    const startOfAsset = received
    try {
      const response = await fetchImpl(asset.url, { signal })
      if (!response.ok || !response.body) {
        throw new Error(`embedding asset download failed: ${asset.name} ${response.status}`)
      }
      const hash = createHash('sha256')
      const reader = response.body.getReader()
      for (;;) {
        signal?.throwIfAborted()
        const { done, value } = await reader.read()
        if (done) break
        hash.update(value)
        await writeChunk(out, value)
        received += value.length
        onProgress?.(received, total)
      }
      await closeStream(out)
      if (hash.digest('hex') !== asset.sha256) {
        throw new Error(`embedding asset hash mismatch: ${asset.name}`)
      }
      await rename(part, target)
    } catch (error) {
      received = startOfAsset
      await destroyStream(out)
      await rm(part, { force: true })
      throw error
    }
  }
}
