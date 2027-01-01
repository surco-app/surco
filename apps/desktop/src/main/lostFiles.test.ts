import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CollectionTrack } from '../shared/types'
import { createLostFiles, type LostFilesDeps } from './lostFiles'
import type { RemovalStep } from './removeEverywhere'
import { inDiskQueue } from './sourceStat'

const SLOW_SHARE = '/Volumes/surco-slow-share'
const slow = vi.hoisted(() => ({ read: 0, wait: null as Promise<void> | null }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...real,
    readdir: async (...args: Parameters<typeof real.readdir>) => {
      if (!String(args[0]).startsWith(SLOW_SHARE)) return real.readdir(...args)
      await (slow.wait ?? new Promise((done) => setTimeout(done, 5)))
      slow.read++
      return []
    },
  }
})

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'surco-lost-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const put = (...parts: string[]): string => {
  const file = join(dir, ...parts)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, 'audio')
  return file
}

const track = (id: string, path: string | null, extra: Partial<CollectionTrack> = {}) => ({
  contentId: id,
  path,
  title: `Title ${id}`,
  artist: 'Marea',
  durationSec: 300,
  ...extra,
})

function lost(rows: CollectionTrack[], deps: Partial<LostFilesDeps> = {}) {
  const library = { rows }
  const files = createLostFiles({
    collection: async () => library.rows,
    waiting: () => new Set(),
    taken: () => [],
    canWrite: () => true,
    canRemove: () => false,
    whenIdle: async () => {},
    follow: () => {},
    durationOf: async () => 300.4,
    tagsOf: async () => ({ title: '', artist: '' }),
    repoint: async (_program, moves) => {
      library.rows = library.rows.map((r) => ({
        ...r,
        path: moves.find((m) => m.from === r.path)?.to ?? r.path,
      }))
    },
    ...deps,
  })
  return { files, library }
}

describe('the tracks of a library whose file is gone', () => {
  it('lists them and leaves out the ones on disk and the ones with no file of their own', async () => {
    const { files } = lost([
      track('1', put('music', 'here.mp3')),
      track('2', join(dir, 'music', 'gone.mp3')),
      track('3', join(dir, 'no such folder', 'gone.mp3')),
      track('4', null),
      track('5', 'netsearch://td123'),
      track('6', ''),
    ])
    const { tracks, away } = await files.list('engine')
    expect(tracks.map((t) => t.contentId)).toEqual(['2', '3'])
    expect(away).toBe(0)
  })

  // A NAS stores names decomposed and a program may keep them composed: one file, two spellings.
  it('takes a file spelled another way as there', async () => {
    put('Música.mp3'.normalize('NFD'))
    const { files } = lost([track('1', join(dir, 'MÚSICA.mp3'.normalize('NFC')))])
    expect((await files.list('engine')).tracks).toEqual([])
  })

  // An unplugged drive would otherwise fill the list with every track it holds.
  it('counts the tracks of a drive that is not there apart', async () => {
    const { files } = lost([track('1', '/Volumes/surco-no-such-drive/a.mp3')])
    expect(await files.list('engine')).toEqual({ tracks: [], away: 1 })
  })

  // The DJ is in front of the window: behind the tags and the waves of a list still filling in,
  // a library of 2,200 folders on a NAS took over a minute instead of twenty seconds.
  it('looks for the files before what the app reads of the same drive in the background', async () => {
    let read = 0
    const background = Promise.all(
      Array.from({ length: 30 }, () =>
        inDiskQueue('/Volumes/surco-no-such-drive/a.mp3', async () => {
          await new Promise((r) => setTimeout(r, 5))
          read++
        }),
      ),
    )
    const { files } = lost([track('1', '/Volumes/surco-no-such-drive/a.mp3')])
    await files.list('engine')
    expect(read).toBeLessThan(10)
    await background
  })

  // Files dropped from the same NAS would otherwise wait for the whole library to be looked at.
  // Closing the window stops no search, so opening it again adds a second one to the first.
  it.each([
    ['one search', 1],
    ['a second one over it', 2],
  ])('leaves the rest of the app a turn during %s', async (_, searches) => {
    slow.read = 0
    const { files } = lost(
      Array.from({ length: 60 }, (_, i) => track(String(i), `${SLOW_SHARE}/${i}/a.mp3`)),
    )
    const listing = Promise.all(Array.from({ length: searches }, () => files.list('engine')))
    await new Promise((r) => setTimeout(r, 0))
    let before = 0
    await inDiskQueue(`${SLOW_SHARE}/dropped.mp3`, async () => {
      before = slow.read
    })
    await listing
    expect(slow.read).toBe(60 * searches)
    expect(before).toBeLessThan(15)
  })

  it('reads the library on the system disk while a share does not answer', async () => {
    let answer = (): void => {}
    slow.wait = new Promise((done) => {
      answer = done
    })
    const away = lost([1, 2, 3].map((n) => track(String(n), `${SLOW_SHARE}/${n}/a.mp3`)))
    const stuck = away.files.list('traktor')
    const { files } = lost([track('1', join(dir, 'gone.mp3'))])
    const read = files.list('engine').then(({ tracks }) => tracks.length)
    const late = new Promise((done) => setTimeout(() => done('waiting'), 200))
    expect(await Promise.race([read, late])).toBe(1)
    answer()
    slow.wait = null
    await stuck
  })

  // Nothing stops the search of a window closed early, and the next one is of another program.
  it('takes turns with a long search still going', async () => {
    slow.read = 0
    const library = (folders: number) =>
      Array.from({ length: folders }, (_, i) => track(String(i), `${SLOW_SHARE}/${i}/a.mp3`))
    const long = lost(library(60)).files.list('traktor')
    await new Promise((r) => setTimeout(r, 0))
    await lost(library(2)).files.list('engine')
    expect(slow.read).toBeLessThan(15)
    await long
  })

  it('marks the ones whose new file waits for the program to close', async () => {
    const gone = join(dir, 'gone.mp3')
    const { files } = lost([track('1', gone)], { waiting: () => new Set([gone]) })
    expect((await files.list('engine')).tracks[0].waiting).toBe(true)
  })
})

