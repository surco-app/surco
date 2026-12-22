import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import log from 'electron-log/main'
import { describe, expect, it, vi } from 'vitest'
import { type GridReviewEntry, gridReviewKey } from '../shared/gridReview'
import { createGridReviewStore } from './gridReviewStore'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

async function fileIn(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), 'surco-gridreviewstore-')), 'grid-reviews.json')
}

const DB = '/db/master.db'
const ref = (contentId: string, collection = DB) => ({ collection, contentId })
const key = (contentId: string, collection = DB) => gridReviewKey(ref(contentId, collection))

const entry = (over: Partial<GridReviewEntry> = {}): GridReviewEntry => ({
  collection: DB,
  contentId: 'rb:1',
  path: '/m/a.flac',
  label: 'A',
  at: 1,
  state: { kind: 'aside', reason: { kind: 'cueJump', ms: 900 } },
  ...over,
})

const adjusted = (over: Partial<GridReviewEntry> = {}): GridReviewEntry =>
  entry({
    state: {
      kind: 'adjusted',
      beforeMs: 31,
      afterMs: 2,
      zones: 1,
      was: { grid: { bpm: 128, anchorMs: 40 }, cues: [{ ms: 40, kind: 0, color: 3 }], flowId: 'f' },
      left: { grid: { bpm: 128.02, anchorMs: 12 }, cues: [{ ms: 12, kind: 0 }] },
    },
    ...over,
  })

const copiesOf = async (file: string): Promise<string[]> =>
  (await readdir(dirname(file))).filter((f) => f.startsWith(`${basename(file)}.corrupt`))

