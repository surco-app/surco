import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ipcMain } from 'electron'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

import { type GridReviewEntry, gridReviewKey } from '../shared/gridReview'
import { registerGridReviewIpc } from './gridReviewIpc'
import { createGridReviewStore } from './gridReviewStore'

function handler(channel: string): (...args: unknown[]) => unknown {
  const call = [...vi.mocked(ipcMain.handle).mock.calls].reverse().find(([n]) => n === channel)
  if (!call) throw new Error(`${channel} not registered`)
  return call[1] as (...args: unknown[]) => unknown
}

const DB = '/db/master.db'
const ref = (contentId: string) => ({ collection: DB, contentId })
const key = (contentId: string) => gridReviewKey(ref(contentId))

const entry = (contentId = 'rb:1'): GridReviewEntry => ({
  collection: DB,
  contentId,
  path: '/m/a.flac',
  label: 'A',
  at: 1,
  state: { kind: 'aside', reason: { kind: 'cueJump', ms: 900 } },
})

async function setup() {
  const store = createGridReviewStore(join(await mkdtemp(join(tmpdir(), 'surco-gripc-')), 'g.json'))
  const changed = vi.fn()
  registerGridReviewIpc(store, changed)
  return { store, changed }
}

describe('registerGridReviewIpc', () => {
  it('lists what the store holds, so the renderer can draw To review', async () => {
    const { store, changed } = await setup()
    store.add([entry()])
    store.accept(ref('rb:2'), 'fp-2')
    expect(await handler('gridReviews:list')({})).toEqual({
      entries: [entry()],
      accepted: { [key('rb:2')]: 'fp-2' },
    })
    expect(changed).not.toHaveBeenCalled()
  })

  it('adds the entries of a batch and tells every window, so an open list shows them at once', async () => {
    const { changed } = await setup()
    await handler('gridReviews:add')({}, [entry(), entry('rb:2')])
    expect(await handler('gridReviews:list')({})).toEqual({
      entries: [entry(), entry('rb:2')],
      accepted: {},
    })
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('keeps the good entries of a batch when one of them is malformed, so a bad one costs no review', async () => {
    const { changed } = await setup()
    await handler('gridReviews:add')({}, [entry(), { contentId: 'rb:2' }, null, entry('rb:3')])
    expect(await handler('gridReviews:list')({})).toEqual({
      entries: [entry(), entry('rb:3')],
      accepted: {},
    })
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('ignores an add that carries no valid entry, so a bad call cannot corrupt the store', async () => {
    const { changed } = await setup()
    await handler('gridReviews:add')({}, entry())
    await handler('gridReviews:add')({}, [{ contentId: 7 }])
    await handler('gridReviews:add')({}, [])
    await handler('gridReviews:add')({}, null)
    expect(await handler('gridReviews:list')({})).toEqual({ entries: [], accepted: {} })
    expect(changed).not.toHaveBeenCalled()
  })

  // The renderer has to know: a batch whose entries were not kept says so to the DJ.
  it('answers each change with whether the store wrote it, and tells no window of one it did not', async () => {
    const { changed } = await setup()
    expect(await handler('gridReviews:add')({}, [entry()])).toBe(true)
    expect(await handler('gridReviews:accept')({}, ref('rb:2'), 'fp-2')).toBe(true)
    expect(await handler('gridReviews:remove')({}, [ref('rb:1')])).toBe(true)
    expect(changed).toHaveBeenCalledTimes(3)
    const refusing = {
      list: vi.fn(),
      add: () => false,
      remove: () => false,
      accept: () => false,
      reviewAudio: () => false,
      forgetAudio: () => false,
      replace: () => false,
    }
    const unheard = vi.fn()
    registerGridReviewIpc(refusing, unheard)
    expect(await handler('gridReviews:add')({}, [entry()])).toBe(false)
    expect(await handler('gridReviews:accept')({}, ref('rb:2'), 'fp-2')).toBe(false)
    expect(await handler('gridReviews:remove')({}, [ref('rb:1')])).toBe(false)
    expect(await handler('gridReviews:add')({}, 'nonsense')).toBe(false)
    expect(unheard).not.toHaveBeenCalled()
  })

  it('removes the tracks named and tells every window', async () => {
    const { store, changed } = await setup()
    store.add([entry(), entry('rb:2')])
    await handler('gridReviews:remove')({}, [ref('rb:1')])
    expect(store.list().entries).toEqual([entry('rb:2')])
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('ignores a remove that does not name tracks', async () => {
    const { store, changed } = await setup()
    store.add([entry()])
    await handler('gridReviews:remove')({}, ref('rb:1'))
    await handler('gridReviews:remove')({}, ['rb:1'])
    await handler('gridReviews:remove')({}, [ref('rb:1'), 7])
    await handler('gridReviews:remove')({}, [ref('rb:1'), ref('')])
    await handler('gridReviews:remove')({}, [{ contentId: 'rb:1' }])
    await handler('gridReviews:remove')({}, [])
    await handler('gridReviews:remove')({}, undefined)
    expect(store.list().entries).toEqual([entry()])
    expect(changed).not.toHaveBeenCalled()
  })

  it('accepts a grid, which closes its entry and tells every window', async () => {
    const { store, changed } = await setup()
    store.add([entry()])
    await handler('gridReviews:accept')({}, ref('rb:1'), 'fp-1')
    expect(store.list()).toEqual({ entries: [], accepted: { [key('rb:1')]: 'fp-1' } })
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('ignores an accept without a track or without a grid, which would close a review for nothing', async () => {
    const { store, changed } = await setup()
    store.add([entry()])
    await handler('gridReviews:accept')({}, ref('rb:1'), '')
    await handler('gridReviews:accept')({}, ref(''), 'fp-1')
    await handler('gridReviews:accept')({}, ref('rb:1'))
    await handler('gridReviews:accept')({}, 'rb:1', 'fp-1')
    await handler('gridReviews:accept')({}, { contentId: 'rb:1' }, 'fp-1')
    await handler('gridReviews:accept')({}, ref('rb:1'), { fp: 1 })
    expect(store.list()).toEqual({ entries: [entry()], accepted: {} })
    expect(changed).not.toHaveBeenCalled()
  })

  it('remembers the audio of a Revisada, which closes its entry and tells every window', async () => {
    const { store, changed } = await setup()
    store.add([entry()])
    expect(await handler('gridReviews:reviewAudio')({}, ref('rb:1'), 'audio-1')).toBe(true)
    expect(store.list()).toEqual({
      entries: [],
      accepted: {},
      audioReviewed: { [key('rb:1')]: 'audio-1' },
    })
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('ignores a Revisada without a track or without an audio, which would close a review for nothing', async () => {
    const { store, changed } = await setup()
    store.add([entry()])
    await handler('gridReviews:reviewAudio')({}, ref('rb:1'), '')
    await handler('gridReviews:reviewAudio')({}, ref(''), 'audio-1')
    await handler('gridReviews:reviewAudio')({}, 'rb:1', 'audio-1')
    await handler('gridReviews:reviewAudio')({}, ref('rb:1'), { audio: 1 })
    expect(store.list()).toEqual({ entries: [entry()], accepted: {} })
    expect(changed).not.toHaveBeenCalled()
  })
})

describe('gridReviews:replace', () => {
  it('replaces an entry still as the renderer read it, tells the windows, and refuses anything malformed', async () => {
    const { store, changed } = await setup()
    store.add([entry()])
    const next = { ...entry(), at: 2 }
    expect(handler('gridReviews:replace')({}, null, next)).toBe(false)
    expect(handler('gridReviews:replace')({}, entry(), { ...entry(), at: 'now' })).toBe(false)
    expect(changed).not.toHaveBeenCalled()
    expect(handler('gridReviews:replace')({}, entry(), next)).toBe(true)
    expect(changed).toHaveBeenCalledTimes(1)
    expect(handler('gridReviews:replace')({}, next, null)).toBe(true)
    expect(store.list().entries).toEqual([])
  })
})
