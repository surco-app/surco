// The modification date Surco last saw for each file, kept across launches. Every analysis
// cache is keyed by path + date, and asking a NAS for 2000 dates before a list can show its
// tags took 11-19 s (measured 01/11); the dates seen last time answer at once. Each one served
// that way is checked against the disk in the background, once per session, and a file found
// changed or gone is reported so its row is read again.
export interface FileSignatures {
  // The remembered date, or the disk's when there is none, asked the caller's way, or ahead of
  // the queue when it names none.
  mtimeOf: (path: string, queue?: StatQueue) => Promise<number>
  // Always the disk's date: for work about to be computed or written from the file now.
  fresh: (path: string) => Promise<number>
  // The disk's date as well, asked behind the interface's own reads, for background work over
  // many files; the changes it finds are told together.
  current: (path: string) => Promise<number>
  // Whether the file changed or went away since its date was last seen; asked before a write.
  changed: (path: string) => Promise<boolean>
  // Whether the file's date is remembered: a file Surco has read, taken as there without
  // asking the disk; the background check reports it gone if it went.
  knows: (path: string) => boolean
  // The remembered date and nothing else: no disk now and no background check later.
  remembered: (path: string) => number | undefined
  // How many files have a remembered date: the library as Surco has read it.
  count: () => number
  flush: () => void
}

export interface StatQueue {
  urgent: boolean
}

interface Deps {
  load: () => Record<string, number>
  save: (dates: Record<string, number>) => void
  stat: (path: string, queue: StatQueue) => Promise<{ mtimeMs: number }>
  // The background check's way of asking: a queue that never floods a NAS.
  verifyStat: (path: string) => Promise<{ mtimeMs: number }>
  onChanged: (files: { changed: string[]; gone: string[] }) => void
  defer: (run: () => Promise<void>) => void
}

const AHEAD: StatQueue = { urgent: true }

const isGone = (error: unknown): boolean => {
  const code = (error as { code?: string } | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

export function createFileSignatures(deps: Deps): FileSignatures {
  const dates = new Map(Object.entries(deps.load()))
  const verified = new Set<string>()
  const queued = new Set<string>()
  const asking = new Map<string, { urgent: boolean; date: Promise<number> }>()
  let scheduled = false
  let dirty = false

  const record = (path: string, mtimeMs: number): boolean => {
    const before = dates.get(path)
    verified.add(path)
    if (before === mtimeMs) return false
    dates.set(path, mtimeMs)
    dirty = true
    return before !== undefined
  }

  const forget = (path: string): void => {
    dates.delete(path)
    dirty = true
    verified.add(path)
  }

  const verify = async (): Promise<void> => {
    scheduled = false
    const paths = [...queued]
    queued.clear()
    const changed: string[] = []
    const gone: string[] = []
    await Promise.all(
      paths.map(async (path) => {
        try {
          if (record(path, (await deps.verifyStat(path)).mtimeMs)) changed.push(path)
        } catch (error) {
          if (!isGone(error)) return
          forget(path)
          gone.push(path)
        }
      }),
    )
    if (changed.length > 0 || gone.length > 0) deps.onChanged({ changed, gone })
  }

  // The changes the gentle date found, until they are told. A write that asks in between is
  // still answered that the file changed, as if it were the first to see it: answered no, a
  // conversion put the row's old tags over an edit the window had not heard of.
  const noticed = new Set<string>()
  const tellNoticed = async (): Promise<void> => {
    const changed = [...noticed]
    noticed.clear()
    if (changed.length > 0) deps.onChanged({ changed, gone: [] })
  }

  const checkLater = (path: string): void => {
    if (verified.has(path) || queued.has(path)) return
    queued.add(path)
    if (scheduled) return
    scheduled = true
    deps.defer(verify)
  }

  return {
    async mtimeOf(path, queue = AHEAD) {
      const known = dates.get(path)
      if (known === undefined) {
        // The question already on its way may be behind the whole collection's: whoever is
        // ahead of the queue asks again instead of waiting there with it.
        const running = asking.get(path)
        if (running && (running.urgent || !queue.urgent)) return running.date
        const date = deps
          .stat(path, queue)
          .then(({ mtimeMs }) => {
            // Asked twice, the file may have changed between the two answers.
            if (record(path, mtimeMs)) deps.onChanged({ changed: [path], gone: [] })
            return mtimeMs
          })
          .finally(() => asking.delete(path))
        asking.set(path, { urgent: queue.urgent, date })
        return date
      }
      checkLater(path)
      return known
    },
    async fresh(path) {
      const mtimeMs = (await deps.stat(path, AHEAD)).mtimeMs
      const untold = noticed.delete(path)
      if (record(path, mtimeMs) || untold) deps.onChanged({ changed: [path], gone: [] })
      return mtimeMs
    },
    async current(path) {
      const mtimeMs = (await deps.verifyStat(path)).mtimeMs
      if (record(path, mtimeMs)) {
        if (noticed.size === 0) deps.defer(tellNoticed)
        noticed.add(path)
      }
      return mtimeMs
    },
    async changed(path) {
      try {
        const again = record(path, (await deps.stat(path, AHEAD)).mtimeMs)
        return noticed.delete(path) || again
      } catch (error) {
        if (!isGone(error)) throw error
        forget(path)
        noticed.delete(path)
        return true
      }
    },
    knows(path) {
      if (!dates.has(path)) return false
      checkLater(path)
      return true
    },
    remembered(path) {
      return dates.get(path)
    },
    count() {
      return dates.size
    },
    flush() {
      if (!dirty) return
      dirty = false
      deps.save(Object.fromEntries(dates))
    },
  }
}
