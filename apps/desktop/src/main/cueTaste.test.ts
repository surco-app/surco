import { describe, expect, it, vi } from 'vitest'
import type { TasteTrack, TunedTaste } from '../shared/autoCue'
import { fingerprintOf } from '../shared/autoCue/tasteTracks'
import type { LearnTrack } from '../shared/learnFlow'
import {
  type CueTasteDeps,
  createCueTaste,
  MAX_EDITS,
  RELEARN_AFTER_CORRECTIONS,
  RELEARN_EVERY,
  SHARE_AFTER_MS,
} from './cueTaste'
import type { CollectionMarks } from './rekordboxLearnFlow'

const engine = vi.hoisted(() => ({ canLearn: true }))
vi.mock('../shared/autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../shared/autoCue')>()
  return {
    ...actual,
    autoCue: {
      ...actual.autoCue,
      get canLearn() {
        return engine.canLearn
      },
    },
  }
})

function memoryStore(text: string | null = null) {
  let saved = text
  const aside: (string | null)[] = []
  return {
    read: () => saved,
    write: (t: string) => {
      saved = t
    },
    setAside: () => {
      aside.push(saved)
      saved = null
    },
    aside,
  }
}

const track = (key: string, drops = [8]): TasteTrack => ({
  key,
  candidates: [{ bar: 8, features: [1] }],
  drops,
})

const TUNED: TunedTaste = {
  taste: { trees: [[[0.5]]], picking: { threshold: 0, spacingBars: 16, maxDrops: 3 } },
  check: {
    tracks: 40,
    checked: 12,
    before: { found: 0.5, right: 0.4 },
    after: { found: 0.7, right: 0.6 },
  },
}

function deps(over: Partial<CueTasteDeps> = {}): CueTasteDeps {
  return {
    readCollection: async () => null,
    tune: vi.fn(async () => TUNED),
    now: () => new Date('2026-10-28T10:00:00Z'),
    ...over,
  }
}

