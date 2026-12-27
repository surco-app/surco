import { describe, expect, it, vi } from 'vitest'
import type { TasteTrack } from '../shared/autoCue'
import type { CueProfile } from '../shared/cueProfile'
import type { CueRefusals } from './cueRefusals'
import type { CueTaste } from './cueTaste'
import { registerCueTasteIpc } from './cueTasteIpc'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn),
  },
}))

const PROFILE = { learnedAt: '2026-10-28T10:00:00.000Z' } as CueProfile

function taste(): CueTaste {
  return {
    profile: () => PROFILE,
    edits: () => ({ count: 3, sinceLearn: 2, corrected: 0 }),
    record: vi.fn(),
    learn: vi.fn(async () => PROFILE),
    refresh: vi.fn(),
    flush: vi.fn(),
    forget: vi.fn(),
  }
}

function refusals(): CueRefusals {
  return {
    refusals: vi.fn(() => [REFUSAL]),
    refuse: vi.fn(),
    forgetRefusals: vi.fn(),
  }
}

const REFUSAL = { track: 'k@400', ms: 128000 }

const track: TasteTrack = { key: '103', candidates: [{ bar: 8, features: [1] }], drops: [8] }

describe('registerCueTasteIpc', () => {
  it('answers the profile with the edits and the marked rekordbox tracks it could learn from', async () => {
    registerCueTasteIpc({
      taste: taste(),
      marked: () => 1576,
      learnFromEdits: () => true,
      refusals: refusals(),
    })
    expect(await handlers.get('cues:profile')?.({})).toEqual({
      profile: PROFILE,
      edits: { count: 3, sinceLearn: 2, corrected: 0 },
      marked: 1576,
    })
  })

  it('learns when asked', async () => {
    const t = taste()
    registerCueTasteIpc({
      taste: t,
      marked: () => 0,
      learnFromEdits: () => true,
      refusals: refusals(),
    })
    expect(await handlers.get('cues:learn')?.({})).toBe(PROFILE)
    expect(t.learn).toHaveBeenCalled()
  })

  it('records an edit and lets it start a learning only while the DJ allows learning from edits', () => {
    const t = taste()
    let allowed = true
    registerCueTasteIpc({
      taste: t,
      marked: () => 0,
      learnFromEdits: () => allowed,
      refusals: refusals(),
    })
    handlers.get('cues:recordEdit')?.({}, track)
    allowed = false
    handlers.get('cues:recordEdit')?.({}, track)
    expect(vi.mocked(t.record).mock.calls).toEqual([
      [track, true],
      [track, false],
    ])
  })

  it('reads, remembers and forgets the suggestions the DJ removed with their cross', () => {
    const rs = refusals()
    registerCueTasteIpc({
      taste: taste(),
      marked: () => 0,
      learnFromEdits: () => true,
      refusals: rs,
    })
    expect(handlers.get('cues:refusals')?.({})).toEqual([REFUSAL])
    handlers.get('cues:refuse')?.({}, REFUSAL)
    handlers.get('cues:forgetRefusals')?.({}, [REFUSAL])
    expect(rs.refuse).toHaveBeenCalledWith(REFUSAL)
    expect(rs.forgetRefusals).toHaveBeenCalledWith([REFUSAL])
  })

  // What reaches main from the window is not trusted to be what the types say: a bad entry
  // would sit in the file and match no track, or throw on the next read.
  it('ignores a refusal that names no track or no time, without throwing', () => {
    const rs = refusals()
    registerCueTasteIpc({
      taste: taste(),
      marked: () => 0,
      learnFromEdits: () => true,
      refusals: rs,
    })
    for (const bad of [
      null,
      'k@400',
      { track: '', ms: 1 },
      { track: 'k@400', ms: Number.NaN },
      { track: 1, ms: 1 },
    ])
      expect(() => handlers.get('cues:refuse')?.({}, bad)).not.toThrow()
    expect(rs.refuse).not.toHaveBeenCalled()
    expect(() => handlers.get('cues:forgetRefusals')?.({}, 'k@400')).not.toThrow()
    handlers.get('cues:forgetRefusals')?.({}, [REFUSAL, { track: 'k@400' }, null])
    expect(vi.mocked(rs.forgetRefusals).mock.calls).toEqual([[[]], [[REFUSAL]]])
  })

  it('forgets the lesson of a track the DJ saved without drops', () => {
    const t = taste()
    registerCueTasteIpc({
      taste: t,
      marked: () => 0,
      learnFromEdits: () => true,
      refusals: refusals(),
    })
    handlers.get('cues:forgetEdit')?.({}, 'lesson')
    expect(t.forget).toHaveBeenCalledWith('lesson')
  })
})
