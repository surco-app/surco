import { describe, expect, it, vi } from 'vitest'
import { SMART_ADDED_FIELD, type SmartListRules } from '../shared/smartList'
import { createDayWatch } from './smartListDays'

const lately: SmartListRules = {
  match: 'all',
  rules: [{ field: SMART_ADDED_FIELD, op: 'inLast', value: '30' }],
}
const fixed: SmartListRules = {
  match: 'all',
  rules: [{ field: SMART_ADDED_FIELD, op: 'since', value: '2026-12-01' }],
}

// Surco is left open for days: nothing else would ask for a pass, and the playlists would keep
// tracks no longer recent.
describe('createDayWatch', () => {
  const watching = (lists: SmartListRules[]) => {
    let now = new Date(2026, 11, 30, 23, 50)
    const sync = vi.fn()
    const check = createDayWatch({ now: () => now, lists: () => lists, sync })
    return { sync, check, at: (date: Date) => (now = date) }
  }

  it('syncs once on each new day, and not within one', () => {
    const { sync, check, at } = watching([fixed, lately])
    check()
    expect(sync).not.toHaveBeenCalled()
    at(new Date(2026, 11, 31, 0, 5))
    check()
    check()
    expect(sync).toHaveBeenCalledTimes(1)
  })

  it('leaves the programs alone when no list changes with the days', () => {
    const { sync, check, at } = watching([fixed])
    at(new Date(2027, 0, 5))
    check()
    expect(sync).not.toHaveBeenCalled()
  })
})
