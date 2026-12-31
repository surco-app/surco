import { execFileSync } from 'node:child_process'
import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { File as TagFile, TagTypes } from 'node-taglib-sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import type { MetaRead } from '../shared/types'
import { createConcurrencyLimiter } from './analysisLimiter'
import { rewriteTagFields } from './musicFieldWrite'
import { createGroupingFill } from './musicGroupingFill'
import {
  type GroupingFillEnv,
  groupingFillDeps,
  scheduleGroupingFill,
  volumeAnswers,
} from './musicGroupingFillWiring'

const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-grouping-wiring-'))

function wavWithId3(name: string): string {
  const file = join(dir, name)
  execFileSync(FF, [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=d=1',
    '-c:a',
    'pcm_s16le',
    file,
  ])
  const f = TagFile.createFromPath(file)
  try {
    f.getTag(TagTypes.Id3v2, true).title = 'Happiness'
    f.save()
  } finally {
    f.dispose()
  }
  return file
}

const metaOf = (file: string): MetaRead => {
  const f = TagFile.createFromPath(file)
  try {
    return {
      tags: { grouping: f.tag.grouping ?? '' },
      duration: null,
      cover: null,
      foreignTags: [],
    } as unknown as MetaRead
  } finally {
    f.dispose()
  }
}

function env(file: string, over: Partial<GroupingFillEnv> = {}): GroupingFillEnv {
  return {
    platform: 'darwin',
    settings: () => ({ hiddenSources: [], addToAppleMusic: false }),
    musicRunning: async () => true,
    musicReads: createConcurrencyLimiter(1),
    readRows: async () => [{ persistentId: 'P1', grouping: 'Bases', modified: '1' }],
    locateTracks: async () => new Map([['P1', file]]),
    locationNow: async () => file,
    held: () => false,
    writing: async () => {},
    readMeta: async (path) => metaOf(path),
    fresh: vi.fn(async (path: string) => statSync(path).mtimeMs),
    carry: vi.fn(async () => {}),
    forget: vi.fn(),
    syncSmartLists: vi.fn(),
    idle: async () => {},
    reachable: async () => true,
    looked: { read: () => null, write: () => {} },
    ...over,
  }
}

