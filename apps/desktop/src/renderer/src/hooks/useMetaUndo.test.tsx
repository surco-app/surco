// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../../../shared/metadata'
import type { TrackMetadata } from '../../../shared/types'
import { clearActionUndo, nextStepAt, pushActionUndo, queueUndo } from '../lib/actionUndo'
import { trackSignature } from '../lib/dirty'
import type { TrackItem } from '../types'
import {
  type FileStep,
  type FilesUndone,
  MAX_META_UNDO,
  type OrderStep,
  type OrderUndone,
  type TagStep,
  useMetaUndo,
} from './useMetaUndo'

function track(
  id: string,
  meta: Partial<TrackMetadata> = {},
  extra: Partial<TrackItem> = {},
): TrackItem {
  return {
    id,
    inputPath: `/${id}.wav`,
    fileName: id,
    listLabel: meta.title ?? id,
    query: '',
    status: 'idle',
    meta: { ...emptyMetadata(), ...meta },
    ...extra,
  }
}

// A harness owning the tracks state the way App does, so record/undo run against the
// same setTracks contract the real hook receives.
function setup(initial: TrackItem[], matchFlips: Parameters<typeof useMetaUndo>[2] = {}) {
  return renderHook(() => {
    const [tracks, setTracks] = useState(initial)
    const tracksRef = useRef(tracks)
    tracksRef.current = tracks
    const undo = useMetaUndo(tracksRef, setTracks, matchFlips)
    return { tracks, setTracks, ...undo }
  })
}

afterEach(clearActionUndo)

const orderStep = (answer: OrderUndone = 'done', playlistId = 'p') =>
  ({
    playlistId,
    undo: vi.fn(async () => answer),
    redo: vi.fn(async () => answer),
  }) satisfies OrderStep

describe('useMetaUndo with playlist orders', () => {
  const retitled = (result: ReturnType<typeof setup>['result'], title: string) =>
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) => prev.map((t) => ({ ...t, meta: { ...t.meta, title } })))
    })
  const press = (run: () => number | undefined) =>
    act(async () => {
      run()
    })

  // ⌘Z means what the DJ did last, a move or a tag edit, whichever it was.
  it('takes back moves and tag edits newest first, and redoes them the other way', async () => {
    const { result } = setup([track('a', { title: 'One' })])
    retitled(result, 'Two')
    const move = orderStep()
    act(() => result.current.recordOrder(move))
    retitled(result, 'Three')
    await press(() => result.current.undo())
    expect(result.current.tracks[0].meta.title).toBe('Two')
    expect(move.undo).not.toHaveBeenCalled()
    await press(() => result.current.undo())
    expect(move.undo).toHaveBeenCalledOnce()
    await press(() => result.current.undo())
    expect(result.current.tracks[0].meta.title).toBe('One')
    await press(() => result.current.redo())
    await press(() => result.current.redo())
    expect(move.redo).toHaveBeenCalledOnce()
    await press(() => result.current.redo())
    expect(result.current.tracks[0].meta.title).toBe('Three')
  })

  // The Undo of a tag notice names a tag edit, so it must not move a track instead.
  it('leaves the moves alone when the step of a tag notice is taken back', async () => {
    const { result } = setup([track('a', { title: 'One' })])
    let tag: TagStep | undefined
    act(() => {
      tag = result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Two' } })),
      )
    })
    const move = orderStep()
    act(() => result.current.recordOrder(move))
    await press(() => tag?.undo())
    expect(result.current.tracks[0].meta.title).toBe('One')
    expect(move.undo).not.toHaveBeenCalled()
  })

  it('keeps a move whose write was called off, to be undone later', async () => {
    const { result } = setup([])
    const move = orderStep('kept')
    act(() => result.current.recordOrder(move))
    await press(() => result.current.undo())
    await press(() => result.current.undo())
    expect(move.undo).toHaveBeenCalledTimes(2)
  })

  // Every older move of that playlist would be refused too, one ⌘Z after another.
  it('forgets the moves of a playlist changed since, and only those', async () => {
    const { result } = setup([])
    const other = orderStep('done', 'other')
    const old = orderStep()
    act(() => {
      result.current.recordOrder(other)
      result.current.recordOrder(old)
      result.current.recordOrder(orderStep('gone'))
    })
    await press(() => result.current.undo())
    await press(() => result.current.undo())
    expect(old.undo).not.toHaveBeenCalled()
    expect(other.undo).toHaveBeenCalledOnce()
  })

  // ⌘Z compares it with the removals and the playlists of the other pile.
  it('has its own time, so it does not go before something done after it', async () => {
    const { result } = setup([])
    const move = orderStep()
    act(() => result.current.recordOrder(move))
    const removedAt = nextStepAt()
    await press(() => result.current.undo(removedAt))
    expect(move.undo).not.toHaveBeenCalled()
    await press(() => result.current.undo())
    expect(move.undo).toHaveBeenCalledOnce()
  })

  // An edit called off brings back the redo it had emptied, and a move may have changed piles
  // meanwhile: on both, a ⌘Z and a ⇧⌘Z would each write it once more.
  describe('with an edit called off while a move is being written', () => {
    const slow = (which: 'undo' | 'redo') => {
      let done: (answer: OrderUndone) => void = () => {}
      const move = {
        ...orderStep(),
        [which]: vi.fn(() => new Promise<OrderUndone>((resolve) => (done = resolve))),
      }
      return { move, answer: () => act(async () => done('done')) }
    }
    const edited = (result: ReturnType<typeof setup>['result']) =>
      act(() => {
        result.current.record(result.current.tracks, { group: 'g' })
        result.current.setTracks((prev) =>
          prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Two' } })),
        )
      })
    const calledOff = (result: ReturnType<typeof setup>['result']) =>
      act(() => void result.current.revert('g'))

    it('keeps a redone move to be undone, and only that', async () => {
      const { result } = setup([track('a', { title: 'One' })])
      const { move, answer } = slow('redo')
      act(() => result.current.recordOrder(move))
      await press(() => result.current.undo())
      await press(() => result.current.redo())
      edited(result)
      await answer()
      calledOff(result)
      expect([result.current.canUndo(), result.current.canRedo()]).toEqual([true, false])
    })

    it('keeps an undone move to be redone, over what was undone before it', async () => {
      const { result } = setup([track('a', { title: 'One' })])
      const { move, answer } = slow('undo')
      const newer = orderStep()
      act(() => result.current.recordOrder(move))
      act(() => result.current.recordOrder(newer))
      await press(() => result.current.undo())
      await press(() => result.current.undo())
      edited(result)
      await answer()
      calledOff(result)
      expect([result.current.canUndo(), result.current.canRedo()]).toEqual([false, true])
      await press(() => result.current.redo())
      expect(move.redo).toHaveBeenCalledOnce()
      await press(() => result.current.redo())
      expect(newer.redo).toHaveBeenCalledOnce()
    })

    // Each letter typed is an edit of the same step, and each empties the redo again.
    it('keeps an undone move to be redone when the DJ went on typing after it landed', async () => {
      const { result } = setup([track('a', { title: 'One' })])
      const { move, answer } = slow('undo')
      const newer = orderStep()
      act(() => result.current.recordOrder(move))
      act(() => result.current.recordOrder(newer))
      await press(() => result.current.undo())
      await press(() => result.current.undo())
      edited(result)
      await answer()
      edited(result)
      expect(result.current.canRedo()).toBe(false)
      calledOff(result)
      expect(result.current.tracks[0].meta.title).toBe('One')
      await press(() => result.current.redo())
      expect(move.redo).toHaveBeenCalledOnce()
      await press(() => result.current.redo())
      expect(newer.redo).toHaveBeenCalledOnce()
    })

    it('does not bring back the moves of a program the DJ has left', async () => {
      const { result } = setup([track('a', { title: 'One' })])
      act(() => result.current.recordOrder(orderStep()))
      await press(() => result.current.undo())
      edited(result)
      act(() => result.current.dropOrders())
      calledOff(result)
      expect(result.current.canRedo()).toBe(false)
    })
  })

  // The next ⌘Z waits for this promise: started over it, both would write the playlist at once.
  it('says it is writing until the order is back, and then can be redone', async () => {
    const { result } = setup([])
    let done: (answer: OrderUndone) => void = () => {}
    const move = {
      ...orderStep(),
      undo: vi.fn(() => new Promise<OrderUndone>((resolve) => (done = resolve))),
    }
    act(() => result.current.recordOrder(move))
    await press(() => result.current.undo())
    expect(result.current.filesMoving()).toBeInstanceOf(Promise)
    expect(result.current.canRedo()).toBe(false)
    await act(async () => done('done'))
    expect(result.current.filesMoving()).toBeUndefined()
    await press(() => result.current.redo())
    expect(move.redo).toHaveBeenCalledOnce()
  })

  describe('with something else done while it is being redone', () => {
    const redoing = async () => {
      const hook = setup([track('a', { title: 'One' })])
      const { result } = hook
      let done: (answer: OrderUndone) => void = () => {}
      const move = {
        ...orderStep(),
        redo: vi.fn(() => new Promise<OrderUndone>((resolve) => (done = resolve))),
      }
      act(() => result.current.recordOrder(move))
      await press(() => result.current.undo())
      await press(() => result.current.redo())
      return { result, move, answer: (a: OrderUndone) => act(async () => done(a)) }
    }

    it('keeps its step under that edit, for ⌘Z to reach after it', async () => {
      const { result, move, answer } = await redoing()
      retitled(result, 'Two')
      await answer('done')
      await press(() => result.current.undo())
      expect(result.current.tracks[0].meta.title).toBe('One')
      expect(move.undo).toHaveBeenCalledOnce()
      await press(() => result.current.undo())
      expect(move.undo).toHaveBeenCalledTimes(2)
    })

    it('forgets it when the write was refused, or the DJ left the program', async () => {
      const refused = await redoing()
      retitled(refused.result, 'Two')
      await refused.answer('kept')
      await press(() => refused.result.current.undo())
      expect(refused.result.current.canUndo()).toBe(false)

      const left = await redoing()
      act(() => left.result.current.dropOrders())
      await left.answer('done')
      expect(left.result.current.canUndo()).toBe(false)
    })
  })

  // A held ⌥⌘↑ is one step. After a removal it is another, or one ⌘Z would undo across it.
  it('is no longer the last one once something else was done', () => {
    const { result } = setup([])
    const move = orderStep()
    act(() => result.current.recordOrder(move))
    expect(result.current.isLastOrder(move)).toBe(true)
    pushActionUndo({ undo: () => {} })
    expect(result.current.isLastOrder(move)).toBe(false)
  })

  it('forgets every move on leaving the program', () => {
    const { result } = setup([])
    act(() => result.current.recordOrder(orderStep()))
    act(() => result.current.dropOrders())
    expect(result.current.canUndo()).toBe(false)
  })
})

