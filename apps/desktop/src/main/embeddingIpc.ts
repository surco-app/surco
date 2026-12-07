import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { app, ipcMain } from 'electron'
import log from 'electron-log/main'
import { EMBEDDING_ASSETS, EMBEDDING_MODEL } from '../shared/embeddingAssets'
import { fitSoundsSteps, rankSimilar, type SimilarStatus } from '../shared/similar'
import { isVocal } from '../shared/voice'
import { analysisLimiter } from './analysisLimiter'
import {
  downloadEmbeddingAssets,
  embeddingAssetsReady,
  removeEmbeddingAssets,
} from './embeddingDownload'
import { type EmbeddingStore, openEmbeddingStore } from './embeddingStore'
import { decodeMono16k } from './ffmpeg'
import type { FileSignatures } from './fileSignatures'
import { getSettings, saveSettings } from './settings'
import { embedInWorker, releaseEmbeddingWorker } from './worker'

const PROGRESS_INTERVAL_MS = 100
// Remembered in `failed` for a file that was gone when compute looked: no real date equals it
const GONE = -1

interface Deps {
  broadcast: (channel: string, status: SimilarStatus) => void
  dates: Pick<FileSignatures, 'remembered'>
}

const assetsWithBaseUrl = () => {
  const base = process.env.SURCO_SIMILAR_BASE_URL
  if (!base) return EMBEDDING_ASSETS
  const prefix = base.endsWith('/') ? base : `${base}/`
  return EMBEDDING_ASSETS.map((asset) => ({ ...asset, url: prefix + asset.name }))
}

const removeOtherModels = async (dir: string) => {
  const names = await readdir(dir).catch(() => [])
  const kept = (name: string) => name === 'assets' || name.startsWith(`${EMBEDDING_MODEL}.`)
  await Promise.all(
    names
      .filter((name) => !kept(name))
      .map((name) => rm(join(dir, name), { recursive: true, force: true })),
  )
}

// 'gone' only for a missing file: a NAS that drops for a moment answers with other errors,
// and those must not hide its tracks from the index for the session.
const mtimeOf = async (path: string): Promise<number | 'gone' | null> =>
  stat(path).then(
    (s) => s.mtimeMs,
    (error) => {
      const code = (error as { code?: string } | null)?.code
      return code === 'ENOENT' || code === 'ENOTDIR' ? 'gone' : null
    },
  )

