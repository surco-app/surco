import { homedir } from 'node:os'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const counter = vi.hoisted(() => ({
  now: 0,
  max: 0,
  statMs: 1,
  order: [] as string[],
  hung: [] as (() => void)[],
}))

vi.mock('electron', () => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'surco-source-stat-'))
  return { app: { getPath: () => dir }, nativeImage: {} }
})
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...real,
    stat: async (path: string) => {
      counter.order.push(path)
      counter.now++
      counter.max = Math.max(counter.max, counter.now)
      if (path.includes('/hung/')) await new Promise<void>((r) => counter.hung.push(r))
      else await new Promise((r) => setTimeout(r, counter.statMs))
      counter.now--
      return { isDirectory: () => false, size: 1, mtimeMs: 1 }
    },
  }
})

import { configureFileSignatures, peekAnalysis } from './analysisCache'
import { expandPaths } from './expand'
import { peekMeta } from './ffmpeg'
import { createFileLength } from './fileLength'
import { createFileSignatures } from './fileSignatures'
import { resolvePlayable } from './playback'
import { loadLastSession, saveLastSession } from './session'
import { onSystemDisk, sourceStat } from './sourceStat'
import { fileStamp } from './tagIndex'

const paths = Array.from({ length: 40 }, (_, i) => `/Volumes/NAS/${i}.wav`)

beforeEach(() => {
  counter.max = 0
  counter.statMs = 1
  counter.order = []
})

// A share that does not answer keeps each listing on a libuv thread, and there are four.
it('asks a volume three things at once at most, whatever they are', async () => {
  const { inDiskQueue } = await import('./sourceStat')
  let [now, max] = [0, 0]
  await Promise.all(
    Array.from({ length: 8 }, () =>
      inDiskQueue('/Volumes/share/folder', async () => {
        max = Math.max(max, ++now)
        await new Promise((r) => setTimeout(r, 2))
        now--
      }),
    ),
  )
  expect(max).toBe(3)
})

// A list of 2,200 folders put ahead would leave the files the DJ drops meanwhile without a turn.
it('lets one of the others by for every ten put ahead', async () => {
  const { inDiskQueue } = await import('./sourceStat')
  const order: string[] = []
  const ask = (name: string, urgent: boolean) =>
    inDiskQueue('/Volumes/share/a', async () => void order.push(name), { urgent })
  let open = (): void => {}
  const gate = new Promise<void>((r) => {
    open = r
  })
  const busy = [1, 2, 3].map(() => inDiskQueue('/Volumes/share/a', () => gate))
  const asked = [
    ...Array.from({ length: 5 }, () => ask('other', false)),
    ...Array.from({ length: 30 }, () => ask('ahead', true)),
  ]
  open()
  await Promise.all([...busy, ...asked])
  expect(order.slice(0, 9)).toEqual(Array(9).fill('ahead'))
  expect(order.slice(0, 30).filter((n) => n === 'other')).toHaveLength(3)
})

