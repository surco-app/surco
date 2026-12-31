import { describe, expect, it, vi } from 'vitest'
import {
  createGroupingFill,
  type GroupingFillDeps,
  groupingFillEnabled,
  groupingWrites,
} from './musicGroupingFill'

const NFD = 'Cafe\u0301.wav'
const NFC = 'Café.wav'

// Smart lists read tags from the file, and Music keeps a WAV's grouping in its library only:
// a file with no grouping of its own gets the one Music holds, and nothing else does.
describe('which files get the grouping Music holds', () => {
  it('fills a file whose own grouping is empty', () => {
    expect(
      groupingWrites([{ path: '/m/a.wav', grouping: 'Bases' }], new Map([['/m/a.wav', '']])),
    ).toEqual([{ path: '/m/a.wav', grouping: 'Bases' }])
  })

  it('never overwrites a grouping the file already has, even a different one', () => {
    expect(
      groupingWrites([{ path: '/m/a.wav', grouping: 'Bases' }], new Map([['/m/a.wav', 'Peak']])),
    ).toEqual([])
  })

  it('leaves a file that could not be read for a later round', () => {
    expect(groupingWrites([{ path: '/m/a.wav', grouping: 'Bases' }], new Map())).toEqual([])
  })

  it('writes nothing for a grouping that is only spaces', () => {
    expect(
      groupingWrites([{ path: '/m/a.wav', grouping: '  ' }], new Map([['/m/a.wav', '']])),
    ).toEqual([])
  })

  it('takes a path Music spells decomposed as the same file', () => {
    expect(
      groupingWrites(
        [
          { path: `/m/${NFD}`, grouping: 'Bases' },
          { path: `/m/${NFC}`, grouping: 'Bases' },
        ],
        new Map([[`/m/${NFC}`, '']]),
      ),
    ).toEqual([{ path: `/m/${NFD}`, grouping: 'Bases' }])
  })

  // Two entries in Music on one file with different groupings: neither is the file's.
  it('fills nothing when Music holds two groupings for one file', () => {
    expect(
      groupingWrites(
        [
          { path: '/m/a.wav', grouping: 'Bases' },
          { path: '/m/a.wav', grouping: 'Peak' },
        ],
        new Map([['/m/a.wav', '']]),
      ),
    ).toEqual([])
  })
})

describe('when the fill runs at all', () => {
  const shown = { hiddenSources: [], addToAppleMusic: false }

  it('runs on a Mac where Music is one of the sources', () => {
    expect(groupingFillEnabled('darwin', shown)).toBe(true)
  })

  it('never runs on Windows, where there is no Music', () => {
    expect(groupingFillEnabled('win32', shown)).toBe(false)
  })

  it('stays out of a setup without Music', () => {
    expect(
      groupingFillEnabled('darwin', { hiddenSources: ['appleMusic'], addToAppleMusic: false }),
    ).toBe(false)
  })

  it('runs for a DJ who hides Music as a source but converts into it', () => {
    expect(
      groupingFillEnabled('darwin', { hiddenSources: ['appleMusic'], addToAppleMusic: true }),
    ).toBe(true)
  })
})

// A track of Music's whose ID is its path in these tests, so the locate stand-in is the identity.
const track = (path: string, grouping = 'Bases', modified = '1') => ({
  persistentId: path,
  grouping,
  modified,
})

function harness(over: Partial<GroupingFillDeps> = {}) {
  const files = new Map<string, string | null>([['/m/a.wav', '']])
  const deps: GroupingFillDeps = {
    enabled: () => true,
    musicRunning: vi.fn(async () => true),
    readMusic: vi.fn(async () => [track('/m/a.wav')]),
    locate: vi.fn(
      async (rows: { persistentId: string }[]) =>
        new Map(rows.map((r) => [r.persistentId, r.persistentId])),
    ),
    busy: () => false,
    writable: async () => true,
    readGrouping: vi.fn(async (path: string) => files.get(path) ?? null),
    write: vi.fn(async (path: string, grouping: string) => {
      files.set(path, grouping)
      return 'written' as const
    }),
    forget: vi.fn(),
    sync: vi.fn(),
    idle: async () => {},
    reachable: vi.fn(async () => true),
    stillAt: vi.fn(async () => true),
    recall: () => null,
    remember: vi.fn(),
    log: { info: vi.fn(), warn: vi.fn() },
    ...over,
  }
  return { deps, files, fill: createGroupingFill(deps) }
}