describe('createCueTaste', () => {
  it('starts without a profile, so Settings can invite the DJ to teach Surco', () => {
    expect(createCueTaste(memoryStore(), deps()).profile()).toBeNull()
  })

  it('learns from the rekordbox marks and the edits together, an edit winning over the same track in the collection', async () => {
    const tune = vi.fn(async () => TUNED)
    const collection: CollectionMarks = { learn: [], taste: [track('103', [4]), track('104')] }
    const taste = createCueTaste(
      memoryStore(),
      deps({ readCollection: async () => collection, tune }),
    )
    taste.record(track('103', [12]), false)
    taste.record(track('engine:7'), false)
    const profile = await taste.learn()
    const sent = (tune.mock.calls[0] as unknown as [TasteTrack[]])[0]
    expect(sent.map((t) => [t.key, t.drops])).toEqual([
      ['103', [12]],
      ['104', [8]],
      ['engine:7', [8]],
    ])
    expect(profile).toMatchObject({
      learnedAt: '2026-10-28T10:00:00.000Z',
      sources: { rekordbox: 0, edits: 2 },
      taste: TUNED.taste,
      check: TUNED.check,
    })
  })

  it('counts the rekordbox tracks it read marks from, so the profile says where it learned', async () => {
    const learn = [{ beats: [], cues: [], strong: [], phrases: [] } as LearnTrack]
    const taste = createCueTaste(
      memoryStore(),
      deps({ readCollection: async () => ({ learn: [...learn, ...learn], taste: [] }) }),
    )
    expect((await taste.learn()).sources.rekordbox).toBe(2)
  })

  it('keeps the profile and the edits across restarts', async () => {
    const store = memoryStore()
    const first = createCueTaste(store, deps())
    first.record(track('a'), false)
    await first.learn()
    const again = createCueTaste(store, deps())
    expect(again.profile()?.taste).toEqual(TUNED.taste)
    expect(again.edits()).toEqual({ count: 1, sinceLearn: 0, corrected: 0 })
  })

  it('learns again on its own after enough edits when the DJ lets it, so Auto keeps up with their corrections', async () => {
    const tune = vi.fn(async () => TUNED)
    const taste = createCueTaste(memoryStore(), deps({ tune }))
    for (let i = 0; i < RELEARN_EVERY - 1; i++) taste.record(track(`t${i}`), true)
    expect(tune).not.toHaveBeenCalled()
    taste.record(track('last'), true)
    await vi.waitFor(() => expect(tune).toHaveBeenCalledTimes(1))
  })

  it('still learns the rekordbox cue flow the first time when the engine cannot learn, so the open build can offer it', async () => {
    engine.canLearn = false
    try {
      const tune = vi.fn(async () => null)
      const taste = createCueTaste(memoryStore(), deps({ tune, marked: () => 5 }))
      await taste.refresh(true)
      await vi.waitFor(() => expect(taste.profile()).not.toBeNull())
    } finally {
      engine.canLearn = true
    }
  })

  it('does not queue relearning after edits when the engine cannot learn, since it would find no taste in them', async () => {
    engine.canLearn = false
    try {
      const tune = vi.fn(async () => null)
      const taste = createCueTaste(memoryStore(), deps({ tune }))
      for (let i = 0; i < RELEARN_EVERY * 2; i++) taste.record(track(`t${i}`), true)
      await new Promise((r) => setTimeout(r, 0))
      expect(tune).not.toHaveBeenCalled()
    } finally {
      engine.canLearn = true
    }
  })

  it('keeps the taste learned by the official build when the engine cannot learn', async () => {
    const store = memoryStore()
    await createCueTaste(store, deps()).learn()
    engine.canLearn = false
    try {
      const open = createCueTaste(store, deps({ tune: vi.fn(async () => null) }))
      const profile = await open.learn()
      expect(profile.taste).toEqual(TUNED.taste)
      expect(createCueTaste(store, deps()).profile()?.taste).toEqual(TUNED.taste)
    } finally {
      engine.canLearn = true
    }
  })

  it('never learns on its own when the DJ turned it off', async () => {
    const tune = vi.fn(async () => TUNED)
    const taste = createCueTaste(memoryStore(), deps({ tune }))
    for (let i = 0; i < RELEARN_EVERY * 2; i++) taste.record(track(`t${i}`), false)
    await new Promise((r) => setTimeout(r, 0))
    expect(tune).not.toHaveBeenCalled()
    expect(taste.edits().sinceLearn).toBe(RELEARN_EVERY * 2)
  })

  it('learns sooner from corrections than from proposals taken as they came, because they are where Auto was wrong', async () => {
    const tune = vi.fn(async () => TUNED)
    const taste = createCueTaste(memoryStore(), deps({ tune }))
    for (let i = 0; i < RELEARN_AFTER_CORRECTIONS - 1; i++)
      taste.record({ ...track(`c${i}`), outcome: 'corrected' }, true)
    for (let i = 0; i < 4; i++) taste.record({ ...track(`a${i}`), outcome: 'accepted' }, true)
    await new Promise((r) => setTimeout(r, 0))
    expect(tune).not.toHaveBeenCalled()
    taste.record({ ...track('last'), outcome: 'manual' }, true)
    await vi.waitFor(() => expect(tune).toHaveBeenCalledTimes(1))
  })

  describe('while the DJ is working', () => {
    const quiet = () => {
      let settle = () => {}
      const moment = new Promise<void>((resolve) => {
        settle = resolve
      })
      return { whenIdle: () => moment, arrive: () => settle() }
    }
    const dueEdits = (taste: ReturnType<typeof createCueTaste>) => {
      for (let i = 0; i < RELEARN_EVERY; i++) taste.record(track(`t${i}`), true)
    }

    it('waits for a quiet moment before learning on its own, because reading the whole collection makes the app stutter under the DJ', async () => {
      const tune = vi.fn(async () => TUNED)
      const readCollection = vi.fn(async () => null)
      const { whenIdle, arrive } = quiet()
      const taste = createCueTaste(memoryStore(), deps({ tune, readCollection, whenIdle }))
      dueEdits(taste)
      await new Promise((r) => setTimeout(r, 0))
      expect(readCollection).not.toHaveBeenCalled()
      arrive()
      await vi.waitFor(() => expect(tune).toHaveBeenCalledTimes(1))
    })

    it('stops between batches of a long read when the DJ comes back, and goes on at the next quiet moment', async () => {
      const { whenIdle, arrive } = quiet()
      const second = quiet()
      let rested = false
      const readCollection = vi.fn(async (rest: () => Promise<void>) => {
        await rest()
        rested = true
        return null
      })
      const moments = [whenIdle, second.whenIdle]
      const taste = createCueTaste(
        memoryStore(),
        deps({ readCollection, whenIdle: () => (moments.shift() ?? second.whenIdle)() }),
      )
      dueEdits(taste)
      arrive()
      await vi.waitFor(() => expect(readCollection).toHaveBeenCalledTimes(1))
      await new Promise((r) => setTimeout(r, 0))
      expect(rested).toBe(false)
      second.arrive()
      await vi.waitFor(() => expect(rested).toBe(true))
    })

    it('leaves counting the rekordbox marks for a quiet moment too, since the count alone reads every cue of the collection', async () => {
      const tune = vi.fn(async () => TUNED)
      const marked = vi.fn(async () => 1576)
      const { whenIdle, arrive } = quiet()
      const taste = createCueTaste(memoryStore(), deps({ tune, marked, whenIdle }))
      const refreshed = taste.refresh(true)
      await new Promise((r) => setTimeout(r, 0))
      expect(marked).not.toHaveBeenCalled()
      arrive()
      await refreshed
      await vi.waitFor(() => expect(tune).toHaveBeenCalledTimes(1))
    })

    it('learns at once when the DJ presses Learn, even with a learning of its own waiting for a quiet moment', async () => {
      const tune = vi.fn(async () => TUNED)
      const readCollection = vi.fn(async (rest: () => Promise<void>) => {
        await rest()
        return null
      })
      const taste = createCueTaste(
        memoryStore(),
        deps({ tune, readCollection, whenIdle: () => new Promise<void>(() => {}) }),
      )
      dueEdits(taste)
      await taste.learn()
      expect(tune).toHaveBeenCalledTimes(1)
    })
  })

  describe('the first time', () => {
    it('learns from the rekordbox marks on its own, so the DJ never has to press Learn', async () => {
      const tune = vi.fn(async () => TUNED)
      const taste = createCueTaste(memoryStore(), deps({ tune, marked: async () => 1576 }))
      await taste.refresh(true)
      await vi.waitFor(() => expect(tune).toHaveBeenCalledTimes(1))
      expect(taste.profile()).not.toBeNull()
    })

    it('learns from saved edits when there are no rekordbox marks, as with Traktor or Engine', async () => {
      const tune = vi.fn(async () => TUNED)
      const taste = createCueTaste(memoryStore(), deps({ tune, marked: async () => 0 }))
      taste.record(track('a'), false)
      await taste.refresh(true)
      await vi.waitFor(() => expect(tune).toHaveBeenCalledTimes(1))
    })

    it('does not make an empty profile when there is nothing marked and nothing saved', async () => {
      const tune = vi.fn(async () => TUNED)
      const taste = createCueTaste(memoryStore(), deps({ tune, marked: async () => 0 }))
      await taste.refresh(true)
      await new Promise((r) => setTimeout(r, 0))
      expect(tune).not.toHaveBeenCalled()
      expect(taste.profile()).toBeNull()
    })

    it('leaves a profile it already has alone on every launch', async () => {
      const tune = vi.fn(async () => TUNED)
      const taste = createCueTaste(memoryStore(), deps({ tune, marked: async () => 1576 }))
      await taste.learn()
      await taste.refresh(true)
      await new Promise((r) => setTimeout(r, 0))
      expect(tune).toHaveBeenCalledTimes(1)
    })

    it('stays quiet when the DJ turned learning off', async () => {
      const tune = vi.fn(async () => TUNED)
      const taste = createCueTaste(memoryStore(), deps({ tune, marked: async () => 1576 }))
      await taste.refresh(false)
      await new Promise((r) => setTimeout(r, 0))
      expect(tune).not.toHaveBeenCalled()
    })

    it('treats an unreadable collection as nothing marked instead of failing the launch', async () => {
      const tune = vi.fn(async () => TUNED)
      const marked = async () => {
        throw new Error('database locked')
      }
      const taste = createCueTaste(memoryStore(), deps({ tune, marked }))
      await expect(taste.refresh(true)).resolves.toBeUndefined()
      expect(tune).not.toHaveBeenCalled()
    })
  })

  describe('when another Mac saved something new', () => {
    const others = (edits: TasteTrack[]) => ({
      write: vi.fn(),
      readOthers: vi.fn(() => edits),
    })

    it('learns from it on its own, so the DJ never has to ask Auto to catch up', async () => {
      const tune = vi.fn(async () => TUNED)
      const taste = createCueTaste(
        memoryStore(),
        deps({ tune, shared: others([track('x'), track('y')]) }),
      )
      taste.refresh(true)
      await vi.waitFor(() => expect(tune).toHaveBeenCalledTimes(1))
    })

    it('does not learn again when nothing changed since the last time', async () => {
      const tune = vi.fn(async () => TUNED)
      const taste = createCueTaste(memoryStore(), deps({ tune, shared: others([track('x')]) }))
      await taste.learn()
      taste.refresh(true)
      await new Promise((r) => setTimeout(r, 0))
      expect(tune).toHaveBeenCalledTimes(1)
    })

    it('does nothing when there are no other Macs', async () => {
      const tune = vi.fn(async () => TUNED)
      const taste = createCueTaste(memoryStore(), deps({ tune, shared: others([]) }))
      taste.refresh(true)
      await new Promise((r) => setTimeout(r, 0))
      expect(tune).not.toHaveBeenCalled()
    })

    it('stays quiet when the DJ turned learning off', async () => {
      const tune = vi.fn(async () => TUNED)
      const taste = createCueTaste(memoryStore(), deps({ tune, shared: others([track('x')]) }))
      taste.refresh(false)
      await new Promise((r) => setTimeout(r, 0))
      expect(tune).not.toHaveBeenCalled()
    })
  })

  it('keeps only the latest edits, so the file in a synced folder and each learning stay small', () => {
    const taste = createCueTaste(memoryStore(), deps())
    for (let i = 0; i < MAX_EDITS + 5; i++) taste.record(track(`t${i}`), false)
    expect(taste.edits().count).toBe(MAX_EDITS)
  })

  it('shrinks edits saved with long decimals the next time it writes, so an old file stops weighing tens of megabytes', () => {
    const long = { key: 'old', candidates: [{ bar: 8, features: [0.123456789012345] }], drops: [8] }
    const store = memoryStore(JSON.stringify({ version: 1, profile: null, edits: [long] }))
    const taste = createCueTaste(store, deps())
    taste.record(track('new'), false)
    const text = store.read() ?? ''
    expect(text).toContain('0.123')
    expect(text).not.toContain('0.1234')
  })

  it('counts the tracks the DJ corrected, so Settings can show their corrections are being used', () => {
    const taste = createCueTaste(memoryStore(), deps())
    taste.record({ ...track('a'), outcome: 'corrected' }, false)
    taste.record({ ...track('b'), outcome: 'manual' }, false)
    taste.record({ ...track('c'), outcome: 'accepted' }, false)
    taste.record(track('d'), false)
    expect(taste.edits()).toMatchObject({ count: 4, corrected: 2 })
  })

  it('runs one learning at a time when the button and the edits ask together', async () => {
    let finish: (t: TunedTaste) => void = () => {}
    const tune = vi.fn(
      () =>
        new Promise<TunedTaste>((r) => {
          finish = r
        }),
    )
    const taste = createCueTaste(memoryStore(), deps({ tune }))
    const a = taste.learn()
    const b = taste.learn()
    await vi.waitFor(() => expect(tune).toHaveBeenCalledTimes(1))
    finish(TUNED)
    expect(await a).toBe(await b)
  })

  it('starts over from an unreadable file instead of failing every edit after it', () => {
    const taste = createCueTaste(memoryStore('{not json'), deps())
    expect(taste.profile()).toBeNull()
    taste.record(track('a'), false)
    expect(taste.edits().count).toBe(1)
  })

  // What the DJ taught is in that file: the next save would write over it, and a person could
  // still mend what is kept next to it.
  it('keeps a damaged file aside instead of writing over it', () => {
    const store = memoryStore('{not json')
    createCueTaste(store, deps()).record(track('a'), false)
    expect(store.aside).toEqual(['{not json'])
  })

  // The taste is opened as the app starts: a file the system will not hand over must cost the
  // DJ what Surco learned, never the launch.
  it('starts without a file that cannot be read, and keeps it aside', () => {
    const store = memoryStore('kept')
    const taste = createCueTaste(
      {
        ...store,
        read: () => {
          if (store.aside.length === 0) throw new Error('EACCES')
          return store.read()
        },
      },
      deps(),
    )
    expect(taste.profile()).toBeNull()
    expect(store.aside).toEqual(['kept'])
    taste.record(track('a'), false)
    expect(taste.edits().count).toBe(1)
  })

  // What stops the read stops the move as well, often for a moment only: the file may be whole,
  // and a save would write an empty taste over all the DJ taught.
  it('starts when the file cannot be moved aside, and writes nothing over it', () => {
    const store = memoryStore('{not json')
    const taste = createCueTaste(
      {
        ...store,
        setAside: () => {
          throw new Error('EPERM')
        },
      },
      deps(),
    )
    expect(taste.profile()).toBeNull()
    taste.record(track('a'), false)
    expect(taste.edits().count).toBe(1)
    expect(store.read()).toBe('{not json')
  })

  it('leaves a readable file where it is', () => {
    const store = memoryStore(JSON.stringify({ version: 1, profile: null, edits: [] }))
    createCueTaste(store, deps())
    expect(store.aside).toEqual([])
  })

  it('renames edits saved under a library id, so the same track edited again does not count twice', () => {
    const old = { key: '103', candidates: [{ bar: 8, features: [1] }], drops: [8] }
    const store = memoryStore(JSON.stringify({ version: 1, profile: null, edits: [old] }))
    const taste = createCueTaste(store, deps())
    taste.record({ ...old, key: fingerprintOf(old.candidates) }, false)
    expect(taste.edits().count).toBe(1)
  })

  // A track saved with no drop left has no lesson to give, and the old one says drops the DJ
  // took away: kept, it would go on teaching them here and on his other Macs.
  it('forgets the lesson of a track saved empty, so it neither teaches nor counts', async () => {
    vi.useFakeTimers()
    const shared = {
      write: vi.fn<(machine: string, edits: TasteTrack[]) => void>(),
      readOthers: vi.fn<(machine: string) => TasteTrack[]>(() => []),
    }
    const tune = vi.fn(async () => TUNED)
    const taste = createCueTaste(memoryStore(), deps({ shared, tune }))
    taste.record({ ...track('a'), track: 'ta@400' }, false)
    taste.record({ ...track('b'), track: 'tb@400' }, false)
    taste.forget('ta@400')
    expect(taste.edits()).toEqual({ count: 1, sinceLearn: 2, corrected: 0 })
    vi.advanceTimersByTime(SHARE_AFTER_MS)
    expect(shared.write.mock.calls.map(([, edits]) => edits.map((e) => e.key))).toEqual([['b']])
    vi.useRealTimers()
    await taste.learn()
    const sent = (tune.mock.calls[0] as unknown as [TasteTrack[]])[0]
    expect(sent.map((t) => t.key)).toEqual(['b'])
  })

  describe('a rekordbox reading against a saved edit', () => {
    const at = (h: number) => `2026-10-28T${String(h).padStart(2, '0')}:00:00.000Z`

    // A DJ who edited a track in Surco and later changed its drops in rekordbox meant the
    // rekordbox ones. With the same drops the edit stays: it carries how he answered Auto.
    it('lets a rekordbox reading newer than the saved edit win, only when its drops differ', async () => {
      const collection: CollectionMarks = {
        learn: [],
        taste: [
          { ...track('103', [4]), changedAt: at(11) },
          { ...track('104', [4]), changedAt: at(9) },
          { ...track('105', [12]), changedAt: at(11) },
          track('106', [4]),
        ],
      }
      const tune = vi.fn(async () => TUNED)
      const taste = createCueTaste(
        memoryStore(),
        deps({ readCollection: async () => collection, tune }),
      )
      for (const k of ['103', '104', '105', '106'])
        taste.record({ ...track(k, [12]), outcome: 'corrected' }, false)
      await taste.learn()
      const sent = (tune.mock.calls[0] as unknown as [TasteTrack[]])[0]
      expect(sent.map((t) => [t.key, t.drops, t.outcome])).toEqual([
        ['103', [4], undefined],
        ['104', [12], 'corrected'],
        ['105', [12], 'corrected'],
        ['106', [12], 'corrected'],
      ])
    })

    it('tells drops apart as a set, so the same drops in another order are no change', async () => {
      const collection: CollectionMarks = {
        learn: [],
        taste: [{ ...track('103', [12, 4]), changedAt: at(11) }],
      }
      const tune = vi.fn(async () => TUNED)
      const taste = createCueTaste(
        memoryStore(),
        deps({ readCollection: async () => collection, tune }),
      )
      taste.record({ ...track('103', [4, 12]), outcome: 'corrected' }, false)
      await taste.learn()
      const sent = (tune.mock.calls[0] as unknown as [TasteTrack[]])[0]
      expect(sent.map((t) => t.outcome)).toEqual(['corrected'])
    })

    // An edit from a version that did not date them could be older or newer than any reading:
    // it wins, as every edit did before.
    it('keeps an edit saved before edits had a date over any reading', async () => {
      const old = { ...track('103', [12]), outcome: 'corrected' as const }
      const store = memoryStore(JSON.stringify({ version: 1, profile: null, edits: [old] }))
      const key = fingerprintOf(old.candidates)
      const collection: CollectionMarks = {
        learn: [],
        taste: [{ ...track(key, [4]), changedAt: at(11) }],
      }
      const tune = vi.fn(async () => TUNED)
      await createCueTaste(store, deps({ readCollection: async () => collection, tune })).learn()
      const sent = (tune.mock.calls[0] as unknown as [TasteTrack[]])[0]
      expect(sent.map((t) => [t.drops, t.outcome])).toEqual([[[12], 'corrected']])
    })

    // A new analysis or a grid moved by hand changes the candidates, and with them the key:
    // matched by key, the reading and the edit of one track would both teach.
    it('weighs a reading against the edit of the same track even when their keys differ', async () => {
      const learnWith = async (changedAt: string) => {
        const collection: CollectionMarks = {
          learn: [],
          taste: [{ ...track('new', [4]), track: 't@400', changedAt }],
        }
        const tune = vi.fn(async () => TUNED)
        const taste = createCueTaste(
          memoryStore(),
          deps({ readCollection: async () => collection, tune }),
        )
        taste.record({ ...track('old', [12]), track: 't@400', outcome: 'corrected' }, false)
        await taste.learn()
        return (tune.mock.calls[0] as unknown as [TasteTrack[]])[0].map((t) => [t.key, t.drops])
      }
      expect(await learnWith(at(11))).toEqual([['new', [4]]])
      expect(await learnWith(at(9))).toEqual([['old', [12]]])
    })

    it("lets this Mac's edit of a track win over another Mac's under another key", async () => {
      const shared = {
        write: vi.fn<(machine: string, edits: TasteTrack[]) => void>(),
        readOthers: vi.fn<(machine: string) => TasteTrack[]>(() => [
          { ...track('theirs', [4]), track: 't@400' },
        ]),
      }
      const tune = vi.fn(async () => TUNED)
      const taste = createCueTaste(memoryStore(), deps({ shared, tune }))
      taste.record({ ...track('mine', [12]), track: 't@400' }, false)
      await taste.learn()
      const sent = (tune.mock.calls[0] as unknown as [TasteTrack[]])[0]
      expect(sent.map((t) => t.key)).toEqual(['mine'])
    })

    it('meets the edit of a track read a second shorter by rekordbox', async () => {
      const collection: CollectionMarks = {
        learn: [],
        taste: [{ ...track('new', [4]), track: 't@245', changedAt: at(9) }],
      }
      const tune = vi.fn(async () => TUNED)
      const taste = createCueTaste(
        memoryStore(),
        deps({ readCollection: async () => collection, tune }),
      )
      taste.record({ ...track('old', [12]), track: 't@246' }, false)
      await taste.learn()
      const sent = (tune.mock.calls[0] as unknown as [TasteTrack[]])[0]
      expect(sent.map((t) => t.key)).toEqual(['old'])
    })

    it('stamps each saved edit with when it was saved', () => {
      const store = memoryStore()
      createCueTaste(store, deps()).record(track('a'), false)
      expect(JSON.parse(store.read() ?? '').edits[0].savedAt).toBe('2026-10-28T10:00:00.000Z')
    })
  })

  // Saved again after a new analysis, the track's key is another: kept by key, the old edit
  // would stay and the track would teach twice.
  it('replaces the edit of a track saved again under another key', () => {
    const taste = createCueTaste(memoryStore(), deps())
    taste.record({ ...track('old', [12]), track: 't@400' }, false)
    taste.record({ ...track('new', [4]), track: 't@400' }, false)
    expect(taste.edits().count).toBe(1)
  })

  // The length in a track's name moves by a second between rekordbox's analysed span and its
  // whole length: the lesson saved under one is forgotten under the other.
  it('forgets the lesson of a track named a second longer, and not one two seconds off', () => {
    const taste = createCueTaste(memoryStore(), deps())
    taste.record({ ...track('a'), track: 't@246' }, false)
    taste.record({ ...track('b'), track: 'u@246' }, false)
    taste.forget('t@245')
    taste.forget('u@244')
    expect(taste.edits().count).toBe(1)
  })

  it('replaces the edit of a track saved again a second shorter', () => {
    const taste = createCueTaste(memoryStore(), deps())
    taste.record({ ...track('old', [12]), track: 't@246' }, false)
    taste.record({ ...track('new', [4]), track: 't@245' }, false)
    expect(taste.edits().count).toBe(1)
  })

  // Edits saved before they named their track cannot be told by it: they stay, as they did.
  it('keeps an edit that does not name its track when a track is saved empty', () => {
    const taste = createCueTaste(memoryStore(), deps())
    taste.record(track('a'), false)
    taste.forget('a')
    expect(taste.edits().count).toBe(1)
  })

  it('writes nothing when the track saved empty had no lesson', () => {
    const store = memoryStore()
    const taste = createCueTaste(store, deps())
    taste.record(track('a'), false)
    const write = vi.spyOn(store, 'write')
    taste.forget('nothing')
    expect(write).not.toHaveBeenCalled()
    expect(taste.edits().count).toBe(1)
  })

  describe('across Macs', () => {
    const sharedWith = (others: TasteTrack[] = []) => ({
      write: vi.fn<(machine: string, edits: TasteTrack[]) => void>(),
      readOthers: vi.fn<(machine: string) => TasteTrack[]>(() => others),
    })

    it('writes the edits to the shared folder under this Mac once the DJ pauses, so another Mac can learn from them', () => {
      vi.useFakeTimers()
      const shared = sharedWith()
      const taste = createCueTaste(memoryStore(), deps({ shared, newId: () => 'mac-a' }))
      taste.record(track('a'), false)
      expect(shared.write).not.toHaveBeenCalled()
      vi.advanceTimersByTime(SHARE_AFTER_MS)
      expect(shared.write).toHaveBeenLastCalledWith('mac-a', [
        { ...track('a'), savedAt: '2026-10-28T10:00:00.000Z' },
      ])
      vi.useRealTimers()
    })

    it('writes a whole session of saves once, because the shared file is megabytes in a synced folder', () => {
      vi.useFakeTimers()
      const shared = sharedWith()
      const taste = createCueTaste(memoryStore(), deps({ shared }))
      for (const key of ['a', 'b', 'c']) {
        taste.record(track(key), false)
        vi.advanceTimersByTime(SHARE_AFTER_MS / 2)
      }
      expect(shared.write).not.toHaveBeenCalled()
      vi.advanceTimersByTime(SHARE_AFTER_MS)
      expect(shared.write).toHaveBeenCalledTimes(1)
      expect(shared.write.mock.calls[0][1]).toHaveLength(3)
      vi.useRealTimers()
    })

    it('writes right away when the app is closing, so the last saves are not stuck waiting', () => {
      vi.useFakeTimers()
      const shared = sharedWith()
      const taste = createCueTaste(memoryStore(), deps({ shared }))
      taste.record(track('a'), false)
      taste.flush()
      expect(shared.write).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(SHARE_AFTER_MS * 2)
      expect(shared.write).toHaveBeenCalledTimes(1)
      vi.useRealTimers()
    })

    it('has nothing to write on close when nothing was saved', () => {
      const shared = sharedWith()
      createCueTaste(memoryStore(), deps({ shared })).flush()
      expect(shared.write).not.toHaveBeenCalled()
    })

    it('keeps the same Mac name after a restart, so it overwrites its own file instead of leaving copies', () => {
      const store = memoryStore()
      const shared = sharedWith()
      const first = createCueTaste(store, deps({ shared, newId: () => 'mac-a' }))
      first.record(track('a'), false)
      first.flush()
      const second = createCueTaste(store, deps({ shared, newId: () => 'mac-b' }))
      second.record(track('b'), false)
      second.flush()
      expect(shared.write.mock.calls.map(([machine]) => machine)).toEqual(['mac-a', 'mac-a'])
    })

    it('learns from what the other Macs saved, an edit made here winning over the same track there', async () => {
      const tune = vi.fn(async () => TUNED)
      const shared = sharedWith([track('x', [4]), track('a', [99])])
      const taste = createCueTaste(memoryStore(), deps({ shared, tune, newId: () => 'mac-a' }))
      taste.record(track('a', [12]), false)
      await taste.learn()
      const sent = (tune.mock.calls[0] as unknown as [TasteTrack[]])[0]
      expect(sent.map((t) => [t.key, t.drops])).toEqual([
        ['x', [4]],
        ['a', [12]],
      ])
      expect(shared.readOthers).toHaveBeenCalledWith('mac-a')
    })

    it('keeps the edit here when the shared folder refuses the write, so a full iCloud does not cost the DJ their lesson', () => {
      const shared = sharedWith()
      shared.write.mockImplementation(() => {
        throw new Error('disk full')
      })
      const taste = createCueTaste(memoryStore(), deps({ shared }))
      taste.record(track('a'), false)
      expect(() => taste.flush()).not.toThrow()
      expect(taste.edits().count).toBe(1)
    })

    it('learns without the shared folder when it cannot be read', async () => {
      const shared = sharedWith()
      shared.readOthers.mockImplementation(() => {
        throw new Error('not downloaded yet')
      })
      const taste = createCueTaste(memoryStore(), deps({ shared }))
      taste.record(track('a'), false)
      await expect(taste.learn()).resolves.toMatchObject({ sources: { edits: 1 } })
    })
  })
})