describe('looking for the files in a folder', () => {
  const search = async (
    rows: CollectionTrack[],
    deps: Partial<LostFilesDeps> = {},
  ): Promise<Record<string, unknown>> =>
    (await lost(rows, deps).files.search('engine', join(dir, 'new'))).matches

  it('finds the one file with the same name and length, however deep', async () => {
    const path = put('new', 'a', 'b', 'Song.mp3')
    expect(await search([track('1', join(dir, 'old', 'song.mp3'))])).toEqual({
      1: { state: 'found', path },
    })
  })

  // On a NAS with 2,200 folders looking at them all again made the DJ wait twice.
  it('looks once at the folders the list has just read', async () => {
    slow.read = 0
    const { files } = lost([
      track('1', `${SLOW_SHARE}/old/song.mp3`),
      track('2', `${SLOW_SHARE}/other/b.mp3`),
    ])
    await files.list('engine')
    const song = put('new', 'song.mp3')
    const { matches } = await files.search('engine', dir)
    expect(matches['1']).toEqual({ state: 'found', path: song })
    expect(slow.read).toBe(2)
  })

  it('says there is none, with the same song in another format too', async () => {
    put('new', 'song.flac')
    expect(await search([track('1', join(dir, 'old', 'song.mp3'))])).toEqual({
      1: { state: 'none' },
    })
  })

  // Any of these would put the track's cues and grid over another recording.
  it.each([
    ['another length', { durationOf: async () => 304 }, {}],
    ['a length nobody can read', { durationOf: async () => null }, {}],
    ['a track whose length the program does not know', {}, { durationSec: undefined }],
    [
      'the title and the artist of another song',
      { tagsOf: async () => ({ title: 'X', artist: 'Y' }) },
      {},
    ],
  ])('does not take a file with %s', async (_name, deps, extra) => {
    put('new', '01.mp3')
    expect(await search([track('1', join(dir, 'old', '01.mp3'), extra)], deps)).toEqual({
      1: { state: 'different' },
    })
  })

  it('takes a file whose title alone was changed in the program', async () => {
    put('new', '01.mp3')
    const deps = { tagsOf: async () => ({ title: 'Before', artist: 'MAREA' }) }
    expect(await search([track('1', join(dir, 'old', '01.mp3'))], deps)).toMatchObject({
      1: { state: 'found' },
    })
  })

  // With no artist to compare, the title is all there is to tell two songs apart.
  it.each([
    ['the track', { artist: '' }, 'Y'],
    ['the file', {}, ''],
  ])('does not take another title when %s has no artist', async (_name, extra, artist) => {
    put('new', '01.mp3')
    const deps = { tagsOf: async () => ({ title: 'Outro', artist }) }
    expect(await search([track('1', join(dir, 'old', '01.mp3'), extra)], deps)).toEqual({
      1: { state: 'different' },
    })
  })

  // A conversion waiting for the program to close: the library does not list its file yet.
  it('does not take a file promised to another track', async () => {
    const path = put('new', 'song.mp3')
    const deps = { taken: () => [path] }
    expect(await search([track('1', join(dir, 'old', 'song.mp3'))], deps)).toEqual({
      1: { state: 'used' },
    })
  })

  // A second copy could be in the part nobody read, and then this one is not the only one.
  it.skipIf(process.platform === 'win32')(
    'finds nothing in a folder it cannot read whole',
    async () => {
      put('new', 'a', 'song.mp3')
      const shut = dirname(put('new', 'b', 'song.mp3'))
      chmodSync(shut, 0o000)
      try {
        const { files } = lost([track('1', join(dir, 'old', 'song.mp3'))])
        expect(await files.search('engine', join(dir, 'new'))).toEqual({
          folder: join(dir, 'new'),
          matches: {},
          unread: shut,
        })
        expect(await files.repair('engine', ['1'])).toEqual({ 1: 'failed' })
      } finally {
        chmodSync(shut, 0o755)
      }
    },
  )

  it('does not choose between two files', async () => {
    put('new', 'a', 'song.mp3')
    put('new', 'b', 'song.mp3')
    expect(await search([track('1', join(dir, 'old', 'song.mp3'))])).toEqual({
      1: { state: 'several' },
    })
  })

  it('does not give one file to two tracks', async () => {
    put('new', 'song.mp3')
    expect(
      await search([
        track('1', join(dir, 'old', 'song.mp3')),
        track('2', join(dir, 'older', 'song.mp3')),
      ]),
    ).toEqual({ 1: { state: 'several' }, 2: { state: 'several' } })
  })

  it('does not take a file another track already plays', async () => {
    const path = put('new', 'song.mp3')
    expect(await search([track('1', join(dir, 'old', 'song.mp3')), track('2', path)])).toEqual({
      1: { state: 'used' },
    })
  })
})