export function registerEmbeddingIpc({ broadcast, dates }: Deps) {
  const dir = join(app.getPath('userData'), 'embeddings')
  const assetsDir = join(dir, 'assets')
  // The user's own switch-off, written beside the engine: a missing, corrupt or not yet
  // downloaded settings.json reads the switch as off too, and must not cost the vectors.
  const offMark = join(dir, 'switched-off')
  const rememberSwitch = (on: boolean) => {
    try {
      if (on) rmSync(offMark, { force: true })
      else {
        mkdirSync(dir, { recursive: true })
        writeFileSync(offMark, '')
      }
    } catch (error) {
      log.warn('similar: recording the switch failed', String(error))
    }
    saveSettings({ similarSound: on })
  }
  let status: SimilarStatus = { state: 'off' }
  let storePromise: Promise<EmbeddingStore> | undefined
  let opened: EmbeddingStore | undefined
  const inFlight = new Map<string, Promise<boolean>>()
  // A track whose decode or inference failed (an over-long file overruns the decode cap) fails
  // the same way on every retry, so the indexer must not be handed it again this session.
  const failed = new Map<string, number>()
  let warned = false
  let epoch = 0
  let current: AbortController | undefined
  let chain: Promise<unknown> = Promise.resolve()
  const serialized = <T>(task: () => Promise<T>): Promise<T> => {
    const run = chain.then(task)
    chain = run.catch(() => undefined)
    return run
  }

  const setStatus = (next: SimilarStatus) => {
    status = next
    broadcast('similar:status', next)
  }

  const startEpoch = epoch
  // Resolves true when the switch is on but this version's engine files are not all there
  const started = (async () => {
    // A quit can beat the deletion that a switch-off started, and the switch is already off then
    if (!getSettings().similarSound) {
      if (!existsSync(offMark)) return false
      await rm(dir, { recursive: true, force: true }).catch((error) =>
        log.warn('similar: removing leftovers failed', String(error)),
      )
      return false
    }
    // Vectors of another model id were computed by another engine and would rank wrongly
    await removeOtherModels(dir).catch((error) =>
      log.warn('similar: removing another model failed', String(error)),
    )
    const ready = await embeddingAssetsReady(assetsDir, assetsWithBaseUrl())
    // A disable during the check has already deleted the assets this would announce
    if (epoch !== startEpoch) return false
    if (ready) status = { state: 'ready' }
    return !ready
  })().catch((error) => {
    log.warn('similar: startup check failed', String(error))
    return false
  })
  // Opened after the startup sweep so the vectors it deletes are never read
  const store = () => {
    storePromise ??= started.then(() => openEmbeddingStore(dir)).then((ready) => (opened = ready))
    return storePromise
  }
  // Switch-offs still deleting and embeds still computing: a quit waits for both
  const unfinished = new Set<Promise<unknown>>()
  const track = <T>(run: Promise<T>): Promise<T> => {
    unfinished.add(run)
    const done = () => unfinished.delete(run)
    run.then(done, done)
    return run
  }
  const flushStore = async () => {
    if (storePromise) await (await storePromise).flush()
  }

  const runDownload = async (controller: AbortController) => {
    let lastSent = 0
    setStatus({ state: 'downloading', received: 0, total: 0 })
    try {
      await downloadEmbeddingAssets(assetsDir, {
        assets: assetsWithBaseUrl(),
        signal: controller.signal,
        onProgress: (received, total) => {
          // The download can still report a chunk after an abort; it must not undo the off.
          if (controller.signal.aborted) return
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
    rememberSwitch(true)
    setStatus({ state: 'ready' })
  }

  // An update that changed an engine file keeps the switch and the vectors: the user already
  // said yes to the download, and a switch turned off here would make the next launch delete
  // every vector, forcing the whole library to be listened to again.
  void started.then((stale) => {
    if (!stale) return
    return serialized(async () => {
      if (epoch !== startEpoch) return
      const controller = new AbortController()
      current = controller
      await runDownload(controller)
    })
  })

  const embed = async (path: string, mtimeMs: number): Promise<boolean> => {
    // A track queued in the low lane can start after the switch went off
    if (status.state !== 'ready') return false
    const startedAt = epoch
    const vectors = await store()
    if (epoch !== startedAt) return false
    try {
      const pcm = await decodeMono16k(path)
      // disable() ended the inference thread during the decode; calling it would start a new
      // one that loads the model from the files being deleted
      if (epoch !== startedAt) return false
      const vector = await embedInWorker(assetsDir, pcm)
      // disable() may have cleared the store while this track was decoding
      if (status.state !== 'ready') return false
      await vectors.put(path, mtimeMs, vector)
      return true
    } catch (error) {
      if (epoch === startedAt) failed.set(path, mtimeMs)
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

  // A switch flipped back on while an earlier off is still deleting must wait for it, and one
  // that a later off already superseded must not start a download nobody wants.
  ipcMain.handle('similar:enable', async () => {
    const requested = epoch
    await started
    return serialized(async () => {
      if (requested !== epoch) return status
      if (status.state === 'ready') {
        rememberSwitch(true)
        return status
      }
      const controller = new AbortController()
      current = controller
      await runDownload(controller)
      return status
    })
  })

  ipcMain.handle('similar:disable', async () => {
    // Off before the first await so an embed that finishes during the cleanup finds it closed
    // and never stores a vector behind the clear.
    epoch++
    current?.abort()
    releaseEmbeddingWorker()
    failed.clear()
    // Written before anything is deleted: a quit or a failed removal halfway through must not
    // leave the switch on over a half-deleted engine.
    rememberSwitch(false)
    setStatus({ state: 'off' })
    const run = started.then(() =>
      serialized(async () => {
        await removeEmbeddingAssets(assetsDir)
        await (await store()).clear()
      }),
    )
    return track(run)
  })

  ipcMain.handle('similar:compute', async (_event, path: string) => {
    try {
      await started
      if (status.state !== 'ready') return false
      const mtimeMs = await mtimeOf(path)
      if (mtimeMs === 'gone') failed.set(path, GONE)
      if (typeof mtimeMs !== 'number') return false
      if (failed.get(path) === GONE) failed.delete(path)
      if (failed.get(path) === mtimeMs) return false
      if ((await store()).get(path, mtimeMs)) return true
      const pending = inFlight.get(path)
      if (pending) return await pending
      const job = analysisLimiter
        .run(() => track(embed(path, mtimeMs)), 'low')
        .finally(() => inFlight.delete(path))
      inFlight.set(path, job)
      return await job
    } catch (error) {
      log.warn('similar: compute failed', path, String(error))
      return false
    }
  })

  ipcMain.handle('similar:missing', async (_event, paths: string[]) => {
    try {
      const vectors = await store()
      const missing: string[] = []
      // Only the dates Surco remembers are used: the sweep asks this on every read of the
      // collection, and ten thousand dates from a NAS take about a minute. A file never read
      // counts as done if it has any vector; compute() asks the disk when it gets there.
      for (const path of paths) {
        // Only the few files found gone are asked again (a missing path answers at once, an
        // unmounted volume included), so a file that comes back is listened to.
        if (failed.get(path) === GONE) {
          if ((await mtimeOf(path)) === 'gone') continue
          failed.delete(path)
        }
        const mtimeMs = dates.remembered(path)
        if (mtimeMs === undefined) {
          if (!vectors.entries().has(path) && !failed.has(path)) missing.push(path)
          continue
        }
        if (failed.get(path) !== mtimeMs && !vectors.get(path, mtimeMs)) missing.push(path)
      }
      return missing
    } catch (error) {
      log.warn('similar: missing failed', String(error))
      return []
    }
  })

  ipcMain.handle('similar:heard', async () => {
    try {
      return (await store()).entries().size
    } catch (error) {
      log.warn('similar: heard failed', String(error))
      return 0
    }
  })

  ipcMain.handle(
    'similar:rank',
    async (_event, seedPath: string, paths: string[], limit: number) => {
      try {
        return rankSimilar(seedPath, (await store()).entries(), paths, limit, isVocal).map(
          ({ id, score }) => ({ path: id, score }),
        )
      } catch (error) {
        log.warn('similar: rank failed', String(error))
        return []
      }
    },
  )

  ipcMain.handle('similar:fit', async (_event, seedPath: string, paths: string[]) => {
    try {
      // A copy, because the live map changes when the indexer stores a vector or the switch is
      // turned off while this answer is still being worked out between pauses.
      const vectors = new Map((await store()).entries())
      const steps = fitSoundsSteps(seedPath, vectors, paths, isVocal)
      for (let step = steps.next(); ; step = steps.next()) {
        if (step.done) return step.value
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
    } catch (error) {
      log.warn('similar: fit failed', String(error))
      return { seedVocal: null, rows: [] }
    }
  })

  return {
    started,
    // Written before waiting too: an embed that outlasts the quit's time limit must not cost
    // the entries already computed.
    flush: async () => {
      await flushStore()
      await Promise.allSettled(unfinished)
      await flushStore()
    },
    // A switch-off still deleting holds the quit too, or the engine and its vectors outlive it
    pending: () => unfinished.size > 0 || (opened?.pending() ?? false),
    // Only a vector computed for the old date moves: the audio is unchanged, but a vector that
    // was already stale must not be revived by a tag write.
    carry: async (path: string, fromMtimeMs: number, toMtimeMs: number) => {
      try {
        await started
        if (status.state !== 'ready') return
        const vectors = await store()
        if (vectors.get(path, fromMtimeMs)) await vectors.carry(path, toMtimeMs)
      } catch (error) {
        log.warn('similar: carrying a vector failed', path, String(error))
      }
    },
  }
}
