import { lazy } from 'react'

const loaders: (() => Promise<unknown>)[] = []
const loaderOf = new WeakMap<object, () => Promise<unknown>>()

export const lazyChunk: typeof lazy = (load) => {
  let loaded: Awaited<ReturnType<typeof load>> | undefined
  const remember = () =>
    load().then((chunk) => {
      loaded = chunk
      return chunk
    })
  loaders.push(remember)
  const component = lazy(() => {
    const chunk = loaded
    if (!chunk) return remember()
    // biome-ignore lint/suspicious/noThenProperty: React.lazy renders without suspending only when its thenable settles synchronously
    return { then: (resolve: (value: typeof chunk) => void) => resolve(chunk) } as ReturnType<
      typeof load
    >
  })
  loaderOf.set(component, remember)
  return component
}

export async function preloadLazy(): Promise<void> {
  for (let loaded = 0; loaded < loaders.length; ) {
    const batch = loaders.slice(loaded)
    loaded = loaders.length
    await Promise.all(batch.map((load) => load()))
  }
}

const whenIdle = (run: () => void): void => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run)
  else setTimeout(run, 0)
}

let idlePreloadScheduled = false

export function preloadLazyWhenIdle(): void {
  if (idlePreloadScheduled) return
  idlePreloadScheduled = true
  whenIdle(() => {
    void preloadLazy().catch(() => {})
  })
}

export function preloadChunkWhenIdle(chunk: object): void {
  const load = loaderOf.get(chunk)
  if (load) whenIdle(() => void load().catch(() => {}))
}
