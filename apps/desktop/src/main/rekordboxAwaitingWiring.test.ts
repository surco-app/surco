import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noteSettled, settledAdditions } from './rekordboxAwaiting'
import type { QueueApply } from './rekordboxQueue'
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
      { add: (p) => waiting.push(...p) },
      watch,
    )
    await vi.advanceTimersByTimeAsync(10000)
    expect(onClosed).toHaveBeenCalledTimes(1)
    watch.stop()
  })
})

describe('the awaiting list in the main process', () => {
  const source = readFileSync(join(__dirname, 'index.ts'), 'utf-8')

  it('notes the additions of every settled queue write, after the verification took the result', () => {
    expect(source).toMatch(
      /queueChecks\.settled\(program, result\)(?:\s+[/]{2}[^\n]*)*\s+noteSettled\(program, result, awaiting, rekordboxQueueWatch\)/,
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

  it('answers the window and tells it again when the provisional cues change', () => {
    expect(source).toMatch(/ipcMain\.handle\('dj:rekordboxAwaiting', \(\) => awaiting\.state\(\)\)/)
    expect(source).toMatch(/\(\) => \{\s+rekordboxQueueWatch\.poke\(\)\s+tellAwaiting\(\)\s+\},/)
    expect(source).toMatch(/unsaved: \(\) => unsavedCueTracks,\s+\}\)\s+tellAwaiting\(\)/)
  })

  it('tells the window about a provisional change through the list, which skips a state already shown', () => {
    expect(source).toMatch(/function tellAwaiting\(\): void \{\s+awaiting\.tell\(\)\s+\}/)
  })
})