describe('stats of the tracks on disk', () => {
  it('keeps at most three in flight across the open, so a cover or a wave on the local disk is not queued behind a thousand network round trips', async () => {
    const [expanded, peeked] = await Promise.all([
      expandPaths(paths),
      Promise.all(paths.map((p) => peekAnalysis('spectrogram', p))),
    ])
    expect(expanded).toHaveLength(40)
    expect(peeked).toHaveLength(40)
    expect(counter.max).toBeLessThanOrEqual(3)
  })

  it('keeps the launch check of the last session to three as well, since it held the first playlist open for seven seconds', async () => {
    saveLastSession(paths, {})
    expect((await loadLastSession()).paths).toHaveLength(40)
    expect(counter.max).toBeLessThanOrEqual(3)
  })

  it('lets the tag read of the track being looked at past a whole playlist of queued stats, or opening All tracks left it reading for seconds', async () => {
    const opening = expandPaths(paths)
    const mine = '/Volumes/NAS/selected.wav'
    await peekAnalysis('readmeta-v5', mine, { urgent: true })
    await opening
    expect(counter.order.indexOf(mine)).toBeLessThanOrEqual(3)
    expect(counter.max).toBeLessThanOrEqual(3)
  })

  // Measured on a new profile over a NAS (24/12): the tags of the rows on screen came 9 s after
  // they were asked for, behind the dates of the whole collection their verdicts need.
  it('asks about a row on screen ahead of the verdicts of the whole collection, its own among them', async () => {
    configureFileSignatures(
      createFileSignatures({
        load: () => ({}),
        save: () => {},
        stat: sourceStat,
        verifyStat: sourceStat,
        onChanged: () => {},
        defer: () => {},
      }),
    )
    const verdicts = Promise.all(paths.map((p) => peekAnalysis('spectrogram', p)))
    const [onScreen, offScreen] = [paths[30], paths[20]]
    const asked = [peekMeta(offScreen, true), peekMeta(onScreen, true, { urgent: true })]
    await Promise.all([verdicts, ...asked])
    configureFileSignatures(null)

    expect(counter.order.indexOf(onScreen)).toBe(3)
    expect(counter.order.indexOf(offScreen)).toBeGreaterThan(20)
    expect(counter.max).toBeLessThanOrEqual(3)
  })

  it('asks ahead for both reads of a row on screen, the whole one and the light', async () => {
    // The light read is asked for after a real look at the cache on this disk: with dates of 1 ms
    // a loaded machine let the background run on in that gap, which says nothing of the order.
    counter.statMs = 20
    const opening = expandPaths(paths)
    const mine = '/Volumes/NAS/selected.wav'
    await peekMeta(mine, true, { urgent: true })
    await opening

    expect(counter.order.filter((path) => path === mine)).toHaveLength(2)
    expect(counter.order.lastIndexOf(mine)).toBeLessThanOrEqual(9)
  })

  it("keeps the launch sweep of the smart lists' tags to three as well, since its four stats at a time took every libuv thread for the whole library", async () => {
    const stamps = await Promise.all(paths.map(fileStamp))
    expect(stamps).toEqual(paths.map(() => '1:1'))
    expect(counter.max).toBeLessThanOrEqual(3)
  })

  it('keeps the dates behind the lengths of a whole list to three as well, since Bad grid asks one per row', async () => {
    const fileLengthMs = createFileLength({ peek: async () => null, header: async () => 1 })
    expect(await Promise.all(paths.map(fileLengthMs))).toEqual(paths.map(() => 1000))
    expect(counter.max).toBeLessThanOrEqual(3)
  })

  it('asks a file on the system disk at once while a share that does not answer holds every place in the queue', async () => {
    const nas = [1, 2, 3].map((i) => sourceStat(`/Volumes/NAS/hung/${i}.wav`))
    const local = `${homedir()}/Music/a.wav`
    const answer = await Promise.race([
      sourceStat(local).then(() => 'answered'),
      new Promise((r) => setTimeout(() => r('waiting'), 50)),
    ])
    for (const release of counter.hung.splice(0)) release()
    await Promise.all(nas)
    expect(answer).toBe('answered')
  })

  it("takes the player's look at the selected track through the queue too, ahead of a playlist, since a fourth stat on a NAS that does not answer held every thread for a minute", async () => {
    const opening = expandPaths(paths)
    const mine = '/Volumes/NAS/selected.wav'
    await resolvePlayable(mine).catch(() => {})
    await opening
    expect(counter.order.indexOf(mine)).toBeLessThanOrEqual(3)
    expect(counter.max).toBeLessThanOrEqual(3)
  })
})

describe('the system disk', () => {
  it('is the boot volume on a Mac, and every other volume is not', () => {
    expect(onSystemDisk('/Users/dj/Music/a.wav', 'darwin')).toBe(true)
    expect(onSystemDisk('/Volumes/NAS/a.wav', 'darwin')).toBe(false)
  })

  it('is the system drive on Windows, and other drives and shares are not', () => {
    expect(onSystemDisk('c:\\Users\\dj\\a.wav', 'win32', 'C:')).toBe(true)
    expect(onSystemDisk('D:\\Music\\a.wav', 'win32', 'C:')).toBe(false)
    expect(onSystemDisk('\\\\nas\\music\\a.wav', 'win32', 'C:')).toBe(false)
  })
})