describe('useMetaUndo', () => {
  // ⌘Z compares this stack with the one of the other actions by when each step was taken.
  describe('beside the other actions of ⌘Z', () => {
    const steps = () => {
      const { result } = setup([track('a', { title: 'First' })])
      const retitle = (
        title: string,
        opts?: Parameters<(typeof result)['current']['record']>[1],
      ) => {
        act(() => {
          result.current.record(result.current.tracks, opts)
          result.current.setTracks((prev) =>
            prev.map((t) => ({ ...t, meta: { ...t.meta, title } })),
          )
        })
      }
      const undo = (floor?: number) => {
        let count: number | undefined = 0
        act(() => {
          count = result.current.undo(floor)
        })
        return count
      }
      return { result, retitle, undo, now: () => result.current.tracks[0].meta.title }
    }

    // Joined to the step a press waits for, what is typed since would make that step newer than
    // the press, which would skip it.
    it('starts a step of its own for what is typed on in a field while a press waits', () => {
      const { retitle, undo, result, now } = steps()
      retitle('Second', { group: 'title' })
      queueUndo(() => new Promise<void>(() => {}))
      const pressedAt = nextStepAt()
      queueUndo(() => {})
      retitle('Third', { group: 'title' })
      retitle('Fourth', { group: 'title' })
      expect(result.current.topAt(pressedAt)).toBeLessThan(pressedAt)
      undo()
      expect(now()).toBe('Second')
    })

    it('says so when newer steps wrote over all of the step it takes back, and goes no further', () => {
      const { retitle, result, now } = steps()
      retitle('Second')
      retitle('Third')
      const pressedAt = nextStepAt()
      retitle('Fourth')
      let count: number | undefined = 0
      act(() => {
        count = result.current.undo(0, pressedAt)
      })
      expect(count).toBeUndefined()
      expect(now()).toBe('Fourth')
      act(() => {
        result.current.undo()
      })
      expect(now()).toBe('Second')
    })

    it('says when its newest step was taken, and typing on in a field makes it newer', () => {
      const { result, retitle } = steps()
      expect(result.current.topAt()).toBeUndefined()
      retitle('Second', { group: 'title' })
      const removal = nextStepAt()
      expect(result.current.topAt()).toBeLessThan(removal)
      retitle('Third', { group: 'title' })
      expect(result.current.topAt()).toBeGreaterThan(removal)
    })

    // A removal between two tag edits: with the newer one changing nothing, going on to the
    // older one would skip the removal the DJ made after it.
    it('stops at the floor even when the steps above it change nothing', () => {
      const { retitle, undo, now } = steps()
      retitle('Second')
      const removal = nextStepAt()
      retitle('Second')
      expect(undo(removal)).toBe(0)
      expect(now()).toBe('Second')
      expect(undo()).toBe(1)
      expect(now()).toBe('First')
    })

    // A cue undone between two tag edits: with the last one written over since, going on to the
    // first would bring it back before the cue.
    it('stops a redo at the floor even when the step above it changes nothing', () => {
      const { result, retitle, undo, now } = steps()
      act(() => {
        result.current.record(result.current.tracks)
        result.current.setTracks((prev) =>
          prev.map((t) => ({ ...t, meta: { ...t.meta, genre: 'House' } })),
        )
      })
      retitle('Second')
      undo()
      const cue = nextStepAt()
      undo()
      act(() => {
        result.current.setTracks((prev) =>
          prev.map((t) => ({ ...t, meta: { ...t.meta, genre: 'Techno' } })),
        )
      })
      let count = -1
      act(() => {
        count = result.current.redo(nextStepAt(), cue)
      })
      expect(count).toBe(0)
      expect(now()).toBe('First')
      act(() => {
        count = result.current.redo()
      })
      expect(count).toBe(1)
      expect(now()).toBe('Second')
    })

    // The sweep matches on its own while the DJ works: ⌘Z right after removing a track must
    // bring the track back, not undo a match they never made.
    it('never puts a background write before what the DJ did', () => {
      const { result, retitle, undo, now } = steps()
      const removal = nextStepAt()
      retitle('Matched', { group: 'sweep', keepRedo: true })
      expect(result.current.topAt()).toBeLessThan(removal)
      expect(undo()).toBe(1)
      expect(now()).toBe('First')
    })

    // A press that had to wait its turn is for what the DJ had done when they pressed.
    it('leaves alone the steps taken after the mark it is given', () => {
      const { result, retitle, undo, now } = steps()
      retitle('Second')
      const pressedAt = nextStepAt()
      act(() => {
        result.current.record(result.current.tracks)
        result.current.setTracks((prev) =>
          prev.map((t) => ({ ...t, meta: { ...t.meta, artist: 'Later' } })),
        )
      })
      expect(result.current.topAt(pressedAt)).toBeLessThan(pressedAt)
      let count: number | undefined = 0
      act(() => {
        count = result.current.undo(undefined, pressedAt)
      })
      expect(count).toBe(1)
      expect(now()).toBe('First')
      expect(result.current.tracks[0].meta.artist).toBe('Later')
      expect(undo()).toBe(1)
      expect(result.current.tracks[0].meta.artist).toBe('')
    })

    it('counts a redone step as taken now', () => {
      const { result, retitle, undo } = steps()
      retitle('Second')
      undo()
      const removal = nextStepAt()
      act(() => {
        result.current.redo()
      })
      expect(result.current.topAt()).toBeGreaterThan(removal)
    })
  })

  // Batch tag operations (fill-all, find & replace, clear, paste) overwrite work with no
  // other way back — undo must restore exactly what the fields held before the sweep.
  it('restores the recorded metadata after a batch overwrite', () => {
    const { result } = setup([track('a', { title: 'Original', artist: 'Keep Me' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Clobbered', artist: '' } })),
      )
    })
    let restored: number | undefined = 0
    act(() => {
      restored = result.current.undo()
    })
    expect(restored).toBe(1)
    expect(result.current.tracks[0].meta.title).toBe('Original')
    expect(result.current.tracks[0].meta.artist).toBe('Keep Me')
  })

  // Clearing metadata also un-matches the track (matched/review flags drop so the sweep
  // re-probes). Undoing the clear must bring those flags back, or a restored track would
  // get silently re-matched and overwritten by the next sweep.
  it('restores the match flags a clear dropped', () => {
    const cleared = setup([
      track(
        'a',
        { title: 'Matched' },
        { matched: true, matchConfidence: 0.93, inLibraryResolved: true },
      ),
    ])
    act(() => {
      cleared.result.current.record(cleared.result.current.tracks)
      cleared.result.current.setTracks((prev) =>
        prev.map((t) => ({
          ...t,
          meta: emptyMetadata(),
          matched: false,
          matchConfidence: undefined,
          inLibraryResolved: false,
        })),
      )
    })
    act(() => {
      cleared.result.current.undo()
    })
    const restored = cleared.result.current.tracks[0]
    expect(restored.matched).toBe(true)
    expect(restored.matchConfidence).toBe(0.93)
    expect(restored.inLibraryResolved).toBe(true)
  })

  // A clear also drops the hand-edit mark so the sweep may refill the emptied track. Undoing
  // it must bring the mark back, or the sweep matches the track and overwrites the very
  // hand edits the undo just restored.
  it('restores the hand-edit mark a clear dropped, so the sweep keeps off the restored tags', () => {
    const { result } = setup([track('a', { title: 'Typed by hand' }, { handEdited: true })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: emptyMetadata(), handEdited: undefined })),
      )
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.tracks[0].handEdited).toBe(true)
  })

  // Undoing a release apply returns the tags to before it, so the track must not keep
  // claiming that release: its provider and the applied-release stamp go back too.
  it('removes the release stamps when a release apply is undone', () => {
    const { result } = setup([track('a', { title: 'Before' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({
          ...t,
          meta: { ...t.meta, title: 'From release' },
          matched: true,
          matchProvider: 'discogs',
          appliedRelease: { before: { title: 'Before' }, wrote: { title: 'From release' } },
        })),
      )
    })
    act(() => {
      result.current.undo()
    })
    const restored = result.current.tracks[0]
    expect(restored.meta.title).toBe('Before')
    expect(restored.matchProvider).toBeUndefined()
    expect(restored.appliedRelease).toBeUndefined()
  })

  // "Clear all" doesn't just empty the fields — it flags the track for a full wipe on
  // convert (metaCleared/coverRemoved) and marks every foreign tag for deletion
  // (foreignRemoved). Undoing must clear those intents too, or after ⌘Z the inspector
  // still shows the foreign tags struck through and the next convert still wipes them.
  it('reverts the clear-all intents (metaCleared, coverRemoved, foreignRemoved)', () => {
    const { result } = setup([
      track('a', { title: 'Keep' }, { foreignTags: [{ name: 'SERATO_MARKERS_V2', value: 'x' }] }),
    ])
    act(() => {
      result.current.record(result.current.tracks)
      // What clearAllMeta stamps onto the track.
      result.current.setTracks((prev) =>
        prev.map((t) => ({
          ...t,
          meta: emptyMetadata(),
          metaCleared: true,
          coverRemoved: true,
          foreignRemoved: ['SERATO_MARKERS_V2'],
        })),
      )
    })
    act(() => {
      result.current.undo()
    })
    const restored = result.current.tracks[0]
    expect(restored.meta.title).toBe('Keep')
    expect(restored.metaCleared).toBeUndefined()
    expect(restored.coverRemoved).toBeUndefined()
    expect(restored.foreignRemoved).toBeUndefined()
  })

  // Two successive operations must unwind in reverse order, or undoing after a
  // fill-then-replace would resurrect the intermediate state instead of stepping back.
  it('undoes the most recent operation first', () => {
    const { result } = setup([track('a', { title: 'v1' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'v2' } })),
      )
    })
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'v3' } })),
      )
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.tracks[0].meta.title).toBe('v2')
    act(() => {
      result.current.undo()
    })
    expect(result.current.tracks[0].meta.title).toBe('v1')
  })

  // A track removed between the edit and the undo must not resurrect or crash — the
  // remaining recorded tracks still restore, and the count reflects what actually changed.
  it('skips tracks that were removed since the edit', () => {
    const { result } = setup([track('a', { title: 'A' }), track('b', { title: 'B' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.filter((t) => t.id !== 'b').map((t) => ({ ...t, meta: { ...t.meta, title: 'X' } })),
      )
    })
    let restored: number | undefined = 0
    act(() => {
      restored = result.current.undo()
    })
    expect(restored).toBe(1)
    expect(result.current.tracks).toHaveLength(1)
    expect(result.current.tracks[0].meta.title).toBe('A')
  })

  // Taking back a cover picked by hand takes back that it was the DJ's choice too: the file's
  // own art that returns must give way to a library copy's again, as it did before the pick.
  it('takes back the hand-picked mark with the cover it came with', () => {
    const { result } = setup([
      track('a', { title: 'A' }, { coverUrl: 'data:own', embeddedCover: 'data:own' }),
    ])
    act(() => {
      result.current.record(result.current.tracks, { cover: true })
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, coverUrl: 'blob:dropped', coverPicked: true })),
      )
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.tracks[0].coverUrl).toBe('data:own')
    expect(result.current.tracks[0].coverPicked).toBeUndefined()
  })

  // Pasting a copied tag set also stamps the cover, so its undo must bring the old
  // cover back — but ONLY for cover-recording operations: a plain find & replace
  // snapshot must never revert a cover the user changed afterwards.
  it('restores the cover only when the operation recorded it', () => {
    const withCover = setup([
      track('a', { title: 'A' }, { coverUrl: 'data:old', coverPath: '/covers/old.jpg' }),
    ])
    act(() => {
      withCover.result.current.record(withCover.result.current.tracks, { cover: true })
      withCover.result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, coverUrl: 'data:pasted', coverPath: undefined })),
      )
    })
    act(() => {
      withCover.result.current.undo()
    })
    expect(withCover.result.current.tracks[0].coverUrl).toBe('data:old')
    expect(withCover.result.current.tracks[0].coverPath).toBe('/covers/old.jpg')

    const metaOnly = setup([track('a', { title: 'A' }, { coverUrl: 'data:old' })])
    act(() => {
      metaOnly.result.current.record(metaOnly.result.current.tracks)
      metaOnly.result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'X' }, coverUrl: 'data:newer' })),
      )
    })
    act(() => {
      metaOnly.result.current.undo()
    })
    expect(metaOnly.result.current.tracks[0].meta.title).toBe('A')
    expect(metaOnly.result.current.tracks[0].coverUrl).toBe('data:newer')
  })

  // ⌘Z with nothing recorded must be a harmless no-op — the caller uses the 0 to skip
  // its "restored" toast, and canUndo gates the palette entry.
  it('reports an empty stack instead of touching state', () => {
    const { result } = setup([track('a', { title: 'A' })])
    expect(result.current.canUndo()).toBe(false)
    let restored: number | undefined = -1
    act(() => {
      restored = result.current.undo()
    })
    expect(restored).toBe(0)
    expect(result.current.tracks[0].meta.title).toBe('A')
    act(() => {
      result.current.record(result.current.tracks)
    })
    expect(result.current.canUndo()).toBe(true)
  })

  // The stack is bounded so a long session can't grow it forever; past the cap the
  // oldest snapshots fall off while the newest MAX_META_UNDO still unwind.
  it('drops the oldest entries beyond the cap', () => {
    const { result } = setup([track('a', { title: 'v0' })])
    for (let i = 1; i <= MAX_META_UNDO + 1; i++) {
      act(() => {
        result.current.record(result.current.tracks)
        result.current.setTracks((prev) =>
          prev.map((t) => ({ ...t, meta: { ...t.meta, title: `v${i}` } })),
        )
      })
    }
    for (let i = 0; i < MAX_META_UNDO; i++) {
      act(() => {
        result.current.undo()
      })
    }
    expect(result.current.tracks[0].meta.title).toBe('v1')
    expect(result.current.canUndo()).toBe(false)
  })

  it('folds every track a sweep touches into one step, so a single undo takes back the whole sweep', () => {
    const { result } = setup([track('a', { title: 'A' }), track('b', { title: 'B' })])
    for (const id of ['a', 'b']) {
      act(() => {
        result.current.record(
          result.current.tracks.filter((t) => t.id === id),
          { group: 'sweep-1' },
        )
        result.current.setTracks((prev) =>
          prev.map((t) => (t.id === id ? { ...t, meta: { ...t.meta, title: 'Matched' } } : t)),
        )
      })
    }
    let restored: number | undefined = 0
    act(() => {
      restored = result.current.undo()
    })
    expect(restored).toBe(2)
    expect(result.current.tracks.map((t) => t.meta.title)).toEqual(['A', 'B'])
    expect(result.current.canUndo()).toBe(false)
  })

  it('opens a new sweep step once another edit lands on top, so undoing that edit never takes back the sweep with it', () => {
    const { result } = setup([track('a', { title: 'A' }), track('b', { title: 'B' })])
    act(() => {
      result.current.record([result.current.tracks[0]], { group: 'sweep-1' })
      result.current.setTracks((prev) =>
        prev.map((t) => (t.id === 'a' ? { ...t, meta: { ...t.meta, title: 'Matched' } } : t)),
      )
    })
    act(() => {
      result.current.record([result.current.tracks[0]])
      result.current.setTracks((prev) =>
        prev.map((t) => (t.id === 'a' ? { ...t, meta: { ...t.meta, title: 'Typed' } } : t)),
      )
    })
    act(() => {
      result.current.record([result.current.tracks[1]], { group: 'sweep-1' })
      result.current.setTracks((prev) =>
        prev.map((t) => (t.id === 'b' ? { ...t, meta: { ...t.meta, title: 'Matched' } } : t)),
      )
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.tracks.map((t) => t.meta.title)).toEqual(['Typed', 'B'])
  })

  it('keeps the first snapshot of a track the same sweep touches twice, so undo returns to before the sweep', () => {
    const { result } = setup([track('a', { title: 'A' })])
    for (const title of ['First', 'Second']) {
      act(() => {
        result.current.record(result.current.tracks, { group: 'sweep-1' })
        result.current.setTracks((prev) => prev.map((t) => ({ ...t, meta: { ...t.meta, title } })))
      })
    }
    act(() => {
      result.current.undo()
    })
    expect(result.current.tracks[0].meta.title).toBe('A')
  })

  it('keeps a title fixed by hand after a fill-all when the fill-all is undone, so undo never eats work done since', () => {
    const { result } = setup([track('a', { title: '', album: '' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Filled', album: 'Filled Album' } })),
      )
    })
    act(() => {
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Hand Fixed' } })),
      )
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.tracks[0].meta.title).toBe('Hand Fixed')
    expect(result.current.tracks[0].meta.album).toBe('')
  })

  it('leaves fields the step never touched alone, so a later hand edit to them survives the undo', () => {
    const { result } = setup([track('a', { title: 'A', artist: 'Old' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, artist: 'Filled' } })),
      )
    })
    act(() => {
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Typed', custom: { mood: 'Dark' } } })),
      )
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.tracks[0].meta.artist).toBe('Old')
    expect(result.current.tracks[0].meta.title).toBe('Typed')
    expect(result.current.tracks[0].meta.custom).toEqual({ mood: 'Dark' })
  })

  // The playlists a library copy lends are staged by a step of their own: ⌘Z must take them
  // back, or the convert files the new file in playlists the DJ undid.
  it('takes back the playlists a step staged for one program and keeps the others', () => {
    const traktor = { targets: [{ id: 'fri', name: 'Friday' }], base: [] }
    const { result } = setup([track('a', {}, { playlists: { traktor } })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({
          ...t,
          playlists: {
            ...t.playlists,
            rekordbox: { targets: [{ id: '3000', name: 'Makina' }], base: [] },
          },
        })),
      )
    })
    act(() => {
      result.current.setTracks((prev) =>
        prev.map((t) => ({
          ...t,
          playlists: { ...t.playlists, engine: { targets: [{ id: '7', name: 'House' }] } },
        })),
      )
    })
    let restored: number | undefined = 0
    act(() => {
      restored = result.current.undo()
    })
    expect(restored).toBe(1)
    expect(result.current.tracks[0].playlists?.rekordbox).toBeUndefined()
    expect(result.current.tracks[0].playlists?.traktor).toBe(traktor)
    expect(result.current.tracks[0].playlists?.engine).toEqual({
      targets: [{ id: '7', name: 'House' }],
    })
  })

  // Opening a track can stage its copy's playlists and then lend the copy's cover in one
  // grouped step: one ⌘Z must take back both, the cover too, though the step began without it.
  it('takes back the cover a later record in the same group joined to the step', () => {
    const { result } = setup([
      track('a', { grouping: '' }, { coverUrl: 'data:own', embeddedCover: 'data:own' }),
    ])
    act(() => {
      result.current.record(result.current.tracks, { group: 'open-a' })
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, playlists: { rekordbox: { targets: [], base: [] } } })),
      )
    })
    act(() => {
      result.current.record(result.current.tracks, { cover: true, group: 'open-a' })
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, grouping: 'Bases' }, coverUrl: 'data:copy' })),
      )
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.tracks[0]).toMatchObject({
      meta: { grouping: '' },
      coverUrl: 'data:own',
    })
    expect(result.current.tracks[0].playlists?.rekordbox).toBeUndefined()
    expect(result.current.canUndo()).toBe(false)
  })

  it('keeps a field typed between two presses of a grouped cover step when that step is undone', () => {
    const { result } = setup([track('a', { title: 'A' }, { coverUrl: 'data:own' })])
    const press = (coverUrl: string) =>
      act(() => {
        result.current.record(result.current.tracks, { cover: true, group: 'cover-a' })
        result.current.setTracks((prev) => prev.map((t) => ({ ...t, coverUrl })))
      })
    press('data:1')
    act(() => {
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Typed' } })),
      )
    })
    press('data:2')
    act(() => {
      result.current.undo()
    })
    expect(result.current.tracks[0].coverUrl).toBe('data:own')
    expect(result.current.tracks[0].meta.title).toBe('Typed')
  })

  it('reapplies an undone step with redo, so a ⌘Z pressed one time too many costs nothing', () => {
    const { result } = setup([track('a', { title: 'A', album: '' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Filled', album: 'Filled Album' } })),
      )
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.canRedo()).toBe(true)
    let reapplied = 0
    act(() => {
      reapplied = result.current.redo()
    })
    expect(reapplied).toBe(1)
    expect(result.current.tracks[0].meta.title).toBe('Filled')
    expect(result.current.tracks[0].meta.album).toBe('Filled Album')
    expect(result.current.canRedo()).toBe(false)
    act(() => {
      result.current.undo()
    })
    expect(result.current.tracks[0].meta.title).toBe('A')
  })

  it('keeps a field typed after an undo when the step is redone, as undo does for the other direction', () => {
    const { result } = setup([track('a', { title: 'A', album: '' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Filled', album: 'Filled Album' } })),
      )
    })
    act(() => {
      result.current.undo()
    })
    act(() => {
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Typed' } })),
      )
    })
    act(() => {
      result.current.redo()
    })
    expect(result.current.tracks[0].meta.title).toBe('Typed')
    expect(result.current.tracks[0].meta.album).toBe('Filled Album')
  })

  it('drops the redo step once a new edit is recorded, so redo never replays over newer work', () => {
    const { result } = setup([track('a', { title: 'A' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'First' } })),
      )
    })
    act(() => {
      result.current.undo()
    })
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Second' } })),
      )
    })
    expect(result.current.canRedo()).toBe(false)
    let reapplied = -1
    act(() => {
      reapplied = result.current.redo()
    })
    expect(reapplied).toBe(0)
    expect(result.current.tracks[0].meta.title).toBe('Second')
  })

  // The auto-match sweep records in the background, so a match landing after the user's ⌘Z
  // is no step of theirs and must not cost them the ⌘⇧Z they may still press.
  it('keeps the redo step when the background sweep records a match on another track', () => {
    const { result } = setup([track('a', { title: 'A' }), track('b', { title: 'B' })])
    act(() => {
      result.current.record([result.current.tracks[0]])
      result.current.setTracks((prev) =>
        prev.map((t) => (t.id === 'a' ? { ...t, meta: { ...t.meta, title: 'Filled' } } : t)),
      )
    })
    act(() => {
      result.current.undo()
    })
    act(() => {
      result.current.record([result.current.tracks[1]], { keepRedo: true })
      result.current.setTracks((prev) =>
        prev.map((t) => (t.id === 'b' ? { ...t, meta: { ...t.meta, title: 'Matched' } } : t)),
      )
    })
    let reapplied = 0
    act(() => {
      reapplied = result.current.redo()
    })
    expect(reapplied).toBe(1)
    expect(result.current.tracks.map((t) => t.meta.title)).toEqual(['Filled', 'Matched'])
  })

  // A kept redo step may name a track the sweep has since tagged: redo must not replay the
  // user's old value over what the sweep wrote, exactly as it keeps a field typed since.
  it('never replays a kept redo step over a field the background sweep wrote since', () => {
    const { result } = setup([track('a', { title: 'A' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Filled' } })),
      )
    })
    act(() => {
      result.current.undo()
    })
    act(() => {
      result.current.record(result.current.tracks, { keepRedo: true })
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Matched' } })),
      )
    })
    act(() => {
      result.current.redo()
    })
    expect(result.current.tracks[0].meta.title).toBe('Matched')
  })

  it('leaves a converted track with no custom fields matching its converted signature after undoing a paste that added one, so it does not read as stale', () => {
    const { result } = setup([track('a', { title: 'A' })])
    const converted = trackSignature(result.current.tracks[0])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, custom: { mood: 'Dark' } } })),
      )
    })
    act(() => {
      result.current.undo()
    })
    expect(trackSignature(result.current.tracks[0])).toBe(converted)
  })

  it('reports nothing undone and offers no redo when every field the step changed was edited since, so the toast never claims a restore that did not happen', () => {
    const { result } = setup([track('a', { title: 'A' }), track('b', { title: 'B' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Filled' } })),
      )
    })
    act(() => {
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: `Typed ${t.id}` } })),
      )
    })
    let restored: number | undefined = -1
    act(() => {
      restored = result.current.undo()
    })
    expect(restored).toBe(0)
    expect(result.current.canUndo()).toBe(false)
    expect(result.current.canRedo()).toBe(false)
    expect(result.current.tracks.map((t) => t.meta.title)).toEqual(['Typed a', 'Typed b'])
  })

  it('passes over a step whose write changed nothing, so one ⌘Z always takes back a visible edit', () => {
    const { result } = setup([track('a', { title: 'A' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Filled' } })),
      )
    })
    act(() => {
      result.current.record(result.current.tracks)
    })
    let restored: number | undefined = 0
    act(() => {
      restored = result.current.undo()
    })
    expect(restored).toBe(1)
    expect(result.current.tracks[0].meta.title).toBe('A')
    expect(result.current.canUndo()).toBe(false)
  })

  it('counts only the tracks an undo actually changed', () => {
    const { result } = setup([track('a', { title: 'A' }), track('b', { title: 'B' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Filled' } })),
      )
    })
    act(() => {
      result.current.setTracks((prev) =>
        prev.map((t) => (t.id === 'b' ? { ...t, meta: { ...t.meta, title: 'Typed' } } : t)),
      )
    })
    let restored: number | undefined = -1
    act(() => {
      restored = result.current.undo()
    })
    expect(restored).toBe(1)
    expect(result.current.tracks.map((t) => t.meta.title)).toEqual(['A', 'Typed'])
  })

  it('names the tracks an undo took a match off, so the sweep can leave them unmatched instead of matching them again', () => {
    const onMatchUndone = vi.fn()
    const onMatchRedone = vi.fn()
    const { result } = setup([track('a', { title: 'A' }), track('b', { title: 'B' })], {
      onMatchUndone,
      onMatchRedone,
    })
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) =>
          t.id === 'a'
            ? { ...t, meta: { ...t.meta, album: 'Album' }, autoMatched: true }
            : { ...t, meta: { ...t.meta, album: 'Typed' } },
        ),
      )
    })
    act(() => {
      result.current.undo()
    })
    expect(onMatchUndone).toHaveBeenCalledWith(['a'])
    expect(onMatchRedone).not.toHaveBeenCalled()
    act(() => {
      result.current.redo()
    })
    expect(onMatchRedone).toHaveBeenCalledWith(['a'])
    expect(onMatchUndone).toHaveBeenCalledTimes(1)
  })

  describe('picked cover blobs', () => {
    const url = URL as unknown as Record<string, unknown>
    const original = url.revokeObjectURL
    afterEach(() => {
      url.revokeObjectURL = original
    })
    function spyRevoke(): ReturnType<typeof vi.fn> {
      const revoke = vi.fn()
      url.revokeObjectURL = revoke
      return revoke
    }
    function coverStep(
      result: ReturnType<typeof setup>['result'],
      id: string,
      coverUrl: string,
    ): void {
      act(() => {
        result.current.record(
          result.current.tracks.filter((t) => t.id === id),
          { cover: true },
        )
        result.current.setTracks((prev) => prev.map((t) => (t.id === id ? { ...t, coverUrl } : t)))
      })
    }

    it('names every cover its undo and redo steps hold, so removing a row never frees one a step can still bring back', () => {
      const { result } = setup([track('a', {}, { coverUrl: 'blob:own' })])
      coverStep(result, 'a', 'blob:picked')
      coverStep(result, 'a', 'blob:second')
      act(() => {
        result.current.undo()
      })
      expect(new Set(result.current.heldCovers())).toEqual(
        new Set(['blob:own', 'blob:picked', 'blob:second']),
      )
    })

    it('frees a blob only a snapshot falling off the full stack still held, so long sessions do not pin every replaced image', () => {
      const revoke = spyRevoke()
      const { result } = setup([track('a', {}, { coverUrl: 'blob:first' })])
      for (let i = 0; i <= MAX_META_UNDO; i++) coverStep(result, 'a', `blob:${i}`)
      expect(revoke).toHaveBeenCalledWith('blob:first')
    })

    it('keeps a blob falling off the stack that another row still shows, so that row keeps its artwork', () => {
      const revoke = spyRevoke()
      const { result } = setup([
        track('a', {}, { coverUrl: 'blob:shared' }),
        track('b', {}, { coverUrl: 'blob:shared' }),
      ])
      for (let i = 0; i <= MAX_META_UNDO; i++) coverStep(result, 'a', `blob:${i}`)
      expect(revoke).not.toHaveBeenCalledWith('blob:shared')
    })

    it('keeps a blob falling off the stack that a newer snapshot still holds, so that undo can still show it', () => {
      const revoke = spyRevoke()
      const { result } = setup([
        track('a', {}, { coverUrl: 'blob:shared' }),
        track('b', {}, { coverUrl: 'blob:shared' }),
      ])
      coverStep(result, 'a', 'blob:a1')
      coverStep(result, 'b', 'blob:b1')
      for (let i = 0; i < MAX_META_UNDO - 1; i++) coverStep(result, 'a', `blob:${i}`)
      expect(revoke).not.toHaveBeenCalledWith('blob:shared')
    })

    it('keeps the blob an undo takes off a row alive, so redo can show it again', () => {
      const revoke = spyRevoke()
      const { result } = setup([track('a', {}, { coverUrl: 'data:own' })])
      coverStep(result, 'a', 'blob:picked')
      act(() => {
        result.current.undo()
      })
      expect(result.current.tracks[0].coverUrl).toBe('data:own')
      expect(revoke).not.toHaveBeenCalled()
      act(() => {
        result.current.redo()
      })
      expect(result.current.tracks[0].coverUrl).toBe('blob:picked')
    })

    it('keeps the blob of a redo a grouped step dropped until that step can no longer be taken back', () => {
      const revoke = spyRevoke()
      const { result } = setup([track('a', {}, { coverUrl: 'data:own' })])
      coverStep(result, 'a', 'blob:picked')
      act(() => {
        result.current.undo()
      })
      act(() => {
        result.current.record(result.current.tracks, { group: 'g' })
        result.current.setTracks((prev) =>
          prev.map((t) => ({ ...t, meta: { ...t.meta, artist: 'x' } })),
        )
      })
      expect(revoke).not.toHaveBeenCalled()
      expect(result.current.heldCovers()).toContain('blob:picked')
      act(() => {
        result.current.record(result.current.tracks, { group: 'other' })
        result.current.setTracks((prev) =>
          prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'T' } })),
        )
      })
      expect(revoke).toHaveBeenCalledWith('blob:picked')
    })

    it('frees the blob an undo took off a row once a new edit drops the redo step, and never the one undo put back', () => {
      const revoke = spyRevoke()
      const { result } = setup([track('a', {}, { coverUrl: 'data:own' })])
      coverStep(result, 'a', 'blob:picked')
      coverStep(result, 'a', 'blob:second')
      act(() => {
        result.current.undo()
      })
      coverStep(result, 'a', 'data:other')
      expect(revoke).toHaveBeenCalledWith('blob:second')
      expect(revoke).not.toHaveBeenCalledWith('blob:picked')
    })

    // A grouped step taken back puts its cover back on the row and leaves no redo holding
    // it; freeing that blob left the row showing a broken image.
    it('keeps the blob a taken-back grouped step puts back on the row', () => {
      const revoke = spyRevoke()
      const { result } = setup([track('a', {}, { coverUrl: 'blob:own' })])
      act(() => {
        result.current.record(result.current.tracks, { cover: true, group: 'g' })
        result.current.setTracks((prev) => prev.map((t) => ({ ...t, coverUrl: 'data:new' })))
      })
      act(() => {
        result.current.revert('g')
      })
      expect(result.current.tracks[0].coverUrl).toBe('blob:own')
      expect(revoke).not.toHaveBeenCalledWith('blob:own')
    })

    // Revert leaves no redo, so the cover it takes off the row is held by nothing: kept, it
    // stayed in memory for the whole session.
    it('frees the blob a taken-back grouped step takes off the row', () => {
      const revoke = spyRevoke()
      const { result } = setup([track('a', {}, { coverUrl: 'data:own' })])
      act(() => {
        result.current.record(result.current.tracks, { cover: true, group: 'g' })
        result.current.setTracks((prev) => prev.map((t) => ({ ...t, coverUrl: 'blob:new' })))
      })
      act(() => {
        result.current.revert('g')
      })
      expect(revoke).toHaveBeenCalledWith('blob:new')
    })

    it('keeps the blob a taken-back grouped step takes off a row that another row still shows', () => {
      const revoke = spyRevoke()
      const { result } = setup([
        track('a', {}, { coverUrl: 'data:own' }),
        track('b', {}, { coverUrl: 'blob:new' }),
      ])
      act(() => {
        result.current.record(
          result.current.tracks.filter((t) => t.id === 'a'),
          { cover: true, group: 'g' },
        )
        result.current.setTracks((prev) =>
          prev.map((t) => (t.id === 'a' ? { ...t, coverUrl: 'blob:new' } : t)),
        )
      })
      act(() => {
        result.current.revert('g')
      })
      expect(result.current.tracks.map((t) => t.coverUrl)).toEqual(['data:own', 'blob:new'])
      expect(revoke).not.toHaveBeenCalledWith('blob:new')
    })

    it('keeps the blob a taken-back grouped step takes off the row while an undo step holds it', () => {
      const revoke = spyRevoke()
      const { result } = setup([track('a', {}, { coverUrl: 'data:own' })])
      coverStep(result, 'a', 'blob:new')
      act(() => {
        result.current.record(result.current.tracks, { cover: true, group: 'g' })
        result.current.setTracks((prev) => prev.map((t) => ({ ...t, coverUrl: 'data:other' })))
      })
      act(() => {
        result.current.revert('g')
      })
      expect(result.current.tracks[0].coverUrl).toBe('blob:new')
      act(() => {
        result.current.record(result.current.tracks, { cover: true, group: 'h' })
        result.current.setTracks((prev) => prev.map((t) => ({ ...t, coverUrl: 'blob:last' })))
      })
      act(() => {
        result.current.revert('h')
      })
      expect(result.current.tracks[0].coverUrl).toBe('blob:new')
      expect(revoke).toHaveBeenCalledWith('blob:last')
      expect(revoke).not.toHaveBeenCalledWith('blob:new')
    })
  })

  // A mixed field typed into and emptied again must leave the tracks as they were: its write
  // is taken back without becoming a step the DJ could redo, since they never meant it.
  it('takes back the top step of a group without leaving a redo', () => {
    const { result } = setup([track('a', { artist: 'Alpha' }), track('b', { artist: 'Beta' })])
    expect(result.current.canUndo()).toBe(false)
    expect(result.current.canRedo()).toBe(false)
    act(() => {
      result.current.record(result.current.tracks, { group: 'g' })
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, artist: 'x' } })),
      )
    })
    let reverted = false
    act(() => {
      reverted = result.current.revert('g')
    })
    expect(reverted).toBe(true)
    expect(result.current.tracks.map((t) => t.meta.artist)).toEqual(['Alpha', 'Beta'])
    expect(result.current.canUndo()).toBe(false)
    expect(result.current.canRedo()).toBe(false)
  })

  // The first pause of a typed edit drops the redo like any step. Taking that write back has
  // to give the redo back too: the DJ never meant the write, so ⌘⇧Z must still be there.
  it('gives back the redo the step it takes back had dropped', () => {
    const { result } = setup([track('a', { artist: 'Alpha', title: 'One' })])
    act(() => {
      result.current.record(result.current.tracks)
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'Two' } })),
      )
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.canRedo()).toBe(true)
    act(() => {
      result.current.record(result.current.tracks, { group: 'g' })
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, artist: 'x' } })),
      )
    })
    expect(result.current.canRedo()).toBe(false)
    act(() => {
      result.current.revert('g')
    })
    expect(result.current.canRedo()).toBe(true)
    let redone = 0
    act(() => {
      redone = result.current.redo()
    })
    expect(redone).toBe(1)
    expect(result.current.tracks[0].meta).toMatchObject({ artist: 'Alpha', title: 'Two' })
  })

  // The field asking to take back its write may no longer own the newest step: another edit
  // landed on top since, and taking that one back would undo work the DJ did not ask about.
  it('leaves tracks and history alone when the top step belongs to another group', () => {
    const { result } = setup([track('a', { artist: 'Alpha' })])
    act(() => {
      result.current.record(result.current.tracks, { group: 'g' })
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, artist: 'x' } })),
      )
    })
    act(() => {
      result.current.record(result.current.tracks, { group: 'other' })
      result.current.setTracks((prev) =>
        prev.map((t) => ({ ...t, meta: { ...t.meta, title: 'T' } })),
      )
    })
    let reverted = true
    act(() => {
      reverted = result.current.revert('g')
    })
    expect(reverted).toBe(false)
    expect(result.current.tracks[0].meta.artist).toBe('x')
    expect(result.current.tracks[0].meta.title).toBe('T')
    let undone: number | undefined = 0
    act(() => {
      undone = result.current.undo()
    })
    expect(undone).toBe(1)
    expect(result.current.tracks[0].meta.title).not.toBe('T')
    expect(result.current.tracks[0].meta.artist).toBe('x')
    act(() => {
      undone = result.current.undo()
    })
    expect(undone).toBe(1)
    expect(result.current.tracks[0].meta.artist).toBe('Alpha')
    expect(result.current.canRedo()).toBe(true)
  })
})

