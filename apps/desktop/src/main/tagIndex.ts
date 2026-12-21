import { readFile, rename, writeFile } from 'node:fs/promises'
import type { TrackMetadata } from '../shared/types'

export type IndexedTags = TrackMetadata | 'unknown'

export interface TagIndexDeps {
  stamp(path: string): Promise<string | null>
  read(path: string): Promise<TrackMetadata | null>
}

export interface TagIndex {
  refresh(paths: string[]): Promise<void>
  forget(paths: string[]): void
  tagsOf(path: string): IndexedTags
  complete(paths: string[]): boolean
}

interface Entry {
  stamp: string | null
  tags: TrackMetadata | null
}

interface IndexFile {
  version: 1
  entries: Record<string, Entry>
}

const PARALLEL_READS = 4

const key = (path: string): string => path.normalize('NFC')

export function createTagIndex(file: string, deps: TagIndexDeps): TagIndex {
  const entries = new Map<string, Entry>()
  let loaded: Promise<void> | undefined
  let dirty = false

  const load = (): Promise<void> => {
    loaded ??= readFile(file, 'utf8')
      .then((text) => {
        const data = JSON.parse(text) as Partial<IndexFile>
        if (typeof data.entries !== 'object' || data.entries === null) return
        for (const [path, entry] of Object.entries(data.entries)) {
          if (typeof entry === 'object' && entry !== null && !entries.has(key(path))) {
            entries.set(key(path), { stamp: entry.stamp ?? null, tags: entry.tags ?? null })
          }
        }
      })
      .catch(() => {})
    return loaded
  }

  const save = async (): Promise<void> => {
    const tmp = `${file}.tmp`
    const data: IndexFile = { version: 1, entries: Object.fromEntries(entries) }
    await writeFile(tmp, JSON.stringify(data))
    await rename(tmp, file)
    dirty = false
  }

  const refreshOne = async (path: string): Promise<void> => {
    const stamp = await deps.stamp(path)
    const known = entries.get(key(path))
    if (known && known.stamp === stamp && (stamp === null || known.tags !== null)) return
    if (stamp === null) {
      entries.set(key(path), { stamp: null, tags: null })
    } else {
      // Una lectura fallida no se da por buena: se reintenta en el siguiente refresh por si era transitoria.
      entries.set(key(path), { stamp, tags: await deps.read(path) })
    }
    dirty = true
  }

  return {
    async refresh(paths) {
      await load()
      const queue = [...paths]
      const worker = async (): Promise<void> => {
        for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
          await refreshOne(path)
        }
      }
      await Promise.all(Array.from({ length: PARALLEL_READS }, worker))
      if (dirty) await save()
    },
    forget(paths) {
      for (const path of paths) {
        if (entries.delete(key(path))) dirty = true
      }
    },
    tagsOf: (path) => entries.get(key(path))?.tags ?? 'unknown',
    complete: (paths) => paths.every((path) => entries.has(key(path))),
  }
}