describe('a round of the fill', () => {
  it('writes the grouping and has the smart lists read the file again', async () => {
    const { deps, fill } = harness()
    expect(await fill.round()).toEqual(['/m/a.wav'])
    expect(deps.write).toHaveBeenCalledWith('/m/a.wav', 'Bases')
    expect(deps.forget).toHaveBeenCalledWith(['/m/a.wav'])
    expect(deps.sync).toHaveBeenCalledWith(['/m/a.wav'])
  })

  it('asks nothing of Music when the fill is off', async () => {
    const { deps, fill } = harness({ enabled: () => false })
    expect(await fill.round()).toEqual([])
    expect(deps.musicRunning).not.toHaveBeenCalled()
    expect(deps.readMusic).not.toHaveBeenCalled()
  })

  it('never reads while Music is closed, so nothing can open it', async () => {
    const { deps, fill } = harness({ musicRunning: vi.fn(async () => false) })
    expect(await fill.round()).toEqual([])
    expect(deps.readMusic).not.toHaveBeenCalled()
  })

  it('fills nothing when Music quit while it was asked', async () => {
    const running = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false)
    const { deps, fill } = harness({ musicRunning: running })
    expect(await fill.round()).toEqual([])
    expect(deps.write).not.toHaveBeenCalled()
  })

  it('leaves alone a file a deck holds or a conversion is writing', async () => {
    const { deps, fill } = harness({ busy: () => true })
    expect(await fill.round()).toEqual([])
    expect(deps.write).not.toHaveBeenCalled()
    expect(deps.sync).not.toHaveBeenCalled()
  })

  it('leaves alone a file a deck loaded after it was read', async () => {
    let held = false
    const { deps, fill } = harness({
      busy: () => held,
      readGrouping: async () => {
        held = true
        return ''
      },
    })
    expect(await fill.round()).toEqual([])
    expect(deps.write).not.toHaveBeenCalled()
  })

  it('reads a file with a grouping of its own no more', async () => {
    const { deps, files, fill } = harness()
    files.set('/m/a.wav', 'Peak')
    await fill.round()
    vi.mocked(deps.readGrouping).mockClear()
    await fill.round()
    expect(deps.readGrouping).not.toHaveBeenCalled()
  })

  it('tries again next round a file found busy at the last moment', async () => {
    const write = vi.fn().mockResolvedValueOnce('busy').mockResolvedValue('written')
    const { fill } = harness({ write })
    expect(await fill.round()).toEqual([])
    expect(await fill.round()).toEqual(['/m/a.wav'])
  })

  it('leaves alone a file whose format has no place for the grouping', async () => {
    const { deps, fill } = harness({ writable: async () => false })
    expect(await fill.round()).toEqual([])
    expect(deps.write).not.toHaveBeenCalled()
  })

  it('reads a file settled in an earlier round no more', async () => {
    const { deps, fill } = harness()
    await fill.round()
    vi.mocked(deps.readGrouping).mockClear()
    await fill.round()
    expect(deps.readGrouping).not.toHaveBeenCalled()
  })

  it('reads the file again when Music holds another grouping for it', async () => {
    const { deps, files, fill } = harness()
    files.set('/m/a.wav', 'Peak')
    await fill.round()
    vi.mocked(deps.readMusic).mockResolvedValue([track('/m/a.wav', 'Warm')])
    vi.mocked(deps.readGrouping).mockClear()
    await fill.round()
    expect(deps.readGrouping).toHaveBeenCalledWith('/m/a.wav')
    expect(deps.write).not.toHaveBeenCalled()
  })

  it('tries a file it could not reach again in a later round', async () => {
    const { deps, files, fill } = harness()
    files.set('/m/a.wav', null)
    expect(await fill.round()).toEqual([])
    files.set('/m/a.wav', '')
    expect(await fill.round()).toEqual(['/m/a.wav'])
    expect(deps.write).toHaveBeenCalledTimes(1)
  })

  // A file on a share that went away would be asked for on every round of the session.
  it('stops reading a file that could not be read twice', async () => {
    const { deps, files, fill } = harness()
    files.set('/m/a.wav', null)
    await fill.round()
    await fill.round()
    await fill.round()
    expect(deps.readGrouping).toHaveBeenCalledTimes(2)
  })

  it('skips the rest of a volume that is gone for the round, without holding it against its files', async () => {
    const rows = [track('/Volumes/NAS/a.wav'), track('/Volumes/NAS/b.wav'), track('/m/c.wav')]
    const { deps, fill } = harness({
      readMusic: async () => rows,
      readGrouping: vi.fn(async (path: string) => (path.startsWith('/Volumes/NAS/') ? null : '')),
      reachable: vi.fn(async () => false),
    })
    expect(await fill.round()).toEqual(['/m/c.wav'])
    expect(deps.readGrouping).toHaveBeenCalledTimes(2)
    expect(deps.reachable).toHaveBeenCalledWith('/Volumes/NAS')
    await fill.round()
    await fill.round()
    expect(vi.mocked(deps.readGrouping).mock.calls.map(([p]) => p)).toEqual([
      '/Volumes/NAS/a.wav',
      '/m/c.wav',
      '/Volumes/NAS/a.wav',
      '/Volumes/NAS/a.wav',
    ])
  })

  it('leaves a file that failed twice alone for the rest of the session', async () => {
    const write = vi.fn(async () => {
      throw new Error('EIO')
    })
    const { fill } = harness({ write })
    await fill.round()
    await fill.round()
    await fill.round()
    expect(write).toHaveBeenCalledTimes(2)
  })

  it('waits for the DJ to be idle before each file', async () => {
    const order: string[] = []
    const { fill } = harness({
      idle: async () => {
        order.push('idle')
      },
      readGrouping: async () => {
        order.push('read')
        return ''
      },
      write: async () => {
        order.push('write')
        return 'written'
      },
    })
    await fill.round()
    expect(order).toEqual(['idle', 'idle', 'read', 'idle', 'write'])
  })

  it('tells the smart lists in batches while a long round goes on', async () => {
    const rows = Array.from({ length: 12 }, (_, i) => track(`/m/${i}.wav`))
    const { deps, fill } = harness({
      readMusic: async () => rows,
      readGrouping: async () => '',
    })
    await fill.round()
    expect(vi.mocked(deps.sync).mock.calls.map(([paths]) => paths.length)).toEqual([10, 2])
    expect(vi.mocked(deps.forget).mock.calls.flatMap(([paths]) => paths)).toHaveLength(12)
  })

  // On a slow NAS reading every file before the first write left a long round with nothing to
  // show: each file is written as soon as its own read says it needs the grouping.
  it('writes a file before reading the next one', async () => {
    const order: string[] = []
    const { fill } = harness({
      readMusic: async () => [track('/m/a.wav'), track('/m/b.wav'), track('/m/c.wav')],
      readGrouping: async (path: string) => {
        order.push(`read ${path}`)
        return ''
      },
      write: async (path: string) => {
        order.push(`write ${path}`)
        return 'written'
      },
    })
    await fill.round()
    expect(order.indexOf('write /m/a.wav')).toBeLessThan(order.indexOf('read /m/c.wav'))
    expect(order).toEqual([
      'read /m/a.wav',
      'write /m/a.wav',
      'read /m/b.wav',
      'write /m/b.wav',
      'read /m/c.wav',
      'write /m/c.wav',
    ])
  })

  it('writes the first files before locating the rest of a large library', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => track(`/m/${i}.wav`))
    const order: string[] = []
    const { fill } = harness({
      readMusic: async () => rows,
      locate: async (some: { persistentId: string }[]) => {
        order.push('locate')
        return new Map(some.map((r) => [r.persistentId, r.persistentId]))
      },
      readGrouping: async () => '',
      write: async () => {
        order.push('write')
        return 'written'
      },
    })
    await fill.round()
    expect(order.indexOf('write')).toBeLessThan(order.lastIndexOf('locate'))
  })

  // Two entries in Music on one file disagreeing: still nothing written, decided from that
  // file's own rows.
  it('writes nothing into a file Music holds two groupings for', async () => {
    const { deps, fill } = harness({
      readMusic: async () => [
        track('/m/a.wav', 'Bases'),
        { ...track('/m/a.wav', 'Peak'), persistentId: 'P2' },
      ],
      locate: async () =>
        new Map([
          ['/m/a.wav', '/m/a.wav'],
          ['P2', '/m/a.wav'],
        ]),
    })
    expect(await fill.round()).toEqual([])
    expect(deps.write).not.toHaveBeenCalled()
  })

  // Resolving where a track's file is asks the NAS file by file, through the one read of Music's
  // library at a time the DJ's own reads also wait on: never in a burst, never ahead of them.
  it('locates the files a few at a time, each batch only once the DJ is idle', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => track(`/m/${i}.wav`))
    const order: string[] = []
    const { deps, fill } = harness({
      readMusic: async () => rows,
      idle: async () => {
        order.push('idle')
      },
      locate: vi.fn(async (some: { persistentId: string }[]) => {
        order.push(`locate ${some.length}`)
        return new Map(some.map((r) => [r.persistentId, r.persistentId]))
      }),
      readGrouping: async () => 'Peak',
    })
    await fill.round()
    expect(order.filter((e) => e.startsWith('locate'))).toEqual(['locate 25', 'locate 5'])
    expect(order[order.indexOf('locate 25') - 1]).toBe('idle')
    expect(order[order.indexOf('locate 5') - 1]).toBe('idle')
    expect(deps.locate).toHaveBeenCalledTimes(2)
  })

  it('locates nothing for a track the round leaves alone', async () => {
    const { deps, fill } = harness()
    await fill.round()
    vi.mocked(deps.locate).mockClear()
    await fill.round()
    expect(deps.locate).not.toHaveBeenCalled()
  })

  // A streamed track, or one whose file Music lost, has no file to resolve: asking again
  // each round would ask the NAS for nothing until Music changes the track.
  it('asks no more where the file is for a track that has none, until Music modifies it', async () => {
    const { deps, fill } = harness({ locate: vi.fn(async () => new Map<string, string>()) })
    await fill.round()
    await fill.round()
    expect(deps.locate).toHaveBeenCalledTimes(1)
    vi.mocked(deps.readMusic).mockResolvedValue([track('/m/a.wav', 'Bases', '2')])
    await fill.round()
    expect(deps.locate).toHaveBeenCalledTimes(2)
  })

  // Consolidate copies the files into Music's folder and leaves the originals: a file kept from
  // before can be one Music no longer plays, and is never written.
  it('writes nothing into a file Music no longer uses', async () => {
    const { deps, fill } = harness({ stillAt: vi.fn(async () => false) })
    expect(await fill.round()).toEqual([])
    expect(deps.write).not.toHaveBeenCalled()
    expect(deps.stillAt).toHaveBeenCalledWith('/m/a.wav', '/m/a.wav')
  })
})