describe('createGridReviewStore', () => {
  it('keeps the grids of a batch across restarts, so none slips out of the list unreviewed', async () => {
    const file = await fileIn()
    createGridReviewStore(file).add([adjusted(), entry({ contentId: 'rb:2' })])
    expect(createGridReviewStore(file).list()).toEqual({
      entries: [adjusted(), entry({ contentId: 'rb:2' })],
      accepted: {},
    })
  })

  it('starts empty before any batch has run', async () => {
    expect(createGridReviewStore(await fileIn()).list()).toEqual({ entries: [], accepted: {} })
  })

  it('keeps one entry per track, the newest, since a second batch measured it again', async () => {
    const store = createGridReviewStore(await fileIn())
    store.add([entry(), entry({ contentId: 'rb:2' })])
    store.add([adjusted({ at: 9 })])
    expect(store.list().entries).toEqual([entry({ contentId: 'rb:2' }), adjusted({ at: 9 })])
  })

  it('keeps one entry when the same track comes twice in one batch', async () => {
    const store = createGridReviewStore(await fileIn())
    store.add([entry(), adjusted({ at: 9 })])
    expect(store.list().entries).toEqual([adjusted({ at: 9 })])
  })

  it('takes the reviewed tracks out and leaves the rest waiting', async () => {
    const store = createGridReviewStore(await fileIn())
    store.add([entry(), entry({ contentId: 'rb:2' }), entry({ contentId: 'rb:3' })])
    store.remove([ref('rb:1'), ref('rb:3'), ref('rb:none')])
    expect(store.list().entries).toEqual([entry({ contentId: 'rb:2' })])
  })

  // A content id is a row number of one database: in another it is another track.
  it('keeps apart the same content id in two collections, entry and accepted grid', async () => {
    const store = createGridReviewStore(await fileIn())
    const other = '/db/other/master.db'
    store.add([entry(), entry({ collection: other, label: 'Other' })])
    expect(store.list().entries).toEqual([entry(), entry({ collection: other, label: 'Other' })])
    store.remove([ref('rb:1', other)])
    expect(store.list().entries).toEqual([entry()])
    store.accept(ref('rb:1', other), 'fp-other')
    expect(store.list()).toEqual({
      entries: [entry()],
      accepted: { [key('rb:1', other)]: 'fp-other' },
    })
  })

  it('remembers the grid the DJ accepted and takes its entry out, so the same grid is not offered again', async () => {
    const file = await fileIn()
    const store = createGridReviewStore(file)
    store.add([entry(), entry({ contentId: 'rb:2' })])
    store.accept(ref('rb:1'), 'fp-1')
    expect(createGridReviewStore(file).list()).toEqual({
      entries: [entry({ contentId: 'rb:2' })],
      accepted: { [key('rb:1')]: 'fp-1' },
    })
  })

  it('remembers only the last grid accepted for a track', async () => {
    const store = createGridReviewStore(await fileIn())
    store.accept(ref('rb:1'), 'fp-1')
    store.accept(ref('rb:2'), 'fp-2')
    store.accept(ref('rb:1'), 'fp-3')
    expect(store.list().accepted).toEqual({ [key('rb:1')]: 'fp-3', [key('rb:2')]: 'fp-2' })
  })

  // Set aside again, or put back by the Undo of a Reviewed, the grid is once more a question
  // to the DJ: left as accepted it would be flagged in the list and waved through everywhere else.
  it('stops holding as accepted the grid of a track that is put up for review again', async () => {
    const store = createGridReviewStore(await fileIn())
    store.accept(ref('rb:1'), 'fp-1')
    store.accept(ref('rb:2'), 'fp-2')
    store.add([entry()])
    expect(store.list()).toEqual({ entries: [entry()], accepted: { [key('rb:2')]: 'fp-2' } })
  })

  it('keeps what was accepted when entries come and go', async () => {
    const store = createGridReviewStore(await fileIn())
    store.accept(ref('rb:1'), 'fp-1')
    store.add([entry({ contentId: 'rb:2' })])
    store.remove([ref('rb:2')])
    expect(store.list()).toEqual({ entries: [], accepted: { [key('rb:1')]: 'fp-1' } })
  })

  it('drops an entry or an accepted grid the file holds in a shape nothing could draw', async () => {
    const file = await fileIn()
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        entries: [entry(), { contentId: 'rb:9' }, null, { ...entry(), state: { kind: 'aside' } }],
        accepted: { [key('rb:1')]: 'fp-1', [key('rb:2')]: 7 },
      }),
    )
    expect(createGridReviewStore(file).list()).toEqual({
      entries: [entry()],
      accepted: { [key('rb:1')]: 'fp-1' },
    })
  })

  // The proposal is what the quick review draws without measuring again: lost on a rewrite,
  // every track would wait for its fit once more.
  it('keeps the proposal of an entry through add and list, at version 1', async () => {
    const file = await fileIn()
    const withProposal = entry({
      state: {
        kind: 'aside',
        reason: { kind: 'split' },
        proposed: { grid: { bpm: 128, anchorMs: 12 }, heardBpm: 128, on: 'fp-1' },
      },
    })
    createGridReviewStore(file).add([withProposal])
    expect(createGridReviewStore(file).list().entries).toEqual([withProposal])
    expect(JSON.parse(await readFile(file, 'utf8')).version).toBe(1)
  })

  it('reads a file written before proposals as it did', async () => {
    const file = await fileIn()
    const old = {
      version: 1,
      entries: [
        entry(),
        entry({ contentId: 'rb:2', state: { kind: 'aside', reason: { kind: 'split' } } }),
      ],
      accepted: { [key('rb:3')]: 'fp-3' },
    }
    await writeFile(file, JSON.stringify(old))
    expect(createGridReviewStore(file).list()).toEqual({
      entries: old.entries,
      accepted: old.accepted,
    })
  })

  it('reads a corrupt file as an empty store instead of failing every call', async () => {
    const file = await fileIn()
    await writeFile(file, '{not json')
    expect(createGridReviewStore(file).list()).toEqual({ entries: [], accepted: {} })
    expect(await copiesOf(file)).toEqual([])
  })

  it('keeps the unreadable content as a .corrupt copy before the next change, so no pending review is erased', async () => {
    const file = await fileIn()
    await writeFile(file, '{not json')
    createGridReviewStore(file).add([entry()])
    const copies = await copiesOf(file)
    expect(copies).toHaveLength(1)
    expect(await readFile(join(dirname(file), copies[0]), 'utf8')).toBe('{not json')
    expect(createGridReviewStore(file).list().entries).toEqual([entry()])
  })

  it.each([
    ['entries is not a list', { version: 1, entries: 'x', accepted: {} }],
    ['accepted is not a map', { version: 1, entries: [], accepted: ['fp'] }],
    ['accepted is missing', { version: 1, entries: [] }],
    ['the file is a bare value', null],
  ])('treats a file where %s as corrupt and keeps it aside', async (_name, content) => {
    const file = await fileIn()
    await writeFile(file, JSON.stringify(content))
    createGridReviewStore(file).accept(ref('rb:1'), 'fp-1')
    expect(await copiesOf(file)).toHaveLength(1)
    expect(createGridReviewStore(file).list().accepted).toEqual({ [key('rb:1')]: 'fp-1' })
  })

  it.each([
    ['add', (s: ReturnType<typeof createGridReviewStore>) => s.add([entry()])],
    ['remove', (s: ReturnType<typeof createGridReviewStore>) => s.remove([ref('rb:1')])],
    ['accept', (s: ReturnType<typeof createGridReviewStore>) => s.accept(ref('rb:1'), 'fp-1')],
  ])(
    'does not write on %s when the file cannot be read, since a transient failure must not wipe the list',
    async (_name, change) => {
      const file = await fileIn()
      await mkdir(file)
      vi.mocked(log.warn).mockClear()
      const store = createGridReviewStore(file)
      expect(change(store)).toBe(false)
      expect(store.list()).toEqual({ entries: [], accepted: {} })
      expect((await stat(file)).isDirectory()).toBe(true)
      expect(await readdir(dirname(file))).toEqual([basename(file)])
      expect(log.warn).toHaveBeenCalled()
    },
  )

  // The batch has just saved these grids in the program. Told the entry was kept when it was
  // not, it would say nothing, and the DJ would have grids changed with no trace of them.
  it('answers whether the change was written, and does not throw when it could not be', async () => {
    const file = await fileIn()
    const store = createGridReviewStore(file)
    expect(store.add([entry()])).toBe(true)
    expect(store.accept(ref('rb:2'), 'fp-2')).toBe(true)
    expect(store.remove([ref('rb:1')])).toBe(true)
    const nowhere = createGridReviewStore(join(dirname(file), 'gone', 'grid-reviews.json'))
    vi.mocked(log.error).mockClear()
    expect(nowhere.add([entry()])).toBe(false)
    expect(nowhere.remove([ref('rb:1')])).toBe(false)
    expect(nowhere.accept(ref('rb:1'), 'fp-1')).toBe(false)
    expect(log.error).toHaveBeenCalledTimes(3)
  })

  it('leaves no temporary file beside the store after a change', async () => {
    const file = await fileIn()
    createGridReviewStore(file).add([entry()])
    expect(await readdir(dirname(file))).toEqual([basename(file)])
  })
})

