import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { settledAdditions } from './rekordboxAwaiting'
import type { QueueApply } from './rekordboxQueue'

const applied = (added?: string[]): QueueApply => ({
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
    expect(settledAdditions('rekordbox', applied(['/m/a.wav']))).toEqual(['/m/a.wav'])
  })

  it('names nothing for another program, whose tracks rekordbox never analyses', () => {
    expect(settledAdditions('engine', applied(['/m/a.wav']))).toEqual([])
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

describe('the awaiting list in the main process', () => {
  const source = readFileSync(join(__dirname, 'index.ts'), 'utf-8')

  it('notes the additions of every settled queue write, after the verification took the result', () => {
    expect(source).toMatch(
      /queueChecks\.settled\(program, result\)(?:\s+[/]{2}[^\n]*)*\s+const added = settledAdditions\(program, result\)\s+if \(added\.length > 0\) awaiting\.add\(added\)/,
    )
  })

  it('settles the list when rekordbox closes, so analysed tracks leave the pill', () => {
    expect(source).toMatch(
      /onClosed: \(\) => \{[\s\S]*?adjustProvisionalCues\(\)\s+awaiting\.settle\(\)/,
    )
  })

  it('settles at launch only when rekordbox is not running, because the read would meet an open collection', () => {
    expect(source).toMatch(
      /const closed = !\(await DJ_PROCESSES\.rekordbox\.isRunning\(\)\)[^}]*?if \(closed\) awaiting\.settle\(\)/,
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
})
