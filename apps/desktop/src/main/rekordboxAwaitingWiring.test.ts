import { readFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAwaitingList, noteSettled, settledAdditions } from './rekordboxAwaiting'
import { openRekordboxDb } from './rekordboxDb'
import { ORGANISE_FIXTURE, writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'
import { createRekordboxQueue, type QueueApply } from './rekordboxQueue'
import type { AnalysisOp } from './rekordboxQueueOps'
import { watchRekordboxQueue } from './rekordboxQueueWatch'

const applied = (added?: { path: string; contentId: string }[]): QueueApply => ({
  status: 'applied',
  tracks: 1,
  changes: 0,
  notices: [],
  written: [],
  outcomes: [],
  ...(added && { added }),
})

describe('settledAdditions', () => {
  it('names the tracks a rekordbox write inserted, so the pill counts them', () => {
    expect(settledAdditions('rekordbox', applied([{ path: '/m/a.wav', contentId: '7' }]))).toEqual([
      { path: '/m/a.wav', contentId: '7' },
    ])
  })

  it('names nothing for another program, whose tracks rekordbox never analyses', () => {
    expect(settledAdditions('engine', applied([{ path: '/m/a.wav', contentId: '7' }]))).toEqual([])
  })

  it('names nothing when the write did not apply, because no row was inserted', () => {
    expect(settledAdditions('rekordbox', { status: 'refused', reason: 'cancelled' })).toEqual([])
    expect(settledAdditions('rekordbox', { status: 'empty' })).toEqual([])
    expect(settledAdditions('rekordbox', 'threw')).toEqual([])
  })

  it('names nothing when the write inserted no row', () => {
    expect(settledAdditions('rekordbox', applied())).toEqual([])
  })
})

describe('noteSettled', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('wakes the idle watch, so rekordbox closing after it analysed the tracks settles the pill in the same session', async () => {
    const waiting: { path: string; contentId: string }[] = []
    const running = [false, true, false]
    const onClosed = vi.fn()
    const watch = watchRekordboxQueue({
      queue: { isEmpty: () => true, apply: vi.fn() },
      collection: () => '/rekordbox/master.db',
      isRunning: async () => running.shift() ?? false,
      onApplied: vi.fn(),
      alwaysWatch: () => waiting.length > 0,
      onClosed,
    })
    watch.poke()
    noteSettled(
      'rekordbox',
      applied([{ path: '/m/a.wav', contentId: '7' }]),
      {
        add: (p) => waiting.push(...p),
        settle: async () => {},
        state: () => ({ tracks: waiting.length, withCues: 0, paths: [] }),
      },
      watch,
    )
    await vi.advanceTimersByTimeAsync(10000)
    expect(onClosed).toHaveBeenCalledTimes(1)
    watch.stop()
  })
})

describe('noteSettled after a write that moved waiting tracks', () => {
  const list = (tracks: number) => ({
    add: vi.fn(),
    settle: vi.fn(async () => {}),
    state: () => ({ tracks, withCues: 0, paths: [] }),
  })
  const watch = { poke: vi.fn() }
  const wrote = (over: { tracks: number; changes?: number }): QueueApply => ({
    status: 'applied',
    changes: 0,
    notices: [],
    written: [],
    outcomes: [],
    ...over,
  })

  // Surco repoints a moved, renamed or converted file in rekordbox itself, with rekordbox
  // closed: the collection reads, and the pill and Show tracks must agree on the new path now,
  // not at the next close of rekordbox.
  it('settles the waiting list when a rekordbox write changed tracks', () => {
    const waiting = list(1)
    noteSettled('rekordbox', wrote({ tracks: 1 }), waiting, watch)
    expect(waiting.settle).toHaveBeenCalledTimes(1)
    expect(waiting.settle).toHaveBeenCalledWith({ byIdOnly: true })
    const edited = list(1)
    noteSettled('rekordbox', wrote({ tracks: 0, changes: 1 }), edited, watch)
    expect(edited.settle).toHaveBeenCalledTimes(1)
  })

  it('does not read the collection when nothing waits, the write changed nothing, or it was not rekordbox', () => {
    for (const [program, result, tracks] of [
      ['rekordbox', wrote({ tracks: 1 }), 0],
      ['rekordbox', wrote({ tracks: 0, changes: 0 }), 1],
      ['engine', wrote({ tracks: 1 }), 1],
      ['rekordbox', { status: 'refused', reason: 'cancelled' }, 1],
      ['rekordbox', 'threw', 1],
    ] as const) {
      const waiting = list(tracks)
      noteSettled(program, result, waiting, watch)
      expect(waiting.settle).not.toHaveBeenCalled()
    }
  })
})