// To review is judged again on readings that arrive in the background, after a list() of the
// store: a Reviewed or a batch landing in between must not be undone by that late write.
describe('a grid review entry replaced on what it was', () => {
  const was = entry({
    state: { kind: 'aside', reason: { kind: 'noBetter', beforeMs: 22, afterMs: 18 } },
  })
  const now = entry({
    state: { kind: 'aside', reason: { kind: 'noBetter', beforeMs: 14, afterMs: 18 } },
  })

  it('is replaced where it stands, or taken out, while it is still what was read', async () => {
    const store = createGridReviewStore(await fileIn())
    store.add([was, entry({ contentId: 'rb:2' })])
    expect(store.replace(was, now)).toBe(true)
    expect(store.list().entries).toEqual([now, entry({ contentId: 'rb:2' })])
    expect(store.replace(now, null)).toBe(true)
    expect(store.list().entries).toEqual([entry({ contentId: 'rb:2' })])
  })

  it('is left alone once the entry changed since it was read', async () => {
    const store = createGridReviewStore(await fileIn())
    const newer = { ...was, at: 2 }
    store.add([newer])
    expect(store.replace(was, now)).toBe(false)
    expect(store.replace(was, null)).toBe(false)
    expect(store.list().entries).toEqual([newer])
  })

  it('is left alone once the DJ pressed Reviewed, and the grid he accepted is kept', async () => {
    const store = createGridReviewStore(await fileIn())
    store.add([was])
    store.accept(ref('rb:1'), 'fp-1')
    expect(store.replace(was, now)).toBe(false)
    expect(store.list()).toEqual({ entries: [], accepted: { [key('rb:1')]: 'fp-1' } })
  })

  // A file that holds both, as no change made here leaves it: the DJ's word still wins.
  it('is left alone while its grid is one the DJ accepted', async () => {
    const file = await fileIn()
    const both = { version: 1, entries: [was], accepted: { [key('rb:1')]: 'fp-1' } }
    await writeFile(file, JSON.stringify(both))
    const store = createGridReviewStore(file)
    expect(store.replace(was, null)).toBe(false)
    expect(store.list()).toEqual({ entries: [was], accepted: { [key('rb:1')]: 'fp-1' } })
  })

  it('never takes the place of another track', async () => {
    const store = createGridReviewStore(await fileIn())
    store.add([was])
    expect(store.replace(was, entry({ contentId: 'rb:2' }))).toBe(false)
    expect(store.list().entries).toEqual([was])
  })
})