describe('repairing', () => {
  const gone = () => track('1', join(dir, 'old', 'song.mp3'))

  it('points the track at the file found and says so once the library holds it', async () => {
    const path = put('new', 'song.mp3')
    const { files, library } = lost([gone()])
    await files.search('engine', join(dir, 'new'))
    expect(await files.repair('engine', ['1'])).toEqual({ 1: 'repaired' })
    expect(library.rows[0].path).toBe(path)
  })

  // Traktor, Serato and VirtualDJ know a track by its file: repaired, it has another id.
  it('knows a repaired track whose id changed with its file', async () => {
    const path = put('new', 'song.mp3')
    const rows = [gone()]
    const { files } = lost([], {
      collection: async () => rows,
      repoint: async () => {
        rows[0] = { ...rows[0], contentId: `serato:${path}`, path }
      },
    })
    await files.search('serato', join(dir, 'new'))
    expect(await files.repair('serato', ['1'])).toEqual({ 1: 'repaired' })
  })

  it('says it waits while the program is open', async () => {
    put('new', 'song.mp3')
    const held = new Set<string>()
    const { files } = lost([gone()], {
      waiting: () => held,
      repoint: async (_program, moves) => {
        for (const m of moves) held.add(m.from)
      },
    })
    await files.search('engine', join(dir, 'new'))
    expect(await files.repair('engine', ['1'])).toEqual({ 1: 'waiting' })
  })

  it('says it failed when the library still holds the old file', async () => {
    put('new', 'song.mp3')
    const { files } = lost([gone()], { repoint: async () => {} })
    await files.search('engine', join(dir, 'new'))
    expect(await files.repair('engine', ['1'])).toEqual({ 1: 'failed' })
  })

  // The window names tracks, never files: only what a search of that program found is written.
  it('writes nothing for a track no search of that program found', async () => {
    put('new', 'song.mp3')
    const moves: unknown[] = []
    const { files } = lost([gone()], { repoint: async (_p, m) => void moves.push(...m) })
    expect(await files.repair('engine', ['1'])).toEqual({ 1: 'failed' })
    await files.search('traktor', join(dir, 'new'))
    expect(await files.repair('engine', ['1'])).toEqual({ 1: 'failed' })
    expect(moves).toEqual([])
  })

  // The search may have been left open while the DJ put things back by hand.
  it('writes nothing when the old file is back or the new one left', async () => {
    const found = put('new', 'song.mp3')
    const moves: unknown[] = []
    const { files } = lost([gone()], { repoint: async (_p, m) => void moves.push(...m) })
    await files.search('engine', join(dir, 'new'))
    const back = put('old', 'song.mp3')
    expect(await files.repair('engine', ['1'])).toEqual({ 1: 'failed' })
    rmSync(back)
    rmSync(found)
    expect(await files.repair('engine', ['1'])).toEqual({ 1: 'failed' })
    expect(moves).toEqual([])
  })

  // Traktor may be read where it was detected and written only where the DJ chose. Queued with
  // nowhere to land, the repair would wait forever.
  it('sends nothing to a library it cannot write, and says so in the list', async () => {
    put('new', 'song.mp3')
    const moves: unknown[] = []
    const { files } = lost([gone()], {
      canWrite: () => false,
      repoint: async (_p, m) => void moves.push(...m),
    })
    expect((await files.list('traktor')).readOnly).toBe(true)
    await files.search('traktor', join(dir, 'new'))
    expect(await files.repair('traktor', ['1'])).toEqual({ 1: 'failed' })
    expect(moves).toEqual([])
  })

  it('writes nothing when the file was promised to another track after the search', async () => {
    const path = put('new', 'song.mp3')
    const taken: string[] = []
    const { files } = lost([gone()], { taken: () => taken })
    await files.search('engine', join(dir, 'new'))
    taken.push(path)
    expect(await files.repair('engine', ['1'])).toEqual({ 1: 'failed' })
  })

  // Prepare and Matching keep tracks by their file, and would lose the ones repaired.
  it('tells what Surco keeps by file where the track went, and only once it goes', async () => {
    const to = put('new', 'song.mp3')
    const followed: unknown[] = []
    const follow = (moves: unknown[]) => void followed.push(...moves)
    const refused = lost([gone()], { follow, repoint: async () => {} }).files
    await refused.search('engine', join(dir, 'new'))
    await refused.repair('engine', ['1'])
    expect(followed).toEqual([])
    const { files } = lost([gone()], { follow })
    await files.search('engine', join(dir, 'new'))
    await files.repair('engine', ['1'])
    expect(followed).toEqual([{ from: join(dir, 'old', 'song.mp3'), to }])
  })
})