// Once a grouping lands in a file, the smart lists must see it at once: the tag index forgets
// the file and the lists sync for it. The analyses carry to the new date, or the decks would
// measure the whole track again for one tag.
describe('the fill wired to the rest of Surco', () => {
  it('writes the file, carries its analyses and has the smart lists read it again', async () => {
    const file = wavWithId3('a.wav')
    const before = statSync(file).mtimeMs
    const e = env(file)

    expect(await createGroupingFill(groupingFillDeps(e)).round()).toEqual([file])

    expect(metaOf(file).tags.grouping).toBe('Bases')
    expect(e.carry).toHaveBeenCalledWith(file, before, statSync(file).mtimeMs)
    expect(e.fresh).toHaveBeenLastCalledWith(file)
    expect(e.forget).toHaveBeenCalledWith([file])
    expect(e.syncSmartLists).toHaveBeenCalledWith(undefined, [file])
  })

  it('leaves for a later round a file another tag rewrite is on', async () => {
    const file = wavWithId3('busy.wav')
    const comment = rewriteTagFields(file, [{ field: 'comment', from: '', to: '4 cues' }])
    expect(groupingFillDeps(env(file)).busy(file)).toBe(true)
    await comment
    expect(groupingFillDeps(env(file)).busy(file)).toBe(false)
  })

  // TagLib drops a grouping on save when the file has no tag to hold it, and still answers
  // written: only reading the file back tells.
  it('fails a write whose grouping did not reach the disk', async () => {
    const file = join(dir, 'tagless.mp3')
    execFileSync(FF, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=d=1',
      '-map_metadata',
      '-1',
      '-id3v2_version',
      '0',
      file,
    ])
    const e = env(file)
    await expect(groupingFillDeps(e).write(file, 'Bases')).rejects.toThrow()
    expect(e.forget).not.toHaveBeenCalled()
  })

  it('leaves the file alone when a deck loads it while the write waited', async () => {
    const file = wavWithId3('loaded.wav')
    let held = false
    const e = env(file, {
      held: () => held,
      writing: async () => {
        held = true
      },
    })
    expect(await groupingFillDeps(e).write(file, 'Bases')).toBe('busy')
    expect(metaOf(file).tags.grouping).toBe('')
  })

  // The DJ waiting on a playlist goes first: the fill's reads of Music's library queue behind.
  it('asks Music for the rows and the files behind the reads the DJ is waiting on', async () => {
    const musicReads = createConcurrencyLimiter(1)
    let release = (): void => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    const order: string[] = []
    const holding = musicReads.run(() => gate, 'high')
    const e = env('/m/a.wav', {
      musicReads,
      readRows: async () => {
        order.push('fill rows')
        return []
      },
      locateTracks: async () => {
        order.push('fill locate')
        return new Map()
      },
    })
    const deps = groupingFillDeps(e)
    const rows = deps.readMusic()
    const locate = deps.locate([])
    const playlist = musicReads.run(async () => order.push('playlist'), 'high')
    release()
    await Promise.all([holding, rows, locate, playlist])
    expect(order).toEqual(['playlist', 'fill rows', 'fill locate'])
  })

  it("takes a file as still Music's only when Music names it now, in either normal form", async () => {
    const deps = groupingFillDeps(
      env('/m/Café.wav', { locationNow: async () => '/m/Cafe\u0301.wav' }),
    )
    expect(await deps.stillAt('P1', '/m/Café.wav')).toBe(true)
    const moved = groupingFillDeps(env('/m/a.wav', { locationNow: async () => '/n/a.wav' }))
    expect(await moved.stillAt('P1', '/m/a.wav')).toBe(false)
    const gone = groupingFillDeps(env('/m/a.wav', { locationNow: async () => null }))
    expect(await gone.stillAt('P1', '/m/a.wav')).toBe(false)
  })

  it('reads a file it cannot reach as unread, not as a file without a grouping', async () => {
    const e = env(join(dir, 'gone.wav'), {
      fresh: vi.fn(async () => {
        throw Object.assign(new Error('gone'), { code: 'EHOSTDOWN' })
      }),
    })
    expect(await groupingFillDeps(e).readGrouping(join(dir, 'gone.wav'))).toBeNull()
  })

  it('holds back while a write to the file is landing', async () => {
    const file = wavWithId3('b.wav')
    const order: string[] = []
    const e = env(file, {
      writing: async () => {
        order.push('waited')
      },
      carry: vi.fn(async () => {
        order.push('written')
      }),
    })
    await groupingFillDeps(e).write(file, 'Bases')
    expect(order).toEqual(['waited', 'written'])
  })
})

describe('when the rounds run', () => {
  afterEach(() => vi.useRealTimers())

  it('runs the first round after a while and the next ones at a slow pace, never two at once', async () => {
    vi.useFakeTimers()
    let finish = (): void => {}
    const round = vi.fn(
      () =>
        new Promise<string[]>((resolve) => {
          finish = () => resolve([])
        }),
    )
    const stop = scheduleGroupingFill(round, 1_000, 10_000)

    await vi.advanceTimersByTimeAsync(999)
    expect(round).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(round).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(round).toHaveBeenCalledTimes(1)
    finish()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(round).toHaveBeenCalledTimes(2)
    stop()
    finish()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(round).toHaveBeenCalledTimes(2)
  })

  it('keeps going after a round that failed', async () => {
    vi.useFakeTimers()
    const round = vi.fn().mockRejectedValueOnce(new Error('osascript')).mockResolvedValue([])
    const stop = scheduleGroupingFill(round, 1_000, 10_000)
    await vi.advanceTimersByTimeAsync(11_000)
    expect(round).toHaveBeenCalledTimes(2)
    stop()
  })
})

// A share asleep can hold a stat for the SMB timeout: past a short wait it counts as gone.
describe('volumeAnswers', () => {
  it('answers for a folder that is there and not for one that is gone', async () => {
    expect(await volumeAnswers(dir)).toBe(true)
    expect(await volumeAnswers(join(dir, 'gone'))).toBe(false)
  })

  it('gives up on a volume that does not answer in time', async () => {
    expect(await volumeAnswers(dir, 0, () => new Promise(() => {}))).toBe(false)
  })
})
