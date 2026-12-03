import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { app, ipcMain } from 'electron'
import log from 'electron-log/main'
import { EMBEDDING_ASSETS } from '../shared/embeddingAssets'
import { rankSimilar, type SimilarStatus } from '../shared/similar'
import { analysisLimiter } from './analysisLimiter'
import {
  downloadEmbeddingAssets,
  embeddingAssetsReady,
  removeEmbeddingAssets,
} from './embeddingDownload'
import { type EmbeddingStore, openEmbeddingStore } from './embeddingStore'
import { decodeMono16k } from './ffmpeg'
import { getSettings, saveSettings } from './settings'
import { runInWorker } from './worker'

const PROGRESS_INTERVAL_MS = 100

interface Deps {
  broadcast: (channel: string, status: SimilarStatus) => void
}

const assetsWithBaseUrl = () => {
  const base = process.env.SURCO_SIMILAR_BASE_URL
  if (!base) return EMBEDDING_ASSETS
  const prefix = base.endsWith('/') ? base : `${base}/`
  return EMBEDDING_ASSETS.map((asset) => ({ ...asset, url: prefix + asset.name }))
}

const mtimeOf = async (path: string): Promise<number | null> =>
  stat(path).then(
    (s) => s.mtimeMs,
    () => null,
  )

export function registerEmbeddingIpc({ broadcast }: Deps) {
  const dir = join(app.getPath('userData'), 'embeddings')
  const assetsDir = join(dir, 'assets')
  let status: SimilarStatus = { state: 'off' }
  let download: { controller: AbortController; done: Promise<void> } | undefined
  let storePromise: Promise<EmbeddingStore> | undefined
  const store = () => {
    storePromise ??= openEmbeddingStore(dir)
    return storePromise
  }
  const inFlight = new Map<string, Promise<boolean>>()
  let warned = false

  const setStatus = (next: SimilarStatus) => {
    status = next
    broadcast('similar:status', next)
  }

  const started = (async () => {
    if (getSettings().similarSound && (await embeddingAssetsReady(assetsDir, assetsWithBaseUrl())))
      status = { state: 'ready' }
  })()

  const runDownload = async (controller: AbortController) => {
    let lastSent = 0
    setStatus({ state: 'downloading', received: 0, total: 0 })
    try {
      await downloadEmbeddingAssets(assetsDir, {
        assets: assetsWithBaseUrl(),
        signal: controller.signal,
        onProgress: (received, total) => {
          const now = Date.now()
          if (now - lastSent < PROGRESS_INTERVAL_MS) return
          lastSent = now
          setStatus({ state: 'downloading', received, total })
        },
      })
    } catch (error) {
      if (controller.signal.aborted) return
      log.warn('similar: engine download failed', String(error))
      setStatus({ state: 'failed' })
      return
    }
    if (controller.signal.aborted) return
    saveSettings({ similarSound: true })
    setStatus({ state: 'ready' })
  }

  const embed = async (path: string, mtimeMs: number): Promise<boolean> => {
    const vectors = await store()
    try {
      const pcm = await decodeMono16k(path)
      const vector = await runInWorker<Float32Array>({ type: 'embedding', assetsDir, pcm })
      // disable() may have cleared the store while this track was decoding
      if (status.state !== 'ready') return false
      await vectors.put(path, mtimeMs, vector)
      return true
    } catch (error) {
      if (!warned) {
        warned = true
        log.warn('similar: embedding failed', path, String(error))
      }
      return false
    }
  }

  ipcMain.handle('similar:status', async () => {
    await started
    return status
  })

  ipcMain.handle('similar:enable', async () => {
    await started
    if (status.state === 'ready') return
    if (!download) {
      const controller = new AbortController()
      const done = runDownload(controller).finally(() => {
        download = undefined
      })
      download = { controller, done }
    }
    await download.done
  })

  ipcMain.handle('similar:disable', async () => {
    await started
    const running = download
    running?.controller.abort()
    await running?.done
    await removeEmbeddingAssets(assetsDir)
    await (await store()).clear()
    saveSettings({ similarSound: false })
    setStatus({ state: 'off' })
  })

  ipcMain.handle('similar:compute', async (_event, path: string) => {
    await started
    if (status.state !== 'ready') return false
    const mtimeMs = await mtimeOf(path)
    if (mtimeMs === null) return false
    if ((await store()).get(path, mtimeMs)) return true
    const pending = inFlight.get(path)
    if (pending) return pending
    const job = analysisLimiter
      .run(() => embed(path, mtimeMs), 'low')
      .finally(() => inFlight.delete(path))
    inFlight.set(path, job)
    return job
  })

  ipcMain.handle('similar:missing', async (_event, paths: string[]) => {
    const vectors = await store()
    const missing: string[] = []
    for (const path of paths) {
      const mtimeMs = await mtimeOf(path)
      if (mtimeMs !== null && !vectors.get(path, mtimeMs)) missing.push(path)
    }
    return missing
  })

  ipcMain.handle('similar:rank', async (_event, seedPath: string, paths: string[], limit: number) =>
    rankSimilar(seedPath, (await store()).entries(), paths, limit).map(({ id, score }) => ({
      path: id,
      score,
    })),
  )

  return {
    started,
    flush: async () => {
      if (storePromise) await (await storePromise).flush()
    },
    // Only a vector computed for the old date moves: the audio is unchanged, but a vector that
    // was already stale must not be revived by a tag write.
    carry: async (path: string, fromMtimeMs: number, toMtimeMs: number) => {
      await started
      if (status.state !== 'ready') return
      const vectors = await store()
      if (vectors.get(path, fromMtimeMs)) await vectors.carry(path, toMtimeMs)
    },
  }
}
