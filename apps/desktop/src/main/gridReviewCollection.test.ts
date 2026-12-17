import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { type GridReviewEntry, gridReviewKey } from '../shared/gridReview'
import { underTheOpenCollection } from './gridReviewCollection'
import { createGridReviewStore } from './gridReviewStore'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

const FOUND = '/home/Library/Pioneer/rekordbox/master.db'
const OTHER = '/elsewhere/master.db'

const entry = (collection: string, contentId = '103'): GridReviewEntry => ({
  collection,
  contentId,
  path: '/m/a.flac',
  label: 'A',
  at: 1,
  state: { kind: 'aside', reason: { kind: 'cueJump', ms: 900 } },
})

async function setup(configured = '') {
  const file = join(await mkdtemp(join(tmpdir(), 'surco-gridreviewcollection-')), 'r.json')
  const setting = { configured }
  const store = underTheOpenCollection(createGridReviewStore(file), {
    configured: () => setting.configured,
    found: () => FOUND,
  })
  return { store, setting }
}

// The renderer names a collection by what Settings holds, and an empty setting is the
// collection rekordbox keeps in its own place. Choosing that very file in Settings named
// the same collection another way: every entry and accepted grid stopped being this one's.
describe('underTheOpenCollection', () => {
  it('hands back under the setting of now what was kept before the DJ chose the found collection', async () => {
    const { store, setting } = await setup()
    store.add([entry('')])
    store.accept({ collection: '', contentId: '104' }, 'g4')
    setting.configured = FOUND
    expect(store.list().entries.map((e) => e.collection)).toEqual([FOUND])
    expect(store.list().accepted).toEqual({
      [gridReviewKey({ collection: FOUND, contentId: '104' })]: 'g4',
    })
  })

  it('hands back under the setting of now the audio of a Revisada kept before', async () => {
    const { store, setting } = await setup()
    store.reviewAudio({ collection: '', contentId: '104' }, 'audio-4')
    setting.configured = FOUND
    store.reviewAudio({ collection: FOUND, contentId: '105' }, 'audio-5')
    expect(store.list().audioReviewed).toEqual({
      [gridReviewKey({ collection: FOUND, contentId: '104' })]: 'audio-4',
      [gridReviewKey({ collection: FOUND, contentId: '105' })]: 'audio-5',
    })
  })

  it('forgets the audio of a Revisada kept before, told under the setting of now', async () => {
    const { store, setting } = await setup()
    store.reviewAudio({ collection: '', contentId: '104' }, 'audio-4')
    setting.configured = FOUND
    expect(store.forgetAudio([{ collection: FOUND, contentId: '104' }])).toBe(true)
    expect(store.list().audioReviewed ?? {}).toEqual({})
  })

  it('finds them again to change them, and back under an empty setting', async () => {
    const { store, setting } = await setup()
    store.add([entry('')])
    setting.configured = FOUND
    store.add([{ ...entry(FOUND), at: 2 }])
    expect(store.list().entries.map((e) => e.at)).toEqual([2])
    setting.configured = ''
    expect(store.list().entries.map((e) => e.collection)).toEqual([''])
    expect(store.remove([{ collection: '', contentId: '103' }])).toBe(true)
    expect(store.list().entries).toEqual([])
  })

  // The re-judgement of To review hands back the entry as list() showed it, under today's name.
  it('replaces an entry shown under the setting of now', async () => {
    const { store, setting } = await setup()
    store.add([entry('')])
    setting.configured = FOUND
    const [shown] = store.list().entries
    expect(store.replace(shown, { ...shown, at: 2 })).toBe(true)
    expect(store.list().entries).toEqual([{ ...entry(FOUND), at: 2 }])
  })

  // Track 103 of another database is another track.
  it('keeps apart what belongs to a collection kept elsewhere', async () => {
    const { store, setting } = await setup(OTHER)
    store.add([entry(OTHER)])
    setting.configured = ''
    expect(store.list().entries.map((e) => e.collection)).toEqual([OTHER])
    setting.configured = FOUND
    expect(store.list().entries.map((e) => e.collection)).toEqual([OTHER])
  })

  it('leaves alone the tracks of programs with no collection found by itself', async () => {
    const { store, setting } = await setup()
    store.add([entry('', 'traktor:/m/a.flac')])
    setting.configured = FOUND
    expect(store.list().entries.map((e) => e.collection)).toEqual([''])
  })
})