// The DJ who tidies a folder into subfolders has the files right there: asking first for a
// folder made them look for a place Surco already knew.
describe('looking first where the files were', () => {
  it('finds a file moved to a subfolder of its old folder, or to the old folder of another', async () => {
    const { files } = lost([
      track('1', join(dir, 'a', 'one.mp3')),
      track('2', join(dir, 'b', 'two.mp3')),
      track('3', join(dir, 'b', 'three.mp3')),
    ])
    const one = put('a', 'House', 'one.mp3')
    const two = put('a', 'two.mp3')
    put('b', 'other.mp3')
    expect((await files.searchBefore('engine', ['1', '2', '3'])).matches).toEqual({
      1: { state: 'found', path: one },
      2: { state: 'found', path: two },
      3: { state: 'none' },
    })
  })

  it('says nothing of a track whose old folder is gone, as it looked nowhere for it', async () => {
    const { files } = lost([track('1', join(dir, 'gone', 'one.mp3'))])
    expect((await files.searchBefore('engine', ['1'])).matches).toEqual({})
  })

  it('looks only for the tracks asked, and still not between two that claim one file', async () => {
    const { files } = lost([
      track('1', join(dir, 'a', 'one.mp3')),
      track('2', join(dir, 'b', 'one.mp3')),
      track('3', join(dir, 'a', 'three.mp3')),
    ])
    put('a', 'x', 'one.mp3')
    put('a', 'x', 'three.mp3')
    expect((await files.searchBefore('engine', ['1'])).matches).toEqual({
      1: { state: 'several' },
    })
  })

  // A library with files loose at the top of a drive would have the whole drive walked.
  it('does not walk a whole drive for a file that was at its top', async () => {
    const { files } = lost([track('1', '/surco-no-such-song.mp3')])
    expect((await files.searchBefore('engine', ['1'])).matches).toEqual({})
  })

  // The window closed on a slow search and opened again on other tracks: what it shows then is
  // what the repair must hold, however late the first search ends.
  it('leaves the last search in charge when an earlier one is slower to read the library', async () => {
    let release = (): void => {}
    const held = new Promise<void>((done) => (release = done))
    let reads = 0
    const rows = [track('1', join(dir, 'a', 'one.mp3')), track('2', join(dir, 'a', 'two.mp3'))]
    const repoint = vi.fn<LostFilesDeps['repoint']>(async () => {})
    const { files } = lost(rows, {
      repoint,
      collection: async () => {
        if (reads++ === 0) await held
        return rows
      },
    })
    put('a', 'x', 'one.mp3')
    const two = put('a', 'x', 'two.mp3')
    const first = files.searchBefore('engine', ['1'])
    await files.searchBefore('engine', ['2'])
    release()
    await first
    await files.repair('engine', ['1', '2'])
    expect(repoint).toHaveBeenCalledWith('engine', [{ from: rows[1].path, to: two }])
  })

  it('keeps what it found while the DJ looks for the rest in another folder', async () => {
    const { files, library } = lost([
      track('1', join(dir, 'a', 'one.mp3')),
      track('2', join(dir, 'a', 'two.mp3')),
    ])
    const one = put('a', 'x', 'one.mp3')
    const two = put('new', 'two.mp3')
    await files.searchBefore('engine', ['1', '2'])
    await files.search('engine', join(dir, 'new'), ['2'])
    expect(await files.repair('engine', ['1', '2'])).toEqual({ 1: 'repaired', 2: 'repaired' })
    expect(library.rows.map((r) => r.path)).toEqual([one, two])
  })

  it('opens the folder picker at the closest folder that is still there', async () => {
    const { files } = lost([track('1', join(dir, 'a', 'b', 'c', 'one.mp3'))])
    mkdirSync(join(dir, 'a'))
    expect(await files.folderNear('engine', ['1'])).toBe(join(dir, 'a'))
  })
})