describe('noteSettled with a real waiting list', () => {
  // The settle a write starts reads the collection after the write's new tracks were added:
  // a settle that replaced the list with what it read before them would drop them.
  it('keeps both the track that waited and the one the write added', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-awaiting-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const real = createAwaitingList({
      store: { read: () => null, write: () => {}, setAside: () => {} },
      collection: () => path,
      provisional: () => [],
      key: async () => undefined,
      onChange: vi.fn(),
    })
    real.add([{ path: '/Volumes/NoSuchNAS/Music/Gowan.wav', contentId: '103' }])
    let settling: Promise<void> = Promise.resolve()
    const awaiting: Parameters<typeof noteSettled>[2] = {
      add: real.add,
      state: real.state,
      settle: (options) => (settling = real.settle(options)),
    }
    noteSettled(
      'rekordbox',
      applied([{ path: '/Volumes/NoSuchNAS/Music/Vacation.wav', contentId: '104' }]),
      awaiting,
      { poke: vi.fn() },
    )
    await settling
    expect(real.state().paths).toEqual([
      '/Volumes/NoSuchNAS/Music/Gowan.wav',
      '/Volumes/NoSuchNAS/Music/Vacation.wav',
    ])
  })
})

describe('noteSettled after Surco wrote its own analysis', () => {
  const DATA_PATH = '/PIONEER/USBANLZ/a1b/2c/ANLZ0000.DAT'

  // The track is analysed from that write on, so the pill must not keep counting it until
  // rekordbox is next opened and closed.
  it('stops counting a track as awaiting the moment its analysis is written', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-awaiting-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const real = createAwaitingList({
      store: { read: () => null, write: () => {}, setAside: () => {} },
      collection: () => path,
      provisional: () => [],
      key: async () => undefined,
      onChange: vi.fn(),
    })
    real.add([{ path: '/Volumes/NoSuchNAS/Music/Gowan.wav', contentId: '103' }])
    const analysis: AnalysisOp = {
      id: 'a',
      kind: 'analysis',
      contentId: '103',
      path: '/Volumes/NoSuchNAS/Music/Gowan.wav',
      label: 'Gowan',
      size: 1,
      mtimeMs: 1,
      bpm: 128,
      key: null,
      dir: '/own-analysis/abc',
    }
    const queue = createRekordboxQueue({
      store: { read: () => null, write: () => {}, setAside: () => {} },
      collection: () => path,
      applyBatch: async (_at, ops) => {
        const db = openRekordboxDb(path)
        db?.prepare(`UPDATE djmdContent SET AnalysisDataPath = ? WHERE ID = '103'`).run(DATA_PATH)
        db?.close()
        return {
          ok: true,
          wrote: true,
          outcomes: ops.map((o) => ({ id: o.id, applied: true, notices: [] })),
        }
      },
      repoint: async () => [],
      nodeStamps: async () => ({}),
      onChange: () => {},
    })
    queue.enqueue([analysis])
    const result = await queue.apply(async () => true)
    let settling: Promise<void> = Promise.resolve()
    noteSettled(
      'rekordbox',
      result,
      {
        add: real.add,
        state: real.state,
        settle: (options) => (settling = real.settle(options)),
      },
      { poke: vi.fn() },
    )
    await settling
    expect(real.state().tracks).toBe(0)
  })
})