// Revisada on a track whose analysis sits a few frames off its file answers the audio, not the
// grid: kept apart from the accepted grids, so the batch goes on working the grid and neither
// word writes over the other.
describe('a track reviewed as analysed a few frames off its file', () => {
  const shifted = entry({ state: { kind: 'aside', reason: { kind: 'shiftedAudio' } } })

  it('is remembered for the audio reviewed, across restarts, and leaves To review', async () => {
    const file = await fileIn()
    const store = createGridReviewStore(file)
    store.add([shifted, entry({ contentId: 'rb:2' })])
    expect(store.reviewAudio(ref('rb:1'), 'audio-1')).toBe(true)
    expect(createGridReviewStore(file).list()).toEqual({
      entries: [entry({ contentId: 'rb:2' })],
      accepted: {},
      audioReviewed: { [key('rb:1')]: 'audio-1' },
    })
  })

  it('keeps the grid the DJ accepted, and is kept when a grid is accepted or set aside', async () => {
    const store = createGridReviewStore(await fileIn())
    store.accept(ref('rb:1'), 'fp-1')
    store.reviewAudio(ref('rb:1'), 'audio-1')
    expect(store.list().accepted).toEqual({ [key('rb:1')]: 'fp-1' })
    store.accept(ref('rb:1'), 'fp-2')
    store.add([entry()])
    store.remove([ref('rb:1')])
    expect(store.list()).toEqual({
      entries: [],
      accepted: {},
      audioReviewed: { [key('rb:1')]: 'audio-1' },
    })
    store.reviewAudio(ref('rb:2'), 'audio-2')
    store.accept(ref('rb:2'), 'fp-2')
    expect(store.list().accepted).toEqual({ [key('rb:2')]: 'fp-2' })
    expect(store.list().audioReviewed).toEqual({
      [key('rb:1')]: 'audio-1',
      [key('rb:2')]: 'audio-2',
    })
  })

  // The Undo of that Revisada puts the entry back, and the track is once more a question.
  it('stops being remembered once the track is set aside again for that reason', async () => {
    const store = createGridReviewStore(await fileIn())
    store.reviewAudio(ref('rb:1'), 'audio-1')
    store.reviewAudio(ref('rb:2'), 'audio-2')
    store.add([shifted])
    expect(store.list()).toEqual({
      entries: [shifted],
      accepted: {},
      audioReviewed: { [key('rb:2')]: 'audio-2' },
    })
  })

  // A relocated save taken back from the queue takes back the answer it gave the track, and
  // only that: the grid accepted and what else waits in To review are the DJ's.
  it('forgets the audio of the tracks it is told, and nothing else', async () => {
    const file = await fileIn()
    const store = createGridReviewStore(file)
    store.add([entry({ contentId: 'rb:3' })])
    store.accept(ref('rb:1'), 'fp-1')
    store.reviewAudio(ref('rb:1'), 'audio-1')
    store.reviewAudio(ref('rb:2'), 'audio-2')
    expect(store.forgetAudio([ref('rb:1')])).toBe(true)
    expect(createGridReviewStore(file).list()).toEqual({
      entries: [entry({ contentId: 'rb:3' })],
      accepted: { [key('rb:1')]: 'fp-1' },
      audioReviewed: { [key('rb:2')]: 'audio-2' },
    })
  })

  it('drops a remembered audio the file holds in a shape nothing could read', async () => {
    const file = await fileIn()
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        entries: [],
        accepted: {},
        audioReviewed: { [key('rb:1')]: 7, [key('rb:2')]: 'audio-2' },
      }),
    )
    expect(createGridReviewStore(file).list()).toEqual({
      entries: [],
      accepted: {},
      audioReviewed: { [key('rb:2')]: 'audio-2' },
    })
  })
})
