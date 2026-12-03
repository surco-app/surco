import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EMBEDDING_MODEL } from '../shared/embeddingAssets'

const DIM = 1024
const ROW_BYTES = DIM * 4
const INDEX_WRITE_DELAY_MS = 30_000

interface IndexRow {
  row: number
  mtimeMs: number
}

export interface EmbeddingStore {
  get(path: string, mtimeMs: number): Float32Array | undefined
  put(path: string, mtimeMs: number, vec: Float32Array): Promise<void>
  carry(path: string, toMtimeMs: number): Promise<void>
  entries(): ReadonlyMap<string, Float32Array>
  flush(): Promise<void>
  clear(): Promise<void>
}

const readIndex = async (indexPath: string): Promise<Record<string, IndexRow>> => {
  try {
    const parsed = JSON.parse(await readFile(indexPath, 'utf8'))
    return parsed && typeof parsed.rows === 'object' && parsed.rows ? parsed.rows : {}
  } catch {
    return {}
  }
}

const readData = async (dataPath: string): Promise<Buffer> => {
  try {
    return await readFile(dataPath)
  } catch {
    return Buffer.alloc(0)
  }
}

export const openEmbeddingStore = async (dir: string): Promise<EmbeddingStore> => {
  const dataPath = join(dir, `${EMBEDDING_MODEL}.f32`)
  const indexPath = join(dir, `${EMBEDDING_MODEL}.json`)
  const rows = new Map<string, IndexRow>()
  const vectors = new Map<string, Float32Array>()
  let nextRow = 0

  const data = await readData(dataPath)
  const stored = await readIndex(indexPath)
  for (const [path, entry] of Object.entries(stored)) {
    const valid = Number.isInteger(entry?.row) && entry.row >= 0 && Number.isFinite(entry.mtimeMs)
    // A crash between the data write and the index rename can leave the file shorter than the index claims
    if (!valid || (entry.row + 1) * ROW_BYTES > data.length) continue
    const start = data.byteOffset + entry.row * ROW_BYTES
    const vec = new Float32Array(data.buffer.slice(start, start + ROW_BYTES))
    // A row the OS never flushed after power loss reads back as zeros, which would pass for a real vector
    if (vec.every((x) => x === 0)) continue
    rows.set(path, { row: entry.row, mtimeMs: entry.mtimeMs })
    vectors.set(path, vec)
    nextRow = Math.max(nextRow, entry.row + 1)
  }

  const writeIndex = async () => {
    await mkdir(dir, { recursive: true })
    const tmp = `${indexPath}.tmp`
    await writeFile(tmp, JSON.stringify({ rows: Object.fromEntries(rows) }))
    await rename(tmp, indexPath)
  }

  // Serialized so concurrent puts never share a row number or overwrite each other's index
  let queue: Promise<unknown> = Promise.resolve()
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task)
    queue = run.catch(() => undefined)
    return run
  }

  let dirty = false
  let timer: ReturnType<typeof setTimeout> | undefined

  // Index writes are coalesced: the indexer puts a vector every second or two for hours, and
  // rewriting the whole index each time would be gigabytes of disk writes. A row written before
  // its index entry is only an orphan that the next put overwrites.
  const flush = () => {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
    return enqueue(async () => {
      if (!dirty) return
      dirty = false
      await writeIndex().catch((error) => {
        dirty = true
        throw error
      })
    })
  }

  const scheduleIndexWrite = () => {
    dirty = true
    if (timer) return
    timer = setTimeout(() => {
      timer = undefined
      void flush().catch(() => undefined)
    }, INDEX_WRITE_DELAY_MS)
    timer.unref?.()
  }

  return {
    get(path, mtimeMs) {
      return rows.get(path)?.mtimeMs === mtimeMs ? vectors.get(path) : undefined
    },
    entries: () => vectors,
    put(path, mtimeMs, vec) {
      if (vec.length !== DIM) return Promise.reject(new Error('embedding must have 1024 values'))
      return enqueue(async () => {
        const row = rows.get(path)?.row ?? nextRow
        await mkdir(dir, { recursive: true })
        const file = await open(dataPath, 'r+').catch((error) => {
          if (error?.code !== 'ENOENT') throw error
          return open(dataPath, 'w+')
        })
        try {
          await file.write(
            new Uint8Array(vec.buffer, vec.byteOffset, ROW_BYTES),
            0,
            ROW_BYTES,
            row * ROW_BYTES,
          )
        } finally {
          await file.close()
        }
        rows.set(path, { row, mtimeMs })
        vectors.set(path, Float32Array.from(vec))
        nextRow = Math.max(nextRow, row + 1)
        scheduleIndexWrite()
      })
    },
    flush,
    carry(path, toMtimeMs) {
      return enqueue(async () => {
        const entry = rows.get(path)
        if (!entry) return
        rows.set(path, { row: entry.row, mtimeMs: toMtimeMs })
        scheduleIndexWrite()
      })
    },
    clear() {
      if (timer) {
        clearTimeout(timer)
        timer = undefined
      }
      dirty = false
      return enqueue(async () => {
        rows.clear()
        vectors.clear()
        nextRow = 0
        await rm(dataPath, { force: true })
        await rm(indexPath, { force: true })
      })
    },
  }
}
