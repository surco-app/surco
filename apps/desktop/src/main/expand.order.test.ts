import type { Stats } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { sourceStat } from './sourceStat'

const answers = vi.hoisted(() => new Map<string, (found: { dir?: boolean } | null) => void>())

vi.mock('./sourceStat', () => ({
  isMissing: async () => true,
  sourceStat: ((path) =>
    new Promise((resolve, reject) => {
      answers.set(path, (found) =>
        found
          ? resolve({ isDirectory: () => found.dir === true, size: 1 } as Stats)
          : reject(new Error('gone')),
      )
    })) satisfies typeof sourceStat,
}))
vi.mock('node:fs/promises', () => ({
  readdir: async () => [{ name: 'inside.wav', isDirectory: () => false }],
}))

import { expandPaths } from './expand'

const [a, b, c] = ['/m/A1.wav', '/m/A2.wav', '/m/A3.wav']
let batches: string[][]

// The disk answers about one path, and everything that hangs from the answer runs.
async function answer(path: string, found: { dir?: boolean } | null = {}): Promise<void> {
  answers.get(path)?.(found)
  await new Promise((resolve) => setImmediate(resolve))
}

function expand(paths: string[]): Promise<string[]> {
  return expandPaths(paths, (batch) => batches.push(batch))
}

beforeEach(() => {
  answers.clear()
  batches = []
})

describe('the order loose files are announced in', () => {
  // Each announcement makes rows, so the tracks of a split side entered the list shuffled.
  it('is the order they were given in, whichever the disk answers about first', async () => {
    const all = expand([a, b, c])
    await answer(c)
    await answer(b)
    expect(batches).toEqual([])
    await answer(a)
    expect(batches.flat()).toEqual([a, b, c])
    expect(await all).toEqual([a, b, c])
  })

  // The first rows of a large drop cannot wait for the last of its files.
  it('announces a file as soon as those before it are known', async () => {
    void expand([a, b, c])
    await answer(a)
    expect(batches.flat()).toEqual([a])
    await answer(b)
    expect(batches.flat()).toEqual([a, b])
  })

  it('does not wait for a file that turns out to be gone', async () => {
    void expand([a, b])
    await answer(b)
    await answer(a, null)
    expect(batches.flat()).toEqual([b])
  })

  // A folder on a network share takes seconds to walk, and holds up nothing dropped with it.
  it('lets a folder announce its files before the loose ones ahead of it are known', async () => {
    void expand([a, '/m/folder', c])
    await answer('/m/folder', { dir: true })
    expect(batches.flat()).toEqual(['/m/folder/inside.wav'])
    await answer(c)
    await answer(a)
    expect(batches.flat()).toEqual(['/m/folder/inside.wav', a, c])
  })
})

describe('a loose file the disk does not answer about', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  // A share that went to sleep hung the drop: the files of the local disk never came in.
  it('lets the files after it in, in order, when it never answers', async () => {
    void expand([a, b, c])
    await answer(c)
    await answer(b)
    vi.advanceTimersByTime(900)
    expect(batches).toEqual([])
    vi.advanceTimersByTime(200)
    expect(batches.flat()).toEqual([b, c])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('takes its place at the end when it answers late', async () => {
    const all = expand([a, b, c])
    await answer(b)
    vi.advanceTimersByTime(1100)
    await answer(a)
    expect(batches.flat()).toEqual([b, a])
    await answer(c)
    expect(batches.flat()).toEqual([b, a, c])
    expect(await all).toEqual([a, b, c])
    expect(vi.getTimerCount()).toBe(0)
  })

  // One second in all, not one for each.
  it('waits no longer for several of them than for one', async () => {
    void expand(['/nas/1.wav', a, '/nas/2.wav', b])
    await answer(a)
    await answer(b)
    vi.advanceTimersByTime(1100)
    expect(batches.flat()).toEqual([a, b])
  })

  it('leaves no timer behind when the files come in order', async () => {
    const all = expand([a, b, c])
    await answer(b)
    await answer(a)
    await answer(c)
    expect(batches.flat()).toEqual([a, b, c])
    await all
    expect(vi.getTimerCount()).toBe(0)
  })

  // Entered after the drop had ended, a row the user had taken out meanwhile came back.
  it('leaves nothing to announce once every file has been answered about', async () => {
    const all = expand([a, b, '/m/cover.jpg', c])
    await answer(b)
    await answer('/m/cover.jpg')
    vi.advanceTimersByTime(1200)
    await answer(c)
    expect(batches.flat()).toEqual([b, c])
    vi.advanceTimersByTime(200)
    await answer(a)
    expect(await all).toEqual([a, b, c])
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(5000)
    expect(batches.flat()).toEqual([b, c, a])
  })

  // A share that answers about one file every 0.9 s made the last one wait for all of them.
  it('makes no file wait more than a second in all, however slowly the others are answered about', async () => {
    void expand(['/nas/1.wav', '/nas/2.wav', '/nas/3.wav', a])
    await answer(a)
    vi.advanceTimersByTime(900)
    await answer('/nas/1.wav')
    expect(batches.flat()).toEqual(['/nas/1.wav'])
    vi.advanceTimersByTime(150)
    expect(batches.flat()).toEqual(['/nas/1.wav', a])
    await answer('/nas/3.wav')
    await answer('/nas/2.wav')
    expect(batches.flat()).toEqual(['/nas/1.wav', a, '/nas/3.wav', '/nas/2.wav'])
    expect(vi.getTimerCount()).toBe(0)
  })
})