// A round on a large library on a NAS runs for many minutes: the log says it started, each file
// it wrote, each write that failed and why, and what it found once it ends.
describe('what a round tells the log', () => {
  it('says how many tracks it will check when it starts', async () => {
    const { deps, fill } = harness({
      readMusic: async () => [track('/m/a.wav'), track('/m/b.wav'), track('/m/c.wav', ' ')],
    })
    await fill.round()
    expect(deps.log.info).toHaveBeenCalledWith(
      'grouping from Music: 2 tracks with a grouping, 2 to check',
    )
  })

  it('says nothing while the fill is off or Music is closed', async () => {
    const off = harness({ enabled: () => false })
    await off.fill.round()
    const closed = harness({ musicRunning: vi.fn(async () => false) })
    await closed.fill.round()
    expect(off.deps.log.info).not.toHaveBeenCalled()
    expect(closed.deps.log.info).not.toHaveBeenCalled()
  })

  it('names each file it writes', async () => {
    const { deps, fill } = harness()
    await fill.round()
    expect(deps.log.info).toHaveBeenCalledWith('grouping from Music written: /m/a.wav')
  })

  it('warns for each write that failed, with the reason', async () => {
    const { deps, fill } = harness({
      write: async () => {
        throw new Error('EIO')
      },
    })
    await fill.round()
    expect(deps.log.warn).toHaveBeenCalledWith(
      'grouping from Music not written: /m/a.wav: Error: EIO',
    )
  })

  it('counts what it found at the end of the round', async () => {
    const files = new Map<string, string | null>([
      ['/m/new.wav', ''],
      ['/m/own.wav', 'Peak'],
      ['/m/held.wav', ''],
      ['/m/gone.wav', null],
      ['/m/bad.wav', ''],
    ])
    const { deps, fill } = harness({
      readMusic: async () => [...files.keys()].map((p) => track(p)),
      readGrouping: async (path: string) => files.get(path) ?? null,
      busy: (path: string) => path === '/m/held.wav',
      write: async (path: string) => {
        if (path === '/m/bad.wav') throw new Error('EIO')
        return 'written'
      },
    })
    await fill.round()
    expect(deps.log.info).toHaveBeenLastCalledWith(
      'grouping from Music round ended: 1 written, 1 already had one, 1 unreachable, 1 busy, 1 failed',
    )
    expect(deps.log.info).not.toHaveBeenCalledWith(expect.stringContaining('/m/own.wav'))
  })
})

