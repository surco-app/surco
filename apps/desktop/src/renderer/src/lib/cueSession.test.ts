// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { reduceDraft, startDraft } from '../../../shared/cueDraft'
import {
  autoMarkOf,
  autoMarks,
  draftsToSave,
  forgetAutoMark,
  forgetDraft,
  forgetDrafts,
  keepAutoMark,
  keepCueSaveRefused,
  keepDraft,
  keepDrafts,
  keepPlayhead,
  keepSavingAll,
  keptDraft,
  keptPlayhead,
  resetCueSession,
  subscribeCueDrafts,
  unsavedCueTracks,
  useCueSaveRefused,
  useCueSessionFor,
  useSavingAll,
} from './cueSession'

const TARGET = { path: '/m/g.wav', label: 'Gowan', fingerprint: 'f0' }

afterEach(resetCueSession)

describe('cue session', () => {
  // Reset for another collection, an editor still showing Save all as busy would keep its
  // saves off for good.
  it('tells the editors that Save all is no longer running once the session is reset', () => {
    const { result } = renderHook(() => useSavingAll())
    act(() => keepSavingAll(true))
    expect(result.current).toBe(true)
    act(() => resetCueSession())
    expect(result.current).toBe(false)
  })

  // Discarded, the cues the program turned down are gone, and a draft started afresh was never
  // sent: telling it as refused would send the DJ looking for a failure that is not there.
  it('stops telling a refused save once its draft is discarded or saved', () => {
    const draft = startDraft([{ ms: 1000, kind: 1, color: 22 }], 'mine')
    keepDraft('103', 'k', draft, TARGET)
    keepDraft('104', 'k', draft, TARGET)
    keepCueSaveRefused('103')
    keepCueSaveRefused('104')
    const { result, rerender } = renderHook(({ id }) => useCueSaveRefused(id), {
      initialProps: { id: '103' },
    })
    expect(result.current).toBe(true)
    forgetDraft('103')
    rerender({ id: '103' })
    expect(result.current).toBe(false)
    keepDraft('103', 'k', draft, TARGET)
    rerender({ id: '103' })
    expect(result.current).toBe(false)
    rerender({ id: '104' })
    expect(result.current).toBe(true)
    forgetDrafts(['104'])
    rerender({ id: '104' })
    expect(result.current).toBe(false)
  })

  it('gives back the draft kept for the same track and read, and none for another', () => {
    const draft = startDraft([{ ms: 1000, kind: 1, color: 22 }], 'mine')
    keepDraft('103', '103|f0|null', draft, TARGET)
    expect(keptDraft('103', '103|f0|null')).toBe(draft)
    expect(keptDraft('104', '104|f0|null')).toBeUndefined()
  })

  it('never gives back a draft built on another read or another queued save, so cues changed in rekordbox are never overwritten', () => {
    keepDraft('103', '103|f0|null', startDraft([], 'mine'), TARGET)
    expect(keptDraft('103', '103|f1|null')).toBeUndefined()
    expect(keptDraft('103', '103|f0|{"wanted":[],"fingerprint":"f0"}')).toBeUndefined()
  })

  it('keeps the draft of every track apart, so opening another track never drops the first', () => {
    const first = startDraft([], 'mine')
    const second = startDraft([], 'mine')
    keepDraft('103', '103|f0|null', first, TARGET)
    keepDraft('104', '104|f0|null', second, TARGET)
    expect(keptDraft('103', '103|f0|null')).toBe(first)
    expect(keptDraft('104', '104|f0|null')).toBe(second)
  })

  it('forgets only the draft of the track that is saved or discarded', () => {
    keepDraft('103', '103|f0|null', startDraft([], 'mine'), TARGET)
    keepDraft('104', '104|f0|null', startDraft([], 'mine'), TARGET)
    forgetDraft('103')
    expect(keptDraft('103', '103|f0|null')).toBeUndefined()
    expect(keptDraft('104', '104|f0|null')).toBeDefined()
  })

  it('names the tracks with an unsaved draft and calls back only when that list changes, so the list does not repaint on every edit', () => {
    const listener = vi.fn<() => void>()
    const stop = subscribeCueDrafts(listener)
    keepDraft('103', '103|f0|null', startDraft([], 'mine'), TARGET)
    keepDraft('103', '103|f0|null', startDraft([], 'mine'), TARGET)
    keepDraft('104', '104|f0|null', startDraft([], 'mine'), TARGET)
    expect([...unsavedCueTracks()]).toEqual(['103', '104'])
    expect(listener).toHaveBeenCalledTimes(2)
    forgetDraft('103')
    forgetDraft('103')
    expect([...unsavedCueTracks()]).toEqual(['104'])
    expect(listener).toHaveBeenCalledTimes(3)
    stop()
  })

  it('tells the listeners about a moved grid once it settles, not on every step of a drag, so the app does not repaint, recount the list and message main at mouse-move rate', () => {
    vi.useFakeTimers()
    try {
      const grid = { bpm: 150, anchorMs: 46 }
      const draft = startDraft([], 'mine', [], grid, 'g0')
      keepDraft('103', '103|f0|null', draft, TARGET)
      const unsaved = unsavedCueTracks()
      const listener = vi.fn<() => void>()
      const stop = subscribeCueDrafts(listener)
      for (let anchorMs = 47; anchorMs <= 66; anchorMs++) {
        keepDraft('103', '103|f0|null', { ...draft, grid: { bpm: 150, anchorMs } }, TARGET)
        vi.advanceTimersByTime(16)
      }
      expect(listener).not.toHaveBeenCalled()
      expect(unsavedCueTracks()).toBe(unsaved)
      expect(keptDraft('103', '103|f0|null')?.grid).toEqual({ bpm: 150, anchorMs: 66 })
      vi.advanceTimersByTime(250)
      expect(listener).toHaveBeenCalledTimes(1)
      stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('tells at once about a new unsaved track even while a moved grid waits to settle', () => {
    vi.useFakeTimers()
    try {
      const draft = startDraft([], 'mine', [], { bpm: 150, anchorMs: 46 }, 'g0')
      keepDraft('103', '103|f0|null', draft, TARGET)
      const listener = vi.fn<() => void>()
      const stop = subscribeCueDrafts(listener)
      keepDraft('103', '103|f0|null', { ...draft, grid: { bpm: 150, anchorMs: 47 } }, TARGET)
      keepDraft('104', '104|f0|null', draft, TARGET)
      expect(listener).toHaveBeenCalledTimes(1)
      expect([...unsavedCueTracks()]).toEqual(['103', '104'])
      vi.advanceTimersByTime(250)
      expect(listener).toHaveBeenCalledTimes(1)
      stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('notifies once for a whole batch of drafts and marks them all unsaved, so a big clear does not repaint the app once per track', () => {
    const listener = vi.fn<() => void>()
    const stop = subscribeCueDrafts(listener)
    const ids = ['103', '104', '105', '106']
    keepDrafts(
      ids.map((contentId) => ({
        contentId,
        draftKey: `${contentId}|f0|null`,
        value: startDraft([], 'mine'),
        target: TARGET,
        base: null,
      })),
    )
    expect([...unsavedCueTracks()]).toEqual(ids)
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
  })

  it('does not notify for an empty batch of drafts', () => {
    const listener = vi.fn<() => void>()
    const stop = subscribeCueDrafts(listener)
    keepDrafts([])
    expect(listener).not.toHaveBeenCalled()
    stop()
  })

  it('forgets a whole batch of drafts with one notification, so discarding a big clear does not repaint the app once per track', () => {
    for (const id of ['103', '104', '105'])
      keepDraft(id, `${id}|f0|null`, startDraft([], 'mine'), TARGET)
    const listener = vi.fn<() => void>()
    const stop = subscribeCueDrafts(listener)
    forgetDrafts(['103', '104'])
    expect([...unsavedCueTracks()]).toEqual(['105'])
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
  })

  it('does not notify when the drafts to forget were never kept', () => {
    const listener = vi.fn<() => void>()
    const stop = subscribeCueDrafts(listener)
    forgetDrafts(['103', '104'])
    expect(listener).not.toHaveBeenCalled()
    stop()
  })

  it('keeps the playhead of every track and starts a track never opened at 0', () => {
    keepPlayhead('103', 64000)
    keepPlayhead('104', 32000)
    expect(keptPlayhead('103')).toBe(64000)
    expect(keptPlayhead('104')).toBe(32000)
    expect(keptPlayhead('105')).toBe(0)
  })

  it('keeps what Auto marcar found for each track apart, so a whole playlist can be reviewed one track at a time', () => {
    keepAutoMark('103', {
      kind: 'proposed',
      proposals: [128000, 256000].map((ms) => ({ ms, sure: true, quietBars: 8 })),
    })
    keepAutoMark('104', { kind: 'unanalysed' })
    expect(autoMarkOf('103')).toEqual({
      kind: 'proposed',
      proposals: [128000, 256000].map((ms) => ({ ms, sure: true, quietBars: 8 })),
    })
    expect(autoMarkOf('104')).toEqual({ kind: 'unanalysed' })
    expect(autoMarkOf('105')).toBeUndefined()
    forgetAutoMark('103')
    expect(autoMarkOf('103')).toBeUndefined()
    expect(autoMarks().get('104')).toEqual({ kind: 'unanalysed' })
  })

  it('never counts pending proposals as unsaved, so quitting with nothing accepted does not ask', () => {
    keepAutoMark('103', {
      kind: 'proposed',
      proposals: [128000].map((ms) => ({ ms, sure: true, quietBars: 8 })),
    })
    expect([...unsavedCueTracks()]).toEqual([])
  })

  it('calls back only when a track’s proposals really change, so the list does not repaint for the same result', () => {
    const listener = vi.fn<() => void>()
    const stop = subscribeCueDrafts(listener)
    keepAutoMark('103', {
      kind: 'proposed',
      proposals: [128000].map((ms) => ({ ms, sure: true, quietBars: 8 })),
    })
    keepAutoMark('103', {
      kind: 'proposed',
      proposals: [128000].map((ms) => ({ ms, sure: true, quietBars: 8 })),
    })
    forgetAutoMark('104')
    expect(listener).toHaveBeenCalledTimes(1)
    keepAutoMark('103', {
      kind: 'proposed',
      proposals: [].map((ms) => ({ ms, sure: true, quietBars: 8 })),
    })
    expect(listener).toHaveBeenCalledTimes(2)
    stop()
  })

  it('drops the proposals with the rest of the session', () => {
    keepAutoMark('103', { kind: 'none' })
    resetCueSession()
    expect(autoMarkOf('103')).toBeUndefined()
  })

  it('lists every unsaved draft as the save rekordbox needs, so several tracks are saved in one go', () => {
    keepDraft(
      '103',
      '103|f0|null',
      startDraft([{ ms: 1000, kind: 0, color: null }], 'mine'),
      TARGET,
    )
    keepDraft('104', '104|f1|null', startDraft([], 'mine'), {
      path: '/m/h.wav',
      label: 'Other',
      fingerprint: 'f1',
    })
    keepAutoMark('105', {
      kind: 'proposed',
      proposals: [128000].map((ms) => ({ ms, sure: true, quietBars: 8 })),
    })
    expect(draftsToSave()).toEqual([
      {
        contentId: '103',
        path: '/m/g.wav',
        label: 'Gowan',
        fingerprint: 'f0',
        wanted: [{ ms: 1000, kind: 0, color: null }],
      },
      { contentId: '104', path: '/m/h.wav', label: 'Other', fingerprint: 'f1', wanted: [] },
    ])
  })

  it('starts the session over when the rekordbox collection changes, so a draft or proposal is never saved onto another collection’s track with the same id', () => {
    const { rerender } = renderHook(({ at }) => useCueSessionFor(at), {
      initialProps: { at: '/a/master.db' as string | undefined },
    })
    keepDraft('103', '103|f0|null', startDraft([], 'mine'), TARGET)
    keepAutoMark('104', {
      kind: 'proposed',
      proposals: [128000].map((ms) => ({ ms, sure: true, quietBars: 8 })),
    })
    rerender({ at: '/a/master.db' })
    expect([...unsavedCueTracks()]).toEqual(['103'])
    rerender({ at: '/b/master.db' })
    expect([...unsavedCueTracks()]).toEqual([])
    expect(autoMarkOf('104')).toBeUndefined()
  })

  it('keeps the session while the settings are still loading, since no collection was left', () => {
    const { rerender } = renderHook(({ at }) => useCueSessionFor(at), {
      initialProps: { at: undefined as string | undefined },
    })
    keepDraft('103', '103|f0|null', startDraft([], 'mine'), TARGET)
    rerender({ at: '/a/master.db' })
    expect([...unsavedCueTracks()]).toEqual(['103'])
  })

  it('sends the edited grid only with the track whose grid moved, when saving every track at once', () => {
    const grid = { bpm: 150, anchorMs: 46 }
    const ctx = { beats: [], snapTo: [], strong: [], phrases: [], flows: [] }
    const moved = reduceDraft(
      startDraft([], 'mine', [], grid, 'g0'),
      { type: 'set-grid', grid: { bpm: 150, anchorMs: 6 } },
      ctx,
    )
    keepDraft('103', '103|f0|null', moved, TARGET)
    keepDraft(
      '104',
      '104|f1|null',
      startDraft([{ ms: 1000, kind: 0, color: null }], 'mine', [], grid, 'g1'),
      {
        path: '/m/h.wav',
        label: 'Other',
        fingerprint: 'f1',
      },
    )
    const [first, second] = draftsToSave()
    expect(first).toMatchObject({ grid: { bpm: 150, anchorMs: 6 }, gridFingerprint: 'g0' })
    expect(second.grid).toBeUndefined()
    expect(second.gridFingerprint).toBeUndefined()
  })
})
