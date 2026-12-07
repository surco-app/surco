import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement, Suspense } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lazyChunk, preloadLazy } from './lazyChunk'

const SOURCE = join(__dirname, '..')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

describe('lazyChunk', () => {
  it('declares every lazy component of the app, so preloading in tests can never miss one and bring back a wait that races its chunk', () => {
    const direct = sourceFiles(SOURCE).filter(
      (path) =>
        !path.endsWith(join('lib', 'lazyChunk.ts')) &&
        /import\s*\{[^}]*\blazy\b[^}]*\}\s*from\s*'react'|React\.lazy\(/.test(
          readFileSync(path, 'utf8'),
        ),
    )
    expect(direct).toEqual([])
  })

  it('preloads every chunk declared with it, including one a preloaded chunk declares', async () => {
    const Inner = () => null
    const inner = vi.fn(async () => ({ default: Inner }))
    const outer = vi.fn(async () => {
      lazyChunk(inner)
      return { default: Inner }
    })
    lazyChunk(outer)
    await preloadLazy()
    expect(outer).toHaveBeenCalledTimes(1)
    expect(inner).toHaveBeenCalledTimes(1)
  })

  it('renders a preloaded chunk on its first mount instead of suspending, so the screen it holds is there the moment it opens', async () => {
    const Screen = lazyChunk(async () => ({ default: () => createElement('p', null, 'screen') }))
    await preloadLazy()
    const html = renderToString(
      createElement(Suspense, { fallback: 'waiting' }, createElement(Screen)),
    )
    expect(html).toContain('<p>screen</p>')
    expect(html).not.toContain('waiting')
  })
})

describe('preloadLazyWhenIdle', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.resetModules()
  })

  it('loads every lazy chunk once, in the first idle moment, so the first open of a screen or modal does not wait for its chunk nor compete with the startup reads', async () => {
    const idle = vi.fn<(cb: () => void) => number>(() => 1)
    vi.stubGlobal('requestIdleCallback', idle)
    const { lazyChunk, preloadLazyWhenIdle } = await import('./lazyChunk')
    const load = vi.fn(async () => ({ default: () => null }))
    lazyChunk(load)
    preloadLazyWhenIdle()
    preloadLazyWhenIdle()
    expect(idle).toHaveBeenCalledTimes(1)
    expect(load).not.toHaveBeenCalled()
    idle.mock.calls[0][0]()
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1))
  })

  it('falls back to a timer where there is no idle callback', async () => {
    vi.stubGlobal('requestIdleCallback', undefined)
    vi.useFakeTimers()
    const { lazyChunk, preloadLazyWhenIdle } = await import('./lazyChunk')
    const load = vi.fn(async () => ({ default: () => null }))
    lazyChunk(load)
    preloadLazyWhenIdle()
    expect(load).not.toHaveBeenCalled()
    await vi.runAllTimersAsync()
    expect(load).toHaveBeenCalledTimes(1)
  })
})

describe('preloadChunkWhenIdle', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('loads that one chunk in the first idle moment and no other, so a screen opened before the library is read is ready without the startup paying for every screen', async () => {
    const idle = vi.fn<(cb: () => void) => number>(() => 1)
    vi.stubGlobal('requestIdleCallback', idle)
    const { lazyChunk, preloadChunkWhenIdle } = await import('./lazyChunk')
    const wanted = vi.fn(async () => ({ default: () => null }))
    const other = vi.fn(async () => ({ default: () => null }))
    const Wanted = lazyChunk(wanted)
    lazyChunk(other)
    preloadChunkWhenIdle(Wanted)
    expect(wanted).not.toHaveBeenCalled()
    idle.mock.calls[0][0]()
    await vi.waitFor(() => expect(wanted).toHaveBeenCalledTimes(1))
    expect(other).not.toHaveBeenCalled()
  })
})