describe('taking out of the library the tracks whose file is gone', () => {
  const removal = (over: Partial<RemovalStep> = {}) => ({
    ready: vi.fn<RemovalStep['ready']>(async () => true),
    run: vi.fn<RemovalStep['run']>(async (paths) => paths.map(() => 'removed' as const)),
    ...over,
  })

  // The list can be minutes old: a drive plugged in or a file put back since then is not lost,
  // and its cues would go for nothing.
  it('looks at the disk again and leaves the ones whose file came back', async () => {
    const back = join(dir, 'music', 'back.mp3')
    const gone = join(dir, 'music', 'gone.mp3')
    const step = removal()
    const { files } = lost([track('1', back), track('2', gone), track('3', put('music', 'on.mp3'))])
    await files.list('engine')
    put('music', 'back.mp3')
    expect(await files.remove('engine', ['1', '2', '3'], step)).toEqual(['2'])
    expect(step.run).toHaveBeenCalledWith([gone])
  })

  it('takes out nothing on a drive that is not there', async () => {
    const step = removal()
    const { files } = lost([track('1', '/Volumes/surco-no-such-drive/a.mp3')])
    expect(await files.remove('engine', ['1'], step)).toEqual([])
    expect(step.ready).not.toHaveBeenCalled()
  })

  it('writes nothing when the program was not closed', async () => {
    const step = removal({ ready: vi.fn(async () => false) })
    const { files } = lost([track('1', join(dir, 'gone.mp3'))])
    expect(await files.remove('engine', ['1'], step)).toEqual([])
    expect(step.run).not.toHaveBeenCalled()
  })

  it('says only the tracks the library let go of', async () => {
    const step = removal({ run: vi.fn(async () => ['removed', 'failed'] as const as never) })
    const { files } = lost([track('1', join(dir, 'a.mp3')), track('2', join(dir, 'b.mp3'))])
    expect(await files.remove('engine', ['1', '2'], step)).toEqual(['1'])
  })

  it('offers it only where Surco can take a track out', async () => {
    const { files } = lost([], { canRemove: (program) => program === 'engine' })
    expect(await files.list('engine')).toMatchObject({ removable: true })
    expect(await files.list('rekordbox')).not.toHaveProperty('removable')
  })

  it('does not offer it while the library has nowhere to be written', async () => {
    const { files } = lost([], { canRemove: () => true, canWrite: () => false })
    expect(await files.list('traktor')).not.toHaveProperty('removable')
  })
})