describe('a settle that could not read the collection', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout'] }))
  afterEach(() => vi.useRealTimers())

  // rekordbox may still be writing master.db right after it quits, and without another try
  // the pill would keep the old count until rekordbox is opened and closed again.
  async function watched(running: boolean[]) {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-awaiting-')), 'master.db')
    const key = vi.fn(async () => undefined)
    let stored: string | null = null
    const awaiting = createAwaitingList({
      store: { read: () => stored, write: (t) => (stored = t), setAside: () => {} },
      collection: () => path,
      provisional: () => [],
      key,
      onChange: vi.fn(),
    })
    awaiting.add([
      { path: '/Volumes/NoSuchNAS/Music/Gowan.wav', contentId: '103' },
      { path: '/Volumes/NoSuchNAS/Music/Vacation.wav', contentId: '104' },
    ])
    const watch = watchRekordboxQueue({
      queue: { isEmpty: () => true, apply: vi.fn() },
      collection: () => path,
      isRunning: async () => running.shift() ?? false,
      onApplied: vi.fn(),
      alwaysWatch: () => awaiting.state().tracks > 0,
      onClosed: () => void awaiting.settle(),
      onStillClosed: () => void awaiting.retry(),
    })
    const tick = async () => {
      await vi.advanceTimersByTimeAsync(5000)
      await vi.waitFor(() => undefined)
    }
    const readable = () =>
      writeRekordboxPlaylistFixture(path, {
        ...ORGANISE_FIXTURE,
        content: ORGANISE_FIXTURE.content.map((c) =>
          c.ID === '103' ? { ...c, AnalysisDataPath: '/PIONEER/USBANLZ/1/a/ANLZ0000.DAT' } : c,
        ),
      })
    return { awaiting, watch, key, tick, readable }
  }

  it('tries again on the next tick while rekordbox stays closed, and stops once it read', async () => {
    const { awaiting, watch, key, tick, readable } = await watched([true, false])
    watch.poke()
    await tick()
    expect(key).toHaveBeenCalledTimes(1)
    expect(awaiting.state().tracks).toBe(2)
    readable()
    await tick()
    expect(key).toHaveBeenCalledTimes(2)
    expect(awaiting.state().tracks).toBe(1)
    await tick()
    await tick()
    expect(key).toHaveBeenCalledTimes(2)
    watch.stop()
  })

  it('does not try while rekordbox is open again, and reads at its next close', async () => {
    const { awaiting, watch, key, tick, readable } = await watched([true, false, true, true, false])
    watch.poke()
    await tick()
    expect(key).toHaveBeenCalledTimes(1)
    readable()
    await tick()
    await tick()
    expect(key).toHaveBeenCalledTimes(1)
    expect(awaiting.state().tracks).toBe(2)
    await tick()
    expect(key).toHaveBeenCalledTimes(2)
    expect(awaiting.state().tracks).toBe(1)
    watch.stop()
  })
})

describe('the awaiting list in the main process', () => {
  const source = readFileSync(join(__dirname, 'index.ts'), 'utf-8')

  it('notes the additions of every settled queue write, after the verification took the result', () => {
    expect(source).toMatch(
      /queueChecks\.settled\(program, result\)\s+const done = appliedPart\(result\)(?:\s+[/]{2}[^\n]*)*\s+noteSettled\(program, done, awaiting, rekordboxQueueWatch\)/,
    )
  })

  it('settles the list when rekordbox closes, so analysed tracks leave the pill', () => {
    expect(source).toMatch(
      /onClosed: \(\) => \{[\s\S]*?adjustProvisionalCues\(\)\s+void awaiting\.settle\(\)/,
    )
  })

  it('settles at launch only when rekordbox is not running, because the read would meet an open collection', () => {
    expect(source).toMatch(
      /const closed = !\(await DJ_PROCESSES\.rekordbox\.isRunning\(\)\)[^}]*?if \(closed\) void awaiting\.settle\(\)/,
    )
  })

  it('keeps watching rekordbox while tracks wait, so the close is seen with an empty queue', () => {
    expect(source).toMatch(/alwaysWatch: \(\) =>[^}]*?awaiting\.state\(\)\.tracks > 0/)
  })

  // A restored copy may no longer hold the tracks that were waiting, as after Deshacer of a
  // transfer: rekordbox is closed then, so nothing else would read them again.
  it('settles the list once a rekordbox copy is restored', () => {
    expect(source).toMatch(
      /rekordbox: \{\s+collectionPath: \(\) => rekordboxCollectionPath\(\) \|\| null,[\s\S]*?onRestored: \(\) => \{\s+void awaiting\.settle\(\)[\s\S]*?\},\s+\},\s+traktor:/,
    )
  })

  it('tries a failed settle again while rekordbox stays closed', () => {
    expect(source).toMatch(/onStillClosed: \(\) => void awaiting\.retry\(\)/)
  })

  it('answers the window and tells it again when the provisional cues change', () => {
    expect(source).toMatch(/ipcMain\.handle\('dj:rekordboxAwaiting', \(\) => awaiting\.state\(\)\)/)
    expect(source).toMatch(/\(\) => \{\s+rekordboxQueueWatch\.poke\(\)\s+tellAwaiting\(\)\s+\},/)
    expect(source).toMatch(/unsaved: \(\) => unsavedCueTracks,\s+\}\)\s+tellAwaiting\(\)/)
  })

  it('tells the window about a provisional change through the list, which skips a state already shown', () => {
    expect(source).toMatch(/function tellAwaiting\(\): void \{\s+awaiting\.tell\(\)\s+\}/)
  })
})