// Quitting between a write's rename and carrying the analyses over would analyse the track
// again next launch: the quit waits for the write in progress, and starts no other.
describe('stopping the fill for a quit', () => {
  it('tells a write in progress and waits for it, then writes no more', async () => {
    let finish = (): void => {}
    const write = vi.fn(
      () =>
        new Promise<'written'>((resolve) => {
          finish = () => resolve('written')
        }),
    )
    const { fill } = harness({
      readMusic: async () => [track('/m/a.wav'), track('/m/b.wav')],
      readGrouping: async () => '',
      write,
    })
    const round = fill.round()
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    expect(fill.pending()).toBe(true)

    let stopped = false
    const stop = fill.stop().then(() => {
      stopped = true
    })
    await Promise.resolve()
    expect(stopped).toBe(false)
    finish()
    await stop
    await round

    expect(fill.pending()).toBe(false)
    expect(write).toHaveBeenCalledTimes(1)
    expect(await fill.round()).toEqual([])
  })
})

// Thousands of reads from a NAS on every launch, for tracks already looked at.
describe('what a new session remembers', () => {
  const kept = () => {
    let text: string | null = null
    return {
      recall: () => text,
      remember: (next: string) => {
        text = next
      },
    }
  }

  it('reads no file looked at in an earlier session', async () => {
    const store = kept()
    await harness(store).fill.round()
    const { deps, fill } = harness(store)
    await fill.round()
    expect(deps.locate).not.toHaveBeenCalled()
    expect(deps.readGrouping).not.toHaveBeenCalled()
  })

  it('looks again at a track Music changed since', async () => {
    const store = kept()
    await harness(store).fill.round()
    const { deps, fill } = harness({
      ...store,
      readMusic: vi.fn(async () => [track('/m/a.wav', 'Bases', '2')]),
    })
    await fill.round()
    expect(deps.readGrouping).toHaveBeenCalledWith('/m/a.wav')
  })

  it('does not take a file it could not reach as looked at', async () => {
    const store = kept()
    await harness({ ...store, readGrouping: async () => null }).fill.round()
    const { fill } = harness(store)
    expect(await fill.round()).toEqual(['/m/a.wav'])
  })

  // Tagged in Surco since, the file has a place for the grouping and Music's date never moved.
  it('looks again at a file that had no place for a grouping', async () => {
    const store = kept()
    await harness({ ...store, writable: async () => false }).fill.round()
    const { fill } = harness(store)
    expect(await fill.round()).toEqual(['/m/a.wav'])
  })

  it('starts over when what it kept cannot be read', async () => {
    const { fill } = harness({ recall: () => '{broken' })
    expect(await fill.round()).toEqual(['/m/a.wav'])
  })

  it('still fills when the disk takes no note of it', async () => {
    const { fill } = harness({
      remember: () => {
        throw new Error('ENOSPC')
      },
    })
    expect(await fill.round()).toEqual(['/m/a.wav'])
  })
})