// A notice names one edit, so its button and its life are tied to that edit alone.
describe('the handle of a step', () => {
  function edits(cover = false) {
    const { result } = setup([
      track('a', { title: 'First' }, { coverUrl: 'blob:first' }),
      track('b', { title: 'Bravo' }),
    ])
    const edit = (patch: (t: TrackItem) => TrackItem, id = 'a', group?: string) => {
      let step: TagStep | undefined
      act(() => {
        step = result.current.record(
          result.current.tracks.filter((t) => t.id === id),
          { cover, group },
        )
        result.current.setTracks((prev) => prev.map((t) => (t.id === id ? patch(t) : t)))
      })
      if (!step) throw new Error('nothing recorded')
      return step
    }
    const retitle = (title: string, id?: string, group?: string) =>
      edit((t) => ({ ...t, meta: { ...t.meta, title } }), id, group)
    const undoStep = (step: TagStep) => {
      let count = 0
      act(() => {
        count = step.undo()
      })
      return count
    }
    const undo = () => act(() => void result.current.undo())
    const title = (at = 0) => result.current.tracks[at].meta.title
    return { result, edit, retitle, undoStep, undo, title }
  }

  it('takes back its own step under a newer one, and only once', () => {
    const { retitle, undoStep, title } = edits()
    const older = retitle('Second')
    retitle('Other', 'b')
    expect(undoStep(older)).toBe(1)
    expect([title(0), title(1)]).toEqual(['First', 'Other'])
    retitle('Third')
    expect(undoStep(older)).toBe(0)
    expect(title(0)).toBe('Third')
  })

  // The newer edit stays, and its own undo must now lead to the value before both, not to
  // the one of the edit already taken back.
  it('hands a field written again since to the step that wrote it', () => {
    const { retitle, undoStep, undo, title } = edits()
    const older = retitle('')
    retitle('Typed')
    expect(undoStep(older)).toBe(0)
    expect(title()).toBe('Typed')
    undo()
    expect(title()).toBe('First')
  })

  it('frees the cover of the step taken back once the newer step no longer leads to it', () => {
    const revoke = vi.fn()
    vi.stubGlobal('URL', { revokeObjectURL: revoke })
    try {
      const { result, edit, undoStep, undo } = edits(true)
      const older = edit((t) => ({ ...t, coverUrl: 'blob:second' }))
      edit((t) => ({ ...t, coverUrl: 'blob:third' }))
      undoStep(older)
      expect(revoke.mock.calls).toEqual([['blob:second']])
      undo()
      expect(result.current.tracks[0].coverUrl).toBe('blob:first')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('says once when its step is gone, by whichever way', () => {
    const { result, retitle, undoStep, undo } = edits()
    const gone = vi.fn()
    retitle('Undone').onGone(() => gone('undone'))
    undo()
    const pressed = retitle('Pressed')
    pressed.onGone(() => gone('pressed'))
    undoStep(pressed)
    retitle('Reverted', 'a', 'g').onGone(() => gone('reverted'))
    act(() => void result.current.revert('g'))
    retitle('Oldest').onGone(() => gone('oldest'))
    for (let i = 1; i < MAX_META_UNDO; i++) retitle(String(i))
    expect(gone.mock.calls.flat()).toEqual(['undone', 'pressed', 'reverted'])
    retitle('last')
    expect(gone.mock.calls.flat()).toEqual(['undone', 'pressed', 'reverted', 'oldest'])
  })
})

describe('a step that moved files', () => {
  const title = (value: string) => (t: TrackItem) => ({ ...t, meta: { ...t.meta, title: value } })
  function withStep(undone: () => Promise<FilesUndone> = async () => 'all') {
    const hook = setup([track('a', { title: 'First' })])
    const files: FileStep = { side: 'rec', undo: vi.fn(undone), forget: vi.fn() }
    const retitle = (value: string, step?: FileStep) =>
      act(() => {
        hook.result.current.record(hook.result.current.tracks, { files: step })
        hook.result.current.setTracks((prev) => prev.map(title(value)))
      })
    const now = (): string => hook.result.current.tracks[0].meta.title
    const undo = () => act(async () => void hook.result.current.undo())
    return { ...hook, files, retitle, now, undo }
  }

  it('puts the tags back once its files are, and only once', async () => {
    const { files, retitle, now, undo, result } = withStep()
    retitle('Second', files)
    await undo()
    expect(files.undo).toHaveBeenCalledTimes(1)
    expect(now()).toBe('First')
    expect(result.current.canUndo()).toBe(false)
  })

  it('leaves an order undone before it to be redone, and not the tags', async () => {
    const { files, retitle, now, undo, result } = withStep()
    const move = orderStep()
    retitle('Second', files)
    act(() => result.current.recordOrder(move))
    retitle('Third')
    await undo()
    await undo()
    await undo()
    expect(now()).toBe('First')
    await act(async () => void result.current.redo())
    expect(move.redo).toHaveBeenCalledOnce()
    await act(async () => void result.current.redo())
    expect(now()).toBe('First')
  })

  // It could fail the same each time, and nothing below it could be undone again.
  it('gives way to the steps below when nothing could be taken back', async () => {
    const { files, retitle, now, undo, result } = withStep(async () => 'none')
    const older: FileStep = { side: 'rec', undo: vi.fn(), forget: vi.fn() }
    retitle('Second')
    act(() => result.current.record(result.current.tracks, { files: older }))
    act(() => result.current.record(result.current.tracks, { files }))
    await undo()
    expect(now()).toBe('Second')
    expect(older.forget).toHaveBeenCalledTimes(1)
    await undo()
    expect(files.undo).toHaveBeenCalledTimes(1)
    expect(older.undo).not.toHaveBeenCalled()
    expect(now()).toBe('First')
  })

  it('can be tried again, tags included, until its notice is gone', async () => {
    const answers: FilesUndone[] = ['none', 'none', 'all']
    const { files, retitle, now, undo, result } = withStep(async () => answers.shift() ?? 'none')
    retitle('Second', files)
    await undo()
    expect(result.current.canUndo()).toBe(false)
    expect(files.forget).not.toHaveBeenCalled()
    await act(async () => result.current.undoFiles(files))
    expect(now()).toBe('Second')
    await act(async () => result.current.undoFiles(files))
    expect(now()).toBe('First')
  })

  it('is forgotten with its notice, and with a newer change of the same side', async () => {
    const { files, retitle, undo, result } = withStep(async () => 'none')
    retitle('Second', files)
    await undo()
    act(() => result.current.dropFiles('rec'))
    expect(files.forget).toHaveBeenCalledTimes(1)
    await act(async () => result.current.undoFiles(files))
    expect(files.undo).toHaveBeenCalledTimes(1)

    const again = withStep(async () => 'none')
    again.retitle('Second', again.files)
    await again.undo()
    again.retitle('Third', { side: 'rec', undo: vi.fn(), forget: vi.fn() })
    expect(again.files.forget).toHaveBeenCalledTimes(1)
  })

  // Each one's notice is the only way back to its old files.
  it('can be tried again after the undo of another side failed too', async () => {
    const answers: FilesUndone[] = ['none', 'all']
    const { files, retitle, now, undo, result } = withStep(async () => answers.shift() ?? 'none')
    const other: FileStep = {
      side: 'other',
      undo: vi.fn(async (): Promise<FilesUndone> => 'none'),
      forget: vi.fn(),
    }
    retitle('Second', other)
    retitle('Third', files)
    await undo()
    await undo()
    expect(files.forget).not.toHaveBeenCalled()
    expect(result.current.fileSides()).toEqual(['rec', 'other'])
    await act(async () => result.current.undoFiles(files))
    expect(now()).toBe('Second')
    act(() => result.current.dropFiles('other'))
    expect(other.forget).toHaveBeenCalledTimes(1)
  })

  it('undoes nothing else while its files are moving', async () => {
    let finish: (undone: FilesUndone) => void = () => {}
    const { files, retitle, now, undo } = withStep(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    retitle('Second')
    retitle('Third', files)
    await undo()
    await undo()
    expect(files.undo).toHaveBeenCalledTimes(1)
    expect(now()).toBe('Third')
    await act(async () => finish('all'))
    expect(now()).toBe('Second')
  })

  // The notice of a tag edit names that edit, never the files of a side.
  it('is passed over by the Undo of a notice about tags', async () => {
    const { files, retitle, now, result } = withStep()
    let step: TagStep | undefined
    act(() => {
      step = result.current.record(result.current.tracks)
      result.current.setTracks((prev) => prev.map(title('Second')))
    })
    retitle('Second', files)
    act(() => void step?.undo())
    expect(files.undo).not.toHaveBeenCalled()
    expect(now()).toBe('First')
  })

  // The files an older recut of the side would move are not the ones it left.
  it('takes the older steps of its side with it when only part could go back', async () => {
    const { files, retitle, undo, result } = withStep(async () => 'some')
    const older: FileStep = { side: 'rec', undo: vi.fn(), forget: vi.fn() }
    const other: FileStep = {
      side: 'other',
      undo: vi.fn(async (): Promise<FilesUndone> => 'all'),
      forget: vi.fn(),
    }
    retitle('A', other)
    retitle('B', older)
    retitle('C', files)
    act(() => result.current.undoFiles(older))
    expect(older.undo).not.toHaveBeenCalled()
    await undo()
    expect(older.forget).toHaveBeenCalledTimes(1)
    await undo()
    expect(older.undo).not.toHaveBeenCalled()
    expect(other.undo).toHaveBeenCalledTimes(1)
  })

  it('is told when it falls off the history', () => {
    const { files, retitle } = withStep()
    retitle('0', files)
    for (let i = 1; i < MAX_META_UNDO; i++) retitle(String(i))
    expect(files.forget).not.toHaveBeenCalled()
    retitle('last')
    expect(files.forget).toHaveBeenCalledTimes(1)
  })
})
