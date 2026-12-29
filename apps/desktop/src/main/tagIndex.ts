import type { Stats } from 'node:fs'
import { lstat, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { SMART_EXCLUDED_FIELDS } from '../shared/smartList'
import type { ProcessResult, TrackMetadata } from '../shared/types'
import { sourceStat } from './sourceStat'

// Every track of every library is stamped at launch, four at a time: through the shared queue,
// so a NAS never holds every libuv thread for the whole sweep.
export const fileStamp = stampWith(sourceStat)

export function stampWith(
  stat: (path: string) => Promise<Pick<Stats, 'dev' | 'mtimeMs' | 'size'>>,
  linkAt: (path: string) => Promise<unknown> = lstat,
): (path: string) => Promise<string | 'gone' | null> {
  return async (path) => {
    try {
      const { mtimeMs, size } = await stat(path)
      return `${mtimeMs}:${size}`
    } catch (error) {
      if (!notThere(error)) return null
      return (await deleted(path, stat, linkAt)) ? 'gone' : null
    }
  }
}

const notThere = (error: unknown): boolean => {
  const { code } = error as NodeJS.ErrnoException
  return code === 'ENOENT' || code === 'ENOTDIR'
}

// Where the system mounts drives and shares, on macOS and on Linux.
const MOUNTS = /^\/(?:Volumes|media|mnt|run\/media)(?=\/)/

// A stat fails the same way for a deleted file and for every file of a drive that is not
// mounted. The nearest folder above that answers tells them apart. Under a place drives are
// mounted in, the folder a drive would be mounted at must be on a device other than the
// place's own: on the same one it is missing, or left behind empty by a bad eject, or a plain
// folder of the drive's name with what was written to it while the drive was away. A file
// deleted from a plain folder kept under such a place, or reached as /Volumes/Macintosh HD,
// is never told gone for that: its tags are kept, the cheap mistake. Anywhere else the disk is
// there to say so, unless the way to the file goes through a link that leads nowhere: what it
// points at may be a drive that is not mounted, and the folder the link sits in says nothing
// of that drive. A drive Linux mounts outside those places, once unmounted, still reads as
// files deleted.
async function deleted(
  path: string,
  stat: (path: string) => Promise<Pick<Stats, 'dev'>>,
  linkAt: (path: string) => Promise<unknown>,
): Promise<boolean> {
  const mounts = MOUNTS.exec(path)?.[0]
  // Linux mounts a user's drives one folder further down, under the user's name.
  const mountDepth = mounts === '/media' || mounts === '/run/media' ? 2 : 1
  const mountPoint = mounts
    ? `${mounts}/${path
        .slice(mounts.length + 1)
        .split('/')
        .slice(0, mountDepth)
        .join('/')}`
    : ''
  const dangling = (at: string): Promise<boolean> =>
    linkAt(at).then(
      () => true,
      () => false,
    )
  if (await dangling(path)) return false
  for (let at = dirname(path); ; at = dirname(at)) {
    try {
      const answering = await stat(at)
      if (!mounts) return true
      // Every folder up to the one that answers was asked first, for the link among them.
      const { dev } = at.length > mountPoint.length ? await stat(mountPoint) : answering
      return dev !== (await stat(mounts)).dev
    } catch (error) {
      if (!notThere(error) || dirname(at) === at || (await dangling(at))) return false
    }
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
  // Files being read, and whether one was forgotten meanwhile: what comes back is then the
  // tags of a file that has been written since.
  const reading = new Map<string, { forgotten: boolean }>()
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
    const read = { forgotten: false }
    reading.set(key(path), read)
    try {
      stamp = await deps.stamp(path)
      const known = entries.get(key(path))
      const kept = stamp === 'gone' ? null : stamp
      if (known && known.stamp === kept && (kept === null || known.tags !== null)) return
      // A failed read is not kept as the answer: the next refresh tries again, in case it was transient.
      if (kept !== null) tags = ruleFields(await deps.read(path))
    } catch {
      tags = null
    } finally {
      reading.delete(key(path))
    }
    if (read.forgotten) return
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
        const read = reading.get(key(path))
        if (read) read.forgotten = true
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
// "Apple Music only" has no output of its own, and tells instead where Music copied the file.
export function forgetConverted(
  index: Pick<TagIndex, 'forget'>,
  job: { inputPath: string },
  result: Pick<
    ProcessResult,
    'outputPath' | 'skipped' | 'musicLandedPath' | 'replacementLandedPath'
  >,
): void {
  if (result.skipped) return
  const written = [result.outputPath, result.musicLandedPath, result.replacementLandedPath]
  index.forget([job.inputPath, ...written.filter((path): path is string => !!path)])
}
