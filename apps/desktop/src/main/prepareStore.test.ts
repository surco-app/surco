import { mkdir, mkdtemp, readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createPrepareStore, followPrepared } from './prepareStore'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

async function fileIn(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), 'surco-preparestore-')), 'prepare.json')
}

const a = { contentId: 'engine:1', path: '/m/a.flac' }
const b = { contentId: 'engine:2', path: '/m/b.flac' }
const t = { contentId: 'traktor:1', path: '/m/t.flac' }

const paths = (list: { path: string }[] | undefined): string[] => (list ?? []).map((x) => x.path)

describe('createPrepareStore', () => {
  it('keeps each program its own list across a restart', async () => {
    const file = await fileIn()
    createPrepareStore(file).add('engine', [a, b])
    createPrepareStore(file).add('traktor', [t])
    expect(createPrepareStore(file).list()).toEqual({ engine: [a, b], traktor: [t] })
  })

  it('answers with what went in and what came out', async () => {
    const store = createPrepareStore(await fileIn())
    store.add('engine', [a])
    expect(store.add('engine', [a, b])).toEqual([b])
    expect(store.remove('engine', [a])).toEqual([{ ...a, at: 0 }])
    expect(store.restore('engine', [{ ...a, at: 0 }])).toBe(true)
    expect(store.list().engine).toEqual([a, b])
  })

  it('writes of a track only what tells it apart, whatever else the caller carries', async () => {
    const file = await fileIn()
    const store = createPrepareStore(file)
    const added = store.add('engine', [{ ...a, title: 'A', cover: 'data' } as typeof a])
    store.restore('engine', [{ ...b, at: 1, title: 'B' } as typeof b & { at: number }])
    expect(added).toStrictEqual([a])
    expect(JSON.parse(await readFile(file, 'utf8')).lists.engine).toStrictEqual([a, b])
  })

  it('leaves the file alone when a change changes nothing', async () => {
    const file = await fileIn()
    const store = createPrepareStore(file)
    store.add('engine', [a])
    const before = new Date('2020-01-01T00:00:00Z')
    await utimes(file, before, before)
    expect(store.add('engine', [a])).toEqual([])
    expect(store.remove('engine', [b])).toEqual([])
    expect(store.restore('engine', [{ ...a, at: 0 }])).toBe(true)
    expect((await stat(file)).mtime).toEqual(before)
  })

  it('makes no list for a program there is nothing to take from or put in', async () => {
    const file = await fileIn()
    const store = createPrepareStore(file)
    expect(store.remove('engine', [a])).toEqual([])
    expect(store.add('engine', [])).toEqual([])
    expect(store.restore('engine', [])).toBe(true)
    await expect(stat(file)).rejects.toThrow('ENOENT')
  })

  it('puts a broken file aside and starts over, keeping the copy', async () => {
    const file = await fileIn()
    await writeFile(file, '{')
    expect(createPrepareStore(file).add('engine', [a])).toEqual([a])
    const copies = (await readdir(dirname(file))).filter((f) =>
      f.startsWith(`${basename(file)}.corrupt-`),
    )
    expect(copies).toHaveLength(1)
  })

  it('refuses a change over a file it cannot read, and answers null', async () => {
    const file = await fileIn()
    await mkdir(file)
    const store = createPrepareStore(file)
    expect(store.add('engine', [a])).toBeNull()
    expect(store.remove('engine', [a])).toBeNull()
    expect(store.restore('engine', [{ ...a, at: 0 }])).toBe(false)
  })

  it('drops malformed rows and keeps the good ones', async () => {
    const file = await fileIn()
    await writeFile(file, JSON.stringify({ version: 1, lists: { engine: [a, { path: 7 }, null] } }))
    expect(createPrepareStore(file).list()).toEqual({ engine: [a] })
  })
})

describe('followPrepared', () => {
  it('follows a track Surco converts, in every program and in its place', async () => {
    const store = createPrepareStore(await fileIn())
    store.add('engine', [a, b])
    store.add('traktor', [a])
    expect(
      followPrepared(
        store,
        { inputPath: '/m/a.flac' },
        { outputPath: '/m/New name.aiff' },
        () => false,
      ),
    ).toBe(true)
    expect(paths(store.list().engine)).toEqual(['/m/New name.aiff', '/m/b.flac'])
    expect(paths(store.list().traktor)).toEqual(['/m/New name.aiff'])
  })

  // macOS and Windows find the old spelling at the new file: taken as still there, the track
  // kept a path no program lists any more and went out of Prepare without a word.
  it('follows a track whose name only changes its capitals', async () => {
    const store = createPrepareStore(await fileIn())
    store.add('engine', [{ path: '/m/tiesto - adagio.flac' }, b])
    followPrepared(
      store,
      { inputPath: '/m/tiesto - adagio.flac' },
      { outputPath: '/m/Tiesto - Adagio.flac' },
      () => true,
    )
    expect(paths(store.list().engine)).toEqual(['/m/Tiesto - Adagio.flac', '/m/b.flac'])
  })

  it('follows the track a conversion replaces', async () => {
    const store = createPrepareStore(await fileIn())
    store.add('engine', [a, b])
    followPrepared(
      store,
      { inputPath: '/m/source.wav', replacesPath: '/m/a.flac' },
      { outputPath: '/m/a.aiff' },
      () => false,
    )
    expect(paths(store.list().engine)).toEqual(['/m/a.aiff', '/m/b.flac'])
  })

  it('goes to where Apple Music copied it when that is the only file written', async () => {
    const store = createPrepareStore(await fileIn())
    store.add('engine', [a, b])
    followPrepared(
      store,
      { inputPath: '/m/a.flac' },
      { outputPath: '', musicLandedPath: '/music/a.aiff' },
      () => false,
    )
    expect(followPrepared(store, { inputPath: '/m/b.flac' }, { outputPath: '' }, () => false)).toBe(
      false,
    )
    expect(paths(store.list().engine)).toEqual(['/music/a.aiff', '/m/b.flac'])
  })

  it('lists once a file that takes the place of one already there', async () => {
    const store = createPrepareStore(await fileIn())
    store.add('engine', [a, b])
    followPrepared(store, { inputPath: '/m/b.flac' }, { outputPath: '/m/a.flac' }, () => false)
    expect(paths(store.list().engine)).toEqual(['/m/a.flac'])
  })

  it('stays on the original when the conversion leaves it on disk or was skipped', async () => {
    const store = createPrepareStore(await fileIn())
    store.add('engine', [a])
    const job = { inputPath: '/m/a.flac' }
    expect(followPrepared(store, job, { outputPath: '/m/a.aiff' }, () => true)).toBe(false)
    expect(
      followPrepared(store, job, { outputPath: '/m/a.aiff', skipped: true }, () => false),
    ).toBe(false)
    expect(store.list().engine).toEqual([a])
  })
})
