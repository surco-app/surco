import { describe, expect, it } from 'vitest'
import { createAutoMarkPending } from './autoMarkPending'
import type { QueueStore } from './rekordboxQueue'

function memoryStore(): QueueStore & { text: string | null } {
  const store = {
    text: null as string | null,
    read: () => store.text,
    write: (t: string) => {
      store.text = t
    },
    setAside: () => {
      store.text = null
    },
  }
  return store
}

const mark = (path: string, program: 'rekordbox' | 'traktor' = 'rekordbox') => ({
  path,
  program,
})

describe('auto mark pending list', () => {
  it('survives recreating the list with the same store, so closing Surco does not lose the tracks waiting', () => {
    const store = memoryStore()
    createAutoMarkPending(store).add([mark('/a.mp3')])
    expect(createAutoMarkPending(store).all()).toEqual([mark('/a.mp3')])
  })

  it('keeps one entry per track and program, so saving twice does not mark twice', () => {
    const list = createAutoMarkPending(memoryStore())
    list.add([mark('/a.mp3'), mark('/a.mp3')])
    list.add([mark('/a.mp3')])
    list.add([mark('/a.mp3', 'traktor')])
    expect(list.all()).toHaveLength(2)
  })

  it('lists the tracks of one program only', () => {
    const list = createAutoMarkPending(memoryStore())
    list.add([mark('/a.mp3'), mark('/b.mp3', 'traktor')])
    expect(list.of('traktor').map((m) => m.path)).toEqual(['/b.mp3'])
  })

  it('removes a track from one program without touching the same track waiting in another', () => {
    const list = createAutoMarkPending(memoryStore())
    list.add([mark('/a.mp3'), mark('/a.mp3', 'traktor')])
    list.remove('/a.mp3', 'rekordbox')
    expect(list.all()).toEqual([mark('/a.mp3', 'traktor')])
  })

  it('finds the track an operation was queued for, so its result settles the right entry', () => {
    const list = createAutoMarkPending(memoryStore())
    list.add([mark('/a.mp3'), mark('/b.mp3')])
    list.queued('/b.mp3', 'rekordbox', 'op-7')
    expect(list.byOp('op-7')?.path).toBe('/b.mp3')
    expect(list.byOp('op-8')).toBeUndefined()
  })

  it('keeps the operation id after a restart, so a result that arrives late still finds its track', () => {
    const store = memoryStore()
    const first = createAutoMarkPending(store)
    first.add([mark('/a.mp3')])
    first.queued('/a.mp3', 'rekordbox', 'op-1')
    expect(createAutoMarkPending(store).byOp('op-1')?.path).toBe('/a.mp3')
  })

  it('forgets only the tracks still waiting, so cues already queued still reach To review when they land', () => {
    const store = memoryStore()
    const list = createAutoMarkPending(store)
    list.add([mark('/a.mp3'), mark('/b.mp3')])
    list.queued('/b.mp3', 'rekordbox', 'op')
    list.clearWaiting()
    expect(createAutoMarkPending(store).all()).toEqual([{ ...mark('/b.mp3'), opId: 'op' }])
  })

  it('releases a queued entry back to waiting, so a mark refused because the track’s cues changed is read again', () => {
    const store = memoryStore()
    const list = createAutoMarkPending(store)
    list.add([mark('/a.mp3')])
    list.queued('/a.mp3', 'rekordbox', 'op')
    list.release('/a.mp3', 'rekordbox')
    expect(createAutoMarkPending(store).all()).toEqual([mark('/a.mp3')])
    expect(list.byOp('op')).toBeUndefined()
  })

  it('starts empty when the file is corrupt, so a bad file never blocks saving', () => {
    const store = memoryStore()
    store.text = '{not json'
    expect(createAutoMarkPending(store).all()).toEqual([])
  })

  it('keeps the tracks a list from an earlier version stamped with when they were added, so updating Surco loses none', () => {
    const store = memoryStore()
    store.text = JSON.stringify({ version: 1, entries: [{ ...mark('/a.mp3'), addedAt: 1000 }] })
    expect(
      createAutoMarkPending(store)
        .of('rekordbox')
        .map((m) => m.path),
    ).toEqual(['/a.mp3'])
  })

  it('drops invalid entries on read and keeps the valid ones', () => {
    const store = memoryStore()
    store.text = JSON.stringify({
      version: 1,
      entries: [
        mark('/a.mp3'),
        { path: 3, program: 'rekordbox' },
        { path: '/b', program: 'nope' },
        null,
      ],
    })
    expect(createAutoMarkPending(store).all()).toEqual([mark('/a.mp3')])
  })
})
