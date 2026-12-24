import { readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { SMART_EXCLUDED_FIELDS } from '../shared/smartList'
import type { TrackMetadata } from '../shared/types'
import { sourceStat } from './sourceStat'

// Every track of every library is stamped at launch, four at a time: through the shared queue,
// so a NAS never holds every libuv thread for the whole sweep.
export async function fileStamp(path: string): Promise<string | 'gone' | null> {
  try {
    const { mtimeMs, size } = await sourceStat(path)
    return `${mtimeMs}:${size}`
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code !== 'ENOENT' && code !== 'ENOTDIR') return null
    // A drive that is not mounted fails the same way, its mount point gone or left behind
    // empty: only a folder that answers tells the file itself was deleted.
    return sourceStat(dirname(path)).then(
      () => 'gone',
      () => null,
    )
  }
}

export type IndexedTags = TrackMetadata | 'unknown'

export interface TagIndexDeps {
  // 'gone': the file is not there though its folder is. null: the disk could not tell.
  stamp(path: string): Promise<string | 'gone' | null>
  read(path: string): Promise<TrackMetadata | null>
  write?(file: string, text: string): Promise<void>
}

export interface TagIndex {
  refresh(paths: string[]): Promise<void>
  forget(paths: string[]): void
  tagsOf(path: string): IndexedTags
  complete(paths: string[]): boolean
  // The paths the index has no entry for, once the saved index is read.
  unseen(paths: string[]): Promise<string[]>
  // Whether entries wait to be written, and writing them now, as Surco quits.
  pending(): boolean
  flush(): Promise<void>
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

// The whole index is written each time, tens of megabytes for a big collection (about 35 ms to
// serialise 50,000 tracks), so the refreshes of a batch of tag saves share one write.
const SAVE_DELAY_MS = 2000

async function writeAtomically(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp`
  await writeFile(tmp, text)
  await rename(tmp, file)
}

const key = (path: string): string => path.normalize('NFC')

// Only what a rule can read: comments and the like would make the file a copy of every tag of
// the collection.
function ruleFields(tags: TrackMetadata | null): TrackMetadata | null {
  if (tags === null) return null
  return Object.fromEntries(
    Object.entries(tags).filter(([field]) => !SMART_EXCLUDED_FIELDS.includes(field)),
  ) as unknown as TrackMetadata
}

export function createTagIndex(
  file: string,
  deps: TagIndexDeps,
  { saveDelayMs = SAVE_DELAY_MS }: { saveDelayMs?: number } = {},
): TagIndex {
  const entries = new Map<string, Entry>()
  let loaded: Promise<void> | undefined
  let dirty = false
  let queueTail: Promise<void> = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | null = null
  const write = deps.write ?? writeAtomically

  const load = (): Promise<void> => {
    loaded ??= readFile(file, 'utf8')
      .then((text) => {
        const data = JSON.parse(text) as Partial<IndexFile>
        if (typeof data.entries !== 'object' || data.entries === null) return
        for (const [path, entry] of Object.entries(data.entries)) {
          if (typeof entry === 'object' && entry !== null && !entries.has(key(path))) {
            entries.set(key(path), {
              stamp: entry.stamp ?? null,
              tags: ruleFields(entry.tags ?? null),
            })
          }
        }
      })
      .catch(() => {})
    return loaded
  }

  const save = async (): Promise<void> => {
    if (timer) clearTimeout(timer)
    timer = null
    if (!dirty) return
    dirty = false
    const data: IndexFile = { version: 1, entries: Object.fromEntries(entries) }
    try {
      await write(file, JSON.stringify(data))
    } catch (error) {
      dirty = true
      throw error
    }
  }
  const saveSoon = (): void => {
    if (!dirty || timer) return
    timer = setTimeout(() => {
      timer = null
      // In the queue, so a write never overlaps a refresh's or another write.
      const run = queueTail.then(save)
      queueTail = run.catch((error) => console.warn('tag index not saved', error))
    }, saveDelayMs)
    timer.unref?.()
  }

  const refreshOne = async (path: string): Promise<void> => {
    let stamp: string | 'gone' | null = null
    let tags: TrackMetadata | null = null
    try {
      stamp = await deps.stamp(path)
      const known = entries.get(key(path))
      const kept = stamp === 'gone' ? null : stamp
      if (known && known.stamp === kept && (kept === null || known.tags !== null)) return
      // A failed read is not kept as the answer: the next refresh tries again, in case it was transient.
      if (kept !== null) tags = ruleFields(await deps.read(path))
    } catch {
      tags = null
    }
    // A drive unmounted or asleep fails every stat: what was read before stays, or its tracks
    // would be unknown to every list until the next launch reads them all again. A file known
    // gone keeps nothing, or it would enter every new list its old tags match.
    if (stamp === null && entries.has(key(path))) return
    entries.set(key(path), { stamp: stamp === 'gone' ? null : stamp, tags })
    dirty = true
  }

  const refreshAll = async (paths: string[]): Promise<void> => {
    await load()
    // Deduplicated by NFC key, but read with the path given: on SMB the name on disk may be NFD.
    const firstByKey = new Map<string, string>()
    for (const path of paths) if (!firstByKey.has(key(path))) firstByKey.set(key(path), path)
    const queue = [...firstByKey.values()]
    const worker = async (): Promise<void> => {
      for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
        await refreshOne(path)
      }
    }
    await Promise.all(Array.from({ length: PARALLEL_READS }, worker))
    saveSoon()
  }

  return {
    refresh(paths) {
      // Two overlapping refreshes would read the same paths and write the file over each other.
      const run = queueTail.then(() => refreshAll(paths))
      queueTail = run.catch(() => {})
      return run
    },
    forget(paths) {
      for (const path of paths) {
        if (entries.delete(key(path))) dirty = true
      }
    },
    tagsOf: (path) => entries.get(key(path))?.tags ?? 'unknown',
    complete: (paths) => paths.every((path) => entries.has(key(path))),
    async unseen(paths) {
      await load()
      return paths.filter((path) => !entries.has(key(path)))
    },
    pending: () => dirty,
    flush() {
      const run = queueTail.then(save)
      queueTail = run.catch(() => {})
      return run
    },
  }
}

// A conversion may land on another file the index already holds (a library copy replaced from
// an original elsewhere): the pass after the batch reads only what the index has not seen.
export function forgetConverted(
  index: Pick<TagIndex, 'forget'>,
  job: { inputPath: string },
  result: { outputPath: string; skipped?: boolean },
): void {
  if (!result.skipped) index.forget([job.inputPath, result.outputPath])
}
