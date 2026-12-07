import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'surco-embedding-ipc-'))
  return { app: { getPath: () => dir }, ipcMain: { handle: vi.fn() } }
})
vi.mock('electron-log/main', () => ({
  default: { warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock('./ffmpeg', () => ({ decodeMono16k: vi.fn() }))
// The toy vectors here carry no voice: the reorder by voice has its own tests in shared/similar
vi.mock('../shared/voice', () => ({ isVocal: () => false }))
vi.mock('./worker', () => ({ embedInWorker: vi.fn(), releaseEmbeddingWorker: vi.fn() }))
vi.mock('./analysisLimiter', () => ({
  analysisLimiter: { run: vi.fn((fn: () => unknown) => fn()) },
}))
vi.mock('./embeddingDownload', () => ({
  downloadEmbeddingAssets: vi.fn(),
  embeddingAssetsReady: vi.fn(),
  removeEmbeddingAssets: vi.fn(),
}))
const whileClearing = vi.hoisted(() => ({ run: () => {} }))
const opened = vi.hoisted(() => ({ vectors: null as Map<string, Float32Array> | null }))
vi.mock('./embeddingStore', async (importOriginal) => {
  const real = await importOriginal<typeof import('./embeddingStore')>()
  return {
    ...real,
    openEmbeddingStore: async (dir: string) => {
      const store = await real.openEmbeddingStore(dir)
      opened.vectors = store.entries() as Map<string, Float32Array>
      return {
        ...store,
        clear: () => {
          const cleared = store.clear()
          whileClearing.run()
          whileClearing.run = () => {}
          return cleared
        },
      }
    },
  }
})
const disk = vi.hoisted(() => ({ stats: [] as string[], failWith: new Map<string, string>() }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...real,
    stat: (...args: Parameters<typeof real.stat>) => {
      disk.stats.push(String(args[0]))
      const code = disk.failWith.get(String(args[0]))
      if (code) return Promise.reject(Object.assign(new Error(code), { code }))
      return real.stat(...args)
    },
  }
})
vi.mock('./settings', () => {
  const state = { similarSound: false }
  return {
    getSettings: vi.fn(() => state),
    saveSettings: vi.fn((patch: Partial<typeof state>) => Object.assign(state, patch)),
  }
})

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, ipcMain } from 'electron'
import { fitSounds, type SimilarStatus } from '../shared/similar'
import { analysisLimiter } from './analysisLimiter'
import {
  downloadEmbeddingAssets,
  embeddingAssetsReady,
  removeEmbeddingAssets,
} from './embeddingDownload'
import { registerEmbeddingIpc } from './embeddingIpc'
import { decodeMono16k } from './ffmpeg'
import { getSettings, saveSettings } from './settings'
import { embedInWorker, releaseEmbeddingWorker } from './worker'

const handlerFor = (channel: string): ((e: unknown, ...args: unknown[]) => Promise<unknown>) => {
  const call = vi
    .mocked(ipcMain.handle)
    .mock.calls.filter(([ch]) => ch === channel)
    .at(-1)
  if (!call) throw new Error(`no handler registered for ${channel}`)
  return call[1] as never
}
const invoke = (channel: string, ...args: unknown[]) => handlerFor(channel)({}, ...args)

const userData = app.getPath('userData')
const assetsDir = join(userData, 'embeddings', 'assets')
const work = mkdtempSync(join(tmpdir(), 'surco-embedding-ipc-src-'))
afterAll(() => {
  rmSync(userData, { recursive: true, force: true })
  rmSync(work, { recursive: true, force: true })
})

// The dates Surco remembers for the files it has read (fileSignatures)
const remembered = new Map<string, number>()
const dates = { remembered: (path: string) => remembered.get(path) }

let counter = 0
const makeFile = async (): Promise<string> => {
  const path = join(work, `track-${counter++}.mp3`)
  await writeFile(path, 'audio')
  remembered.set(path, (await stat(path)).mtimeMs)
  return path
}

const vector = (seed: number) => Float32Array.from({ length: 1024 }, (_, i) => Math.sin(i * seed))

let sent: SimilarStatus[]
const start = async (opts: { assetsPresent?: boolean; setting?: boolean } = {}) => {
  sent = []
  vi.mocked(embeddingAssetsReady).mockResolvedValue(opts.assetsPresent ?? false)
  getSettings().similarSound = opts.setting ?? false
  const ipc = registerEmbeddingIpc({
    broadcast: (_channel, status) => sent.push(status as SimilarStatus),
    dates,
  })
  await ipc.started
  return ipc
}

beforeEach(async () => {
  vi.clearAllMocks()
  remembered.clear()
  disk.failWith.clear()
  rmSync(join(userData, 'embeddings'), { recursive: true, force: true })
  mkdirSync(userData, { recursive: true })
  vi.mocked(downloadEmbeddingAssets).mockResolvedValue(undefined)
  vi.mocked(removeEmbeddingAssets).mockResolvedValue(undefined)
  vi.mocked(decodeMono16k).mockResolvedValue(new Float32Array(32000))
  vi.mocked(embedInWorker).mockResolvedValue(vector(1))
})

describe('similar:enable', () => {
  it('downloads the engine, reports progress, and only then remembers the switch is on', async () => {
    vi.mocked(downloadEmbeddingAssets).mockImplementation(async (_dir, opts) => {
      opts?.onProgress?.(10, 100)
      expect(getSettings().similarSound).toBe(false)
    })
    await start()

    expect(await invoke('similar:enable')).toEqual({ state: 'ready' })

    expect(downloadEmbeddingAssets).toHaveBeenCalledWith(assetsDir, expect.anything())
    expect(sent[0]).toEqual({ state: 'downloading', received: 0, total: 0 })
    expect(sent).toContainEqual({ state: 'downloading', received: 10, total: 100 })
    expect(sent.at(-1)).toEqual({ state: 'ready' })
    expect(saveSettings).toHaveBeenCalledWith({ similarSound: true })
    expect(await invoke('similar:status')).toEqual({ state: 'ready' })
  })

  it('leaves the switch off and reports failure when the download breaks, so nothing pretends to work', async () => {
    vi.mocked(downloadEmbeddingAssets).mockRejectedValue(new Error('offline'))
    await start()

    expect(await invoke('similar:enable')).toEqual({ state: 'failed' })
    expect(await invoke('similar:status')).toEqual({ state: 'failed' })
    expect(getSettings().similarSound).toBe(false)
  })

  it('sends at most about ten progress updates a second so a fast download never floods the window', async () => {
    vi.mocked(downloadEmbeddingAssets).mockImplementation(async (_dir, opts) => {
      for (let i = 1; i <= 200; i++) opts?.onProgress?.(i, 200)
    })
    await start()

    await invoke('similar:enable')

    expect(sent.filter((s) => s.state === 'downloading').length).toBeLessThanOrEqual(3)
  })
  // A switch that ended off while the engine stayed ready would let the next launch delete
  // every vector, so turning it on again has to write it even with nothing to download.
  it('remembers the switch is on when the engine is already ready', async () => {
    await start({ assetsPresent: true, setting: true })
    getSettings().similarSound = false

    expect(await invoke('similar:enable')).toEqual({ state: 'ready' })

    expect(downloadEmbeddingAssets).not.toHaveBeenCalled()
    expect(getSettings().similarSound).toBe(true)
  })
})

describe('similar:disable', () => {
  it('aborts a running download, deletes the assets folder and the vectors, and ends off', async () => {
    let seen: AbortSignal | undefined
    vi.mocked(downloadEmbeddingAssets).mockImplementation(
      (_dir, opts) =>
        new Promise((_resolve, reject) => {
          seen = opts?.signal
          opts?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    )
    await start()
    const enabling = invoke('similar:enable')
    await vi.waitFor(() => expect(seen).toBeDefined())

    await invoke('similar:disable')
    expect(await enabling).toEqual({ state: 'off' })

    expect(seen?.aborted).toBe(true)
    expect(removeEmbeddingAssets).toHaveBeenCalledWith(assetsDir)
    expect(await invoke('similar:status')).toEqual({ state: 'off' })
    expect(getSettings().similarSound).toBe(false)
  })

  // A quit in the middle of the cleanup or a folder that refuses to go must not leave the
  // switch on with half an engine; next launch it would claim to be ready.
  it('writes the switch off before deleting anything, even when the deletion fails', async () => {
    const seenWhileRemoving: boolean[] = []
    vi.mocked(removeEmbeddingAssets).mockImplementation(async () => {
      seenWhileRemoving.push(getSettings().similarSound)
      throw new Error('busy')
    })
    await start({ assetsPresent: true, setting: true })

    await invoke('similar:disable').catch(() => undefined)

    expect(seenWhileRemoving).toEqual([false])
    expect(getSettings().similarSound).toBe(false)
  })

  // The model session holds tens of megabytes in its thread for as long as the thread lives
  it('ends the inference thread so the model leaves memory', async () => {
    await start({ assetsPresent: true, setting: true })

    await invoke('similar:disable')

    expect(releaseEmbeddingWorker).toHaveBeenCalled()
  })

  // The quit is held only for this, so a store that never opened must not report work to save.
  it('reports pending work only while a computed vector waits for its index write', async () => {
    const ipc = await start({ assetsPresent: true, setting: true })
    expect(ipc.pending()).toBe(false)
    await invoke('similar:compute', await makeFile())
    expect(ipc.pending()).toBe(true)
    await ipc.flush()
    expect(ipc.pending()).toBe(false)
  })

  // Quitting right after unticking would otherwise exit before the deletion ran, and the next
  // launch, with the switch off, would keep 30 MB and vectors that a later switch-on revives.
  it('holds the quit until a switch-off has finished deleting', async () => {
    let removed: () => void = () => {}
    vi.mocked(removeEmbeddingAssets).mockImplementation(
      () => new Promise<void>((resolve) => (removed = resolve)),
    )
    const ipc = await start({ assetsPresent: true, setting: true })
    const disabling = invoke('similar:disable')
    await vi.waitFor(() => expect(removeEmbeddingAssets).toHaveBeenCalled())

    expect(ipc.pending()).toBe(true)
    let flushed = false
    const flushing = ipc.flush().then(() => (flushed = true))
    await new Promise((r) => setTimeout(r, 20))
    expect(flushed).toBe(false)

    removed()
    await disabling
    await flushing
    expect(ipc.pending()).toBe(false)
  })

  // A vector stored after the quit's index write waits thirty seconds for the next one, and the
  // process is gone by then.
  it('holds the quit for an embed already running and writes its entry to the index', async () => {
    let inferred: (v: Float32Array) => void = () => {}
    vi.mocked(embedInWorker).mockImplementation(() => new Promise((r) => (inferred = r)))
    const ipc = await start({ assetsPresent: true, setting: true })
    const file = await makeFile()
    const computing = invoke('similar:compute', file)
    await vi.waitFor(() => expect(embedInWorker).toHaveBeenCalled())

    expect(ipc.pending()).toBe(true)
    const flushing = ipc.flush()
    await new Promise((r) => setTimeout(r, 20))
    inferred(vector(2))
    await flushing

    const index = JSON.parse(await readFile(join(userData, 'embeddings', 'yamnet-v1.json'), 'utf8'))
    expect(Object.keys(index.rows)).toEqual([file])
    expect(ipc.pending()).toBe(false)
    await computing
  })

  // The quit gives up after two seconds, and a slow decode must not cost what was indexed before it
  it('writes the entries already computed before waiting for an embed that is still running', async () => {
    const ipc = await start({ assetsPresent: true, setting: true })
    const done = await makeFile()
    await invoke('similar:compute', done)
    vi.mocked(decodeMono16k).mockImplementation(() => new Promise(() => {}))
    void invoke('similar:compute', await makeFile())
    await vi.waitFor(() => expect(decodeMono16k).toHaveBeenCalledTimes(2))

    void ipc.flush()

    await vi.waitFor(async () => {
      const index = JSON.parse(
        await readFile(join(userData, 'embeddings', 'yamnet-v1.json'), 'utf8'),
      )
      expect(Object.keys(index.rows)).toEqual([done])
    })
  })

  it('forgets every vector so switching it on later never ranks by a stale engine', async () => {
    const ipc = await start({ assetsPresent: true, setting: true })
    const a = await makeFile()
    const b = await makeFile()
    await invoke('similar:compute', a)
    await invoke('similar:compute', b)
    await ipc.flush()

    await invoke('similar:disable')

    expect(await invoke('similar:missing', [a, b])).toEqual([a, b])
    expect(await invoke('similar:rank', a, [b], 5)).toEqual([])
  })
})

// Settings tells the DJ how much of the library the engine has heard, so the finished state
// says something more than a tick.
describe('similar:heard', () => {
  it('counts the tracks with a vector, and none once the switch-off cleared them', async () => {
    await start({ assetsPresent: true, setting: true })
    expect(await invoke('similar:heard')).toBe(0)
    await invoke('similar:compute', await makeFile())
    await invoke('similar:compute', await makeFile())
    expect(await invoke('similar:heard')).toBe(2)
    await invoke('similar:disable')
    expect(await invoke('similar:heard')).toBe(0)
  })
})

describe('startup', () => {
  it('comes up ready when the switch was on and the assets are still there', async () => {
    await start({ assetsPresent: true, setting: true })
    expect(await invoke('similar:status')).toEqual({ state: 'ready' })
  })

  // An update that changes an engine file (a new onnxruntime-web .wasm) must not cost the
  // vectors: a switch turned off here made the next launch delete them all, and listening to
  // the whole library again is a reanalysis the user never agreed to.
  it('keeps the switch on and fetches the changed engine files again when they no longer match', async () => {
    await start({ assetsPresent: false, setting: true })

    await vi.waitFor(() => expect(sent.at(-1)).toEqual({ state: 'ready' }))
    expect(downloadEmbeddingAssets).toHaveBeenCalledWith(assetsDir, expect.anything())
    expect(getSettings().similarSound).toBe(true)
  })

  it('keeps the vectors while the engine files are fetched again', async () => {
    const ipc = await start({ assetsPresent: true, setting: true })
    const a = await makeFile()
    const b = await makeFile()
    await invoke('similar:compute', a)
    await invoke('similar:compute', b)
    await ipc.flush()

    await start({ assetsPresent: false, setting: true })
    await vi.waitFor(() => expect(sent.at(-1)).toEqual({ state: 'ready' }))

    expect(await invoke('similar:missing', [a, b])).toEqual([])
  })

  // The switch stays on so the next launch tries again; only the user's own switch-off
  // deletes anything.
  it('keeps the switch and the vectors when fetching the changed files fails', async () => {
    const ipc = await start({ assetsPresent: true, setting: true })
    const a = await makeFile()
    await invoke('similar:compute', a)
    await ipc.flush()
    vi.mocked(downloadEmbeddingAssets).mockRejectedValue(new Error('offline'))

    await start({ assetsPresent: false, setting: true })
    await vi.waitFor(() => expect(sent.at(-1)).toEqual({ state: 'failed' }))

    expect(getSettings().similarSound).toBe(true)
    await start({ assetsPresent: true, setting: true })
    expect(await invoke('similar:missing', [a])).toEqual([])
  })

  it('stops fetching the changed files when the switch is turned off meanwhile', async () => {
    let seen: AbortSignal | undefined
    vi.mocked(downloadEmbeddingAssets).mockImplementation(
      (_dir, opts) =>
        new Promise((_resolve, reject) => {
          seen = opts?.signal
          opts?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    )
    await start({ assetsPresent: false, setting: true })
    await vi.waitFor(() => expect(seen).toBeDefined())

    await invoke('similar:disable')

    expect(seen?.aborted).toBe(true)
    expect(await invoke('similar:status')).toEqual({ state: 'off' })
    expect(getSettings().similarSound).toBe(false)
  })

  // The Settings row's retry: the switch is still on, so trying again must not cost a vector
  it('downloads again on enable after the changed files failed, keeping the vectors', async () => {
    const ipc = await start({ assetsPresent: true, setting: true })
    const a = await makeFile()
    await invoke('similar:compute', a)
    await ipc.flush()
    vi.mocked(downloadEmbeddingAssets).mockRejectedValueOnce(new Error('offline'))
    await start({ assetsPresent: false, setting: true })
    await vi.waitFor(() => expect(sent.at(-1)).toEqual({ state: 'failed' }))

    expect(await invoke('similar:enable')).toEqual({ state: 'ready' })

    expect(downloadEmbeddingAssets).toHaveBeenCalledTimes(2)
    expect(removeEmbeddingAssets).not.toHaveBeenCalled()
    expect(await invoke('similar:missing', [a])).toEqual([])
  })

  // Vectors of another model id came from another engine; ranking by them would be wrong.
  it('deletes only the vectors of another model id', async () => {
    const embeddings = join(userData, 'embeddings')
    mkdirSync(assetsDir, { recursive: true })
    writeFileSync(join(assetsDir, 'yamnet.onnx'), 'model')
    writeFileSync(join(embeddings, 'yamnet-v0.f32'), 'old')
    writeFileSync(join(embeddings, 'yamnet-v0.json'), '{}')
    writeFileSync(join(embeddings, 'yamnet-v1.f32'), 'current')

    await start({ assetsPresent: true, setting: true })

    expect(existsSync(join(embeddings, 'yamnet-v0.f32'))).toBe(false)
    expect(existsSync(join(embeddings, 'yamnet-v0.json'))).toBe(false)
    expect(existsSync(join(embeddings, 'yamnet-v1.f32'))).toBe(true)
    expect(existsSync(join(assetsDir, 'yamnet.onnx'))).toBe(true)
  })
})

describe('startup with the switch off', () => {
  const embeddings = join(userData, 'embeddings')
  const indexTwo = async () => {
    const ipc = await start({ assetsPresent: true, setting: true })
    mkdirSync(assetsDir, { recursive: true })
    writeFileSync(join(assetsDir, 'yamnet.onnx'), 'model')
    const a = await makeFile()
    const b = await makeFile()
    await invoke('similar:compute', a)
    await invoke('similar:compute', b)
    await ipc.flush()
    return { a, b, ipc }
  }
  // The deletion never finishes: the app quits while it runs
  const quitDuringSwitchOff = () => {
    vi.mocked(removeEmbeddingAssets).mockImplementation(() => new Promise(() => {}))
    void invoke('similar:disable')
  }

  // A quit that beat the deletion of a switch-off leaves both behind, and a later switch-on
  // would rank by those old vectors.
  it('deletes an engine and vectors a switch-off left behind, and nothing else in the app folder', async () => {
    await indexTwo()
    writeFileSync(join(userData, 'settings.json'), '{}')
    quitDuringSwitchOff()

    await start({ setting: false })

    await vi.waitFor(() => expect(existsSync(embeddings)).toBe(false))
    expect(existsSync(join(userData, 'settings.json'))).toBe(true)
  })

  it('opens the store only after the leftovers are gone so stale vectors never load', async () => {
    const { a, b } = await indexTwo()
    quitDuringSwitchOff()

    getSettings().similarSound = false
    registerEmbeddingIpc({ broadcast: () => {}, dates })

    expect(await invoke('similar:rank', a, [b], 5)).toEqual([])
  })

  // A settings file that is missing, corrupt or not yet downloaded from iCloud reads as the
  // defaults, switch off included; only the user's own switch-off may cost the vectors.
  it('keeps the engine and the vectors when the switch reads off but was never switched off', async () => {
    await indexTwo()

    await start({ setting: false })
    await invoke('similar:status')

    expect(existsSync(join(embeddings, 'yamnet-v1.f32'))).toBe(true)
    expect(existsSync(join(assetsDir, 'yamnet.onnx'))).toBe(true)
  })

  it('keeps them once a switch-off was turned back on', async () => {
    const { a, ipc } = await indexTwo()
    await invoke('similar:disable')
    await invoke('similar:enable')
    await invoke('similar:compute', a)
    await ipc.flush()

    await start({ setting: false })
    await invoke('similar:status')

    expect(existsSync(join(embeddings, 'yamnet-v1.f32'))).toBe(true)
  })
})

describe('similar:compute', () => {
  it('returns false without decoding anything while the engine is not ready', async () => {
    await start()
    const file = await makeFile()

    expect(await invoke('similar:compute', file)).toBe(false)
    expect(decodeMono16k).not.toHaveBeenCalled()
  })

  it('computes a track once and answers true from the store the second time, since decoding is the costly part', async () => {
    await start({ assetsPresent: true, setting: true })
    const file = await makeFile()

    expect(await invoke('similar:compute', file)).toBe(true)
    expect(await invoke('similar:compute', file)).toBe(true)

    expect(decodeMono16k).toHaveBeenCalledTimes(1)
    expect(embedInWorker).toHaveBeenCalledTimes(1)
    expect(embedInWorker).toHaveBeenCalledWith(assetsDir, expect.any(Float32Array))
  })

  it('goes through the low priority analysis lane so the indexer never competes with what the user is looking at', async () => {
    await start({ assetsPresent: true, setting: true })
    await invoke('similar:compute', await makeFile())

    expect(vi.mocked(analysisLimiter.run).mock.calls[0]?.[1]).toBe('low')
  })

  it('returns false instead of throwing when the file cannot be decoded', async () => {
    vi.mocked(decodeMono16k).mockRejectedValue(new Error('broken'))
    await start({ assetsPresent: true, setting: true })

    expect(await invoke('similar:compute', await makeFile())).toBe(false)
  })

  it('returns false for a file that no longer exists', async () => {
    await start({ assetsPresent: true, setting: true })

    expect(await invoke('similar:compute', join(work, 'gone.mp3'))).toBe(false)
  })
})

describe('similar:missing', () => {
  it('lists the tracks without a vector for the date Surco remembers', async () => {
    await start({ assetsPresent: true, setting: true })
    const done = await makeFile()
    const todo = await makeFile()
    await invoke('similar:compute', done)

    expect(await invoke('similar:missing', [done, todo])).toEqual([todo])
  })

  // Asking a NAS for ten thousand dates one by one takes about a minute (2 000 took 11-19 s),
  // and the sweep asks every time the collection is read; the disk is asked only by compute.
  it('answers from the remembered dates and the vectors without asking the disk', async () => {
    await start({ assetsPresent: true, setting: true })
    const done = await makeFile()
    const unread = await makeFile()
    const todo = await makeFile()
    await invoke('similar:compute', done)
    await invoke('similar:compute', unread)
    remembered.delete(unread)
    const neverSeen = join(work, 'never-seen.mp3')
    disk.stats = []

    expect(await invoke('similar:missing', [done, unread, todo, neverSeen])).toEqual([
      todo,
      neverSeen,
    ])
    expect(disk.stats).toEqual([])
  })
})

describe('similar:rank', () => {
  it('ranks only from the vectors already in memory and never decodes', async () => {
    await start({ assetsPresent: true, setting: true })
    const seed = await makeFile()
    const near = await makeFile()
    const far = await makeFile()
    const unseen = await makeFile()
    vi.mocked(embedInWorker)
      .mockResolvedValueOnce(vector(1))
      .mockResolvedValueOnce(vector(1.001))
      .mockResolvedValueOnce(vector(7))
    for (const p of [seed, near, far]) await invoke('similar:compute', p)
    vi.mocked(decodeMono16k).mockClear()

    const ranked = (await invoke('similar:rank', seed, [far, near, unseen], 5)) as {
      path: string
    }[]

    expect(ranked.map((r) => r.path)).toEqual([near, far])
    expect(decodeMono16k).not.toHaveBeenCalled()
  })
})

describe('similar:fit', () => {
  it('answers type and sound from the vectors in memory and never decodes', async () => {
    await start({ assetsPresent: true, setting: true })
    const seed = await makeFile()
    const near = await makeFile()
    const far = await makeFile()
    const unseen = await makeFile()
    vi.mocked(embedInWorker)
      .mockResolvedValueOnce(vector(1))
      .mockResolvedValueOnce(vector(1.001))
      .mockResolvedValueOnce(vector(7))
    for (const p of [seed, near, far]) await invoke('similar:compute', p)
    vi.mocked(decodeMono16k).mockClear()

    const fit = (await invoke('similar:fit', seed, [far, near, unseen])) as {
      seedVocal: boolean | null
      rows: { id: string; vocal: boolean; sound: number }[]
    }

    expect(typeof fit.seedVocal).toBe('boolean')
    expect(fit.rows.map((r) => [r.id, r.sound])).toEqual([
      [far, 0],
      [near, 1],
    ])
    expect(decodeMono16k).not.toHaveBeenCalled()
  })

  const fillStore = async (count: number): Promise<string[]> => {
    await invoke('similar:heard')
    const paths: string[] = []
    for (let n = 0; n < count; n++) {
      const path = `/big/${n}.wav`
      opened.vectors?.set(path, vector(1 + n * 0.0007))
      paths.push(path)
    }
    return paths
  }

  it('lets the main process run other work during a long playlist and still answers as the plain function does', async () => {
    await start({ assetsPresent: true, setting: true })
    const paths = await fillStore(3500)
    let otherWorkRan = false
    const pending = invoke('similar:fit', paths[0], paths.slice(1))
    setImmediate(() => {
      otherWorkRan = true
    })
    const fit = await pending

    expect(otherWorkRan).toBe(true)
    expect(fit).toEqual(
      fitSounds(paths[0], opened.vectors as Map<string, Float32Array>, paths, () => false),
    )
  })

  it('lets two fits for different seeds overlap without one changing the other', async () => {
    await start({ assetsPresent: true, setting: true })
    const paths = await fillStore(3500)
    const vectors = opened.vectors as Map<string, Float32Array>

    const [first, second] = await Promise.all([
      invoke('similar:fit', paths[0], paths),
      invoke('similar:fit', paths[3000], paths),
    ])

    expect(first).toEqual(fitSounds(paths[0], vectors, paths, () => false))
    expect(second).toEqual(fitSounds(paths[3000], vectors, paths, () => false))
  })

  // An empty answer would be cached by the renderer as a success and never asked again; a
  // rejection is an error it can show scores without and retry.
  it('rejects instead of answering an empty fit when the request is malformed', async () => {
    await start({ assetsPresent: true, setting: true })
    await expect(invoke('similar:fit', await makeFile(), null as never)).rejects.toThrow()
  })
})

describe('races between switching off and the rest', () => {
  it('stores no vector for a track that finishes embedding while the switch is being turned off', async () => {
    let finish: (v: Float32Array) => void = () => {}
    vi.mocked(embedInWorker).mockImplementation(
      () => new Promise<never>((resolve) => (finish = resolve as never)),
    )
    const ipc = await start({ assetsPresent: true, setting: true })
    const file = await makeFile()
    const computing = invoke('similar:compute', file)
    await vi.waitFor(() => expect(embedInWorker).toHaveBeenCalled())

    whileClearing.run = () => finish(vector(1))
    const disabling = invoke('similar:disable')
    await computing
    await disabling
    await ipc.flush()

    expect(await invoke('similar:missing', [file])).toEqual([file])
  })

  it('ends ready with the switch on when it is flipped off and straight back on', async () => {
    const order: string[] = []
    vi.mocked(removeEmbeddingAssets).mockImplementation(async () => {
      order.push('remove')
    })
    vi.mocked(downloadEmbeddingAssets).mockImplementation(async () => {
      order.push('download')
    })
    await start({ assetsPresent: true, setting: true })

    await Promise.all([invoke('similar:disable'), invoke('similar:enable')])

    expect(order).toEqual(['remove', 'download'])
    expect(await invoke('similar:status')).toEqual({ state: 'ready' })
    expect(getSettings().similarSound).toBe(true)
  })

  it('ends off with the switch off after on, off, on, off in quick succession', async () => {
    await start({ assetsPresent: true, setting: true })
    await invoke('similar:disable')

    await Promise.all([
      invoke('similar:enable'),
      invoke('similar:disable'),
      invoke('similar:enable'),
      invoke('similar:disable'),
    ])

    expect(await invoke('similar:status')).toEqual({ state: 'off' })
    expect(getSettings().similarSound).toBe(false)
  })
})

describe('tracks that cannot be embedded', () => {
  it('fails once per file date and drops it from missing so the indexer stops re-decoding it', async () => {
    vi.mocked(decodeMono16k).mockRejectedValue(new Error('over the cap'))
    await start({ assetsPresent: true, setting: true })
    const long = await makeFile()

    expect(await invoke('similar:compute', long)).toBe(false)
    expect(await invoke('similar:compute', long)).toBe(false)

    expect(decodeMono16k).toHaveBeenCalledTimes(1)
    expect(await invoke('similar:missing', [long])).toEqual([])
  })
})

describe('switching off while tracks wait', () => {
  // The inference thread ended with the switch; a decode that finishes afterwards must not
  // start it again and load the model from the files being deleted.
  it('does not start inference for a track whose decode ends after the switch went off', async () => {
    let decoded: (pcm: Float32Array) => void = () => {}
    vi.mocked(decodeMono16k).mockImplementation(
      () => new Promise<Float32Array>((resolve) => (decoded = resolve)),
    )
    await start({ assetsPresent: true, setting: true })
    const computing = invoke('similar:compute', await makeFile())
    await vi.waitFor(() => expect(decodeMono16k).toHaveBeenCalled())

    await invoke('similar:disable')
    decoded(new Float32Array(32000))

    expect(await computing).toBe(false)
    expect(embedInWorker).not.toHaveBeenCalled()
  })

  it('does not decode a track still queued in the analysis lane when the switch goes off', async () => {
    let queued: (() => unknown) | undefined
    vi.mocked(analysisLimiter.run).mockImplementationOnce(
      (fn: () => unknown) =>
        new Promise((resolve) => {
          queued = () => resolve(fn())
        }) as never,
    )
    await start({ assetsPresent: true, setting: true })
    const computing = invoke('similar:compute', await makeFile())
    await vi.waitFor(() => expect(queued).toBeDefined())

    await invoke('similar:disable')
    queued?.()

    expect(await computing).toBe(false)
    expect(decodeMono16k).not.toHaveBeenCalled()
    expect(embedInWorker).not.toHaveBeenCalled()
  })
})

describe('tracks whose file is gone', () => {
  // A collection keeps entries whose file was deleted; listing them again on every run
  // would show progress for work that can never happen.
  it('drops a gone file from missing once compute has found it gone', async () => {
    await start({ assetsPresent: true, setting: true })
    const gone = join(work, 'deleted.mp3')

    expect(await invoke('similar:missing', [gone])).toEqual([gone])
    expect(await invoke('similar:compute', gone)).toBe(false)
    expect(await invoke('similar:missing', [gone])).toEqual([])
  })

  it('still drops it when Surco remembers a date for it', async () => {
    await start({ assetsPresent: true, setting: true })
    const gone = join(work, 'deleted-known.mp3')
    remembered.set(gone, 123)

    await invoke('similar:compute', gone)

    expect(await invoke('similar:missing', [gone])).toEqual([])
  })
})

describe('a library on a network volume', () => {
  // A NAS that drops for a moment answers with an I/O error, not «no such file»; marking its
  // tracks gone would hide them from the index for the rest of the session.
  it('records nothing when the file cannot be read for a reason other than being gone', async () => {
    await start({ assetsPresent: true, setting: true })
    const flaky = join(work, 'on-nas.mp3')
    disk.failWith.set(flaky, 'EIO')

    expect(await invoke('similar:compute', flaky)).toBe(false)

    expect(await invoke('similar:missing', [flaky])).toEqual([flaky])
  })

  // The volume comes back, or the DJ restores the file: it must be listened to again.
  it('lists a gone file again once it is back', async () => {
    await start({ assetsPresent: true, setting: true })
    const back = join(work, 'restored.mp3')
    await invoke('similar:compute', back)
    expect(await invoke('similar:missing', [back])).toEqual([])

    await writeFile(back, 'audio')

    expect(await invoke('similar:missing', [back])).toEqual([back])
    expect(await invoke('similar:compute', back)).toBe(true)
  })

  it('does not start inference when the switch goes off while the store is being opened', async () => {
    await start({ assetsPresent: true, setting: true })
    const file = await makeFile()
    vi.mocked(analysisLimiter.run).mockImplementationOnce((fn: () => unknown) => {
      const running = fn()
      void invoke('similar:disable')
      return running as never
    })

    expect(await invoke('similar:compute', file)).toBe(false)
    expect(decodeMono16k).not.toHaveBeenCalled()
    expect(embedInWorker).not.toHaveBeenCalled()
  })
})

describe('a broken startup', () => {
  it('never rejects to the renderer when the asset check throws', async () => {
    vi.mocked(embeddingAssetsReady).mockRejectedValue(new Error('disk'))
    getSettings().similarSound = true
    const ipc = registerEmbeddingIpc({ broadcast: () => {}, dates })
    await ipc.started

    expect(await invoke('similar:compute', await makeFile())).toBe(false)
    expect(await invoke('similar:status')).toEqual({ state: 'off' })
  })
})

describe('late reports after switching off', () => {
  it('keeps the status off when the download still reports progress after the abort', async () => {
    let report: ((received: number, total: number) => void) | undefined
    let release: () => void = () => {}
    vi.mocked(downloadEmbeddingAssets).mockImplementation((_dir, opts) => {
      report = opts?.onProgress
      return new Promise<void>((resolve) => {
        release = resolve
      })
    })
    await start()
    const enabling = invoke('similar:enable')
    await vi.waitFor(() => expect(report).toBeDefined())

    const disabling = invoke('similar:disable')
    report?.(50, 100)
    release()
    await enabling
    await disabling

    expect(await invoke('similar:status')).toEqual({ state: 'off' })
    expect(sent.at(-1)).toEqual({ state: 'off' })
  })

  it('does not come up ready when the switch is turned off during the startup check', async () => {
    let finishCheck: (ready: boolean) => void = () => {}
    vi.mocked(embeddingAssetsReady).mockImplementation(
      () => new Promise<boolean>((resolve) => (finishCheck = resolve)),
    )
    getSettings().similarSound = true
    const ipc = registerEmbeddingIpc({ broadcast: () => {}, dates })
    await vi.waitFor(() => expect(embeddingAssetsReady).toHaveBeenCalled())

    const disabling = invoke('similar:disable')
    finishCheck(true)
    await ipc.started
    await disabling

    expect(await invoke('similar:status')).toEqual({ state: 'off' })
  })

  it('does not blame a track for failing because the engine was switched off under it', async () => {
    let fail: (e: Error) => void = () => {}
    vi.mocked(embedInWorker).mockImplementation(
      () => new Promise<never>((_resolve, reject) => (fail = reject)),
    )
    await start({ assetsPresent: true, setting: true })
    const file = await makeFile()
    const computing = invoke('similar:compute', file)
    await vi.waitFor(() => expect(embedInWorker).toHaveBeenCalled())

    await invoke('similar:disable')
    fail(new Error('engine gone'))
    await computing

    expect(await invoke('similar:missing', [file])).toEqual([file])
  })
})
