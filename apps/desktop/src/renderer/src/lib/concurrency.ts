// Runs fn over items with at most `limit` promises in flight at once, returning
// results in input order. Dropping a folder fires one readTags + readCover per
// file; without a cap that floods the main process with taglib/ffprobe spawns.
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  async function worker(): Promise<void> {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

export interface PriorityLimit {
  run<R>(key: string, task: () => Promise<R>): Promise<R>
  prioritize(keys: readonly string[]): void
  // Holds a place in the queue for work not known to be needed yet. It takes no slot and
  // prioritize moves it like the rest; the next run of the key starts from it.
  reserve(keys: readonly string[]): void
  // The places still held among these keys, up to `count`, in the order of the queue.
  reserved(keys: { has(key: string): boolean }, count: number): string[]
  unreserve(keys: ReadonlySet<string>): void
}

export function createPriorityLimit(limit: number): PriorityLimit {
  let active = 0
  let waiting: { key: string; start?: () => void }[] = []
  const held = new Map<string, (typeof waiting)[number]>()
  const release = (): void => {
    const next = waiting.findIndex((w) => w.start)
    if (next < 0) active--
    else waiting.splice(next, 1)[0].start?.()
  }
  return {
    async run(key, task) {
      const place = held.get(key)
      held.delete(key)
      if (active < limit) {
        if (place) waiting.splice(waiting.indexOf(place), 1)
        active++
      } else
        await new Promise<void>((start) => {
          if (place) place.start = start
          else waiting.push({ key, start })
        })
      try {
        return await task()
      } finally {
        release()
      }
    },
    prioritize(keys) {
      const wanted = new Map<string, typeof waiting>()
      for (const key of keys) wanted.set(key, [])
      const rest: typeof waiting = []
      for (const w of waiting) (wanted.get(w.key) ?? rest).push(w)
      const first = [...wanted.values()].flat()
      if (first.length === 0) return
      waiting = [...first, ...rest]
    },
    reserve(keys) {
      for (const key of keys) {
        const place = { key }
        held.set(key, place)
        waiting.push(place)
      }
    },
    reserved(keys, count) {
      const found: string[] = []
      for (const w of waiting) {
        if (found.length === count) break
        if (!w.start && keys.has(w.key)) found.push(w.key)
      }
      return found
    },
    unreserve(keys) {
      let any = false
      for (const key of keys) any = held.delete(key) || any
      if (any) waiting = waiting.filter((w) => w.start || !keys.has(w.key))
    },
  }
}