describe('counting them while the DJ is away', () => {
  // A NAS answers a listing at a time: one asked for while the DJ works holds up their covers.
  it('asks for one folder at a time and for none while the DJ is back', async () => {
    let back: () => void = () => {}
    const turns = [Promise.resolve(), Promise.resolve(), new Promise<void>((r) => (back = r))]
    const { files } = lost(
      ['a', 'b', 'c'].map((f) => track(f, join(SLOW_SHARE, f, 'gone.mp3'))),
      { whenIdle: () => turns.shift() ?? Promise.resolve() },
    )
    slow.read = 0
    const counting = files.listIdle('engine')
    await vi.waitFor(() => expect(slow.read).toBe(1))
    await new Promise((done) => setTimeout(done, 40))
    expect(slow.read).toBe(1)
    back()
    expect((await counting).tracks).toHaveLength(3)
  })

  // It may end long after the DJ opened the list, with folders read before it was.
  it('leaves what the list just shown knows of the disk alone', async () => {
    const file = join(dir, 'music', 'late.mp3')
    put('music', 'other.mp3')
    let last: () => void = () => {}
    const turns = [Promise.resolve(), new Promise<void>((r) => (last = r))]
    const { files } = lost([track('1', file)], {
      whenIdle: () => turns.shift() ?? Promise.resolve(),
    })
    const counting = files.listIdle('engine')
    expect((await files.list('engine')).tracks).toHaveLength(1)
    put('music', 'late.mp3')
    last()
    expect((await counting).tracks).toHaveLength(0)
    put('found', 'late.mp3')
    const { matches } = await files.search('engine', join(dir, 'found'))
    expect(matches).toHaveProperty('1')
  })
})

// A renamed file is never found by its name: the DJ says which one it is.
describe('giving a track the file the DJ picked', () => {
  it('repairs it with a file of another name', async () => {
    const picked = put('new', 'renamed.mp3')
    const { files, library } = lost([track('1', join(dir, 'old', 'song.mp3'))])
    expect(await files.choose('engine', '1', picked)).toEqual({ state: 'found', path: picked })
    expect(await files.repair('engine', ['1'])).toEqual({ 1: 'repaired' })
    expect(library.rows[0].path).toBe(picked)
  })

  // Its cues sit at the times of the old audio: the DJ decides, knowing it.
  it('says how long the file is when the lengths do not match, and still takes it', async () => {
    const picked = put('new', 'renamed.mp3')
    const { files } = lost([track('1', join(dir, 'old', 'song.mp3'))], {
      durationOf: async () => 242,
    })
    expect(await files.choose('engine', '1', picked)).toEqual({
      state: 'found',
      path: picked,
      otherLengthSec: 242,
    })
    expect(await files.repair('engine', ['1'])).toEqual({ 1: 'repaired' })
  })

  it('refuses a file another track plays and one that is no audio', async () => {
    const used = put('new', 'used.mp3')
    const broken = put('new', 'broken.mp3')
    const { files } = lost([track('1', join(dir, 'old', 'song.mp3')), track('2', used)], {
      durationOf: async (path) => (path === broken ? null : 300),
    })
    expect(await files.choose('engine', '1', used)).toEqual({ state: 'used' })
    expect(await files.choose('engine', '1', broken)).toEqual({ state: 'unread' })
    expect(await files.repair('engine', ['1'])).toEqual({ 1: 'failed' })
  })

  it('takes back the file picked before when the new one will not do', async () => {
    const good = put('new', 'renamed.mp3')
    const used = put('new', 'used.mp3')
    const { files } = lost([track('1', join(dir, 'old', 'song.mp3')), track('2', used)])
    await files.choose('engine', '1', good)
    await files.choose('engine', '1', used)
    expect(await files.repair('engine', ['1'])).toEqual({ 1: 'failed' })
  })
})
