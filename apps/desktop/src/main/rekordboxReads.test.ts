import { utimesSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { openRekordboxDb } from './rekordboxDb'
import { readRekordboxPlaylistWithPreview, readRekordboxTree } from './rekordboxPlaylists'
import { ORGANISE_FIXTURE, writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'
import { emptyRekordboxRead, type RekordboxReadName, runRekordboxRead } from './rekordboxReads'
import { runWorkerJob } from './workerJobs'

vi.mock('./rekordboxDb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./rekordboxDb')>()
  return { ...actual, openRekordboxDb: vi.fn(actual.openRekordboxDb) }
})

async function collection(): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), 'surco-rbreads-')), 'master.db')
  writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
  return path
}

const FILE = '/Volumes/NoSuchNAS/Music/Night Train.aiff'

describe('runRekordboxRead', () => {
  it('reads the tree and a playlist as the main process did, so moving the read to a thread changes nothing the DJ sees', async () => {
    const path = await collection()
    const db = openRekordboxDb(path, { readonly: true })
    if (!db) throw new Error('did not open')
    const tree = readRekordboxTree(db)
    const playlist = readRekordboxPlaylistWithPreview(db, join(path, '..', 'share'), '2000')
    db.close()
    expect(runRekordboxRead(path, undefined, 'tree', undefined)).toEqual(tree)
    expect(runRekordboxRead(path, undefined, 'playlist', '2000')).toEqual(playlist)
    expect(playlist.length).toBeGreaterThan(0)
  })

  it('answers every read with plain data, since the answer has to cross from the thread to the main process', async () => {
    const path = await collection()
    const reads: [RekordboxReadName, unknown][] = [
      ['tree', undefined],
      ['recentCount', undefined],
      ['trackCount', undefined],
      ['collection', undefined],
      ['matching', undefined],
      ['playedTogether', ['2000']],
      ['playlist', '2000'],
      ['hasSeparator', undefined],
      ['ownSeparator', undefined],
      ['membership', [FILE]],
      ['marked', undefined],
      ['freePlaylistIds', { count: 2, avoid: ['555'] }],
      ['queueView', { ops: [], revision: 0, ask: { kind: 'tree' } }],
      ['track', { file: FILE, resolve: false, quiet: true }],
      ['analysisPathsOfFiles', { files: [FILE], resolve: false }],
    ]
    for (const [name, arg] of reads) {
      const answer = runRekordboxRead(path, undefined, name, arg as never)
      expect(structuredClone(answer), name).toEqual(answer)
    }
  }, 30000)

  it('hands out ids free in the collection and the XML, so a queued playlist never lands on a row that is there', async () => {
    const path = await collection()
    const free = runRekordboxRead(path, undefined, 'freePlaylistIds', { count: 3, avoid: [] })
    expect(free).toHaveLength(3)
    expect(new Set(free).size).toBe(3)
    expect(free.every((id) => Number(id) >= 100 && !['1000', '2000', '3000'].includes(id))).toBe(
      true,
    )
  })

  it('says which playlists hold a file and sees a change written after, so the kept read never hides what the DJ just did', async () => {
    const path = await collection()
    expect(runRekordboxRead(path, undefined, 'membership', [FILE])).toEqual({ [FILE]: ['2000'] })
    const db = openRekordboxDb(path)
    if (!db) throw new Error('did not open')
    db.prepare('UPDATE djmdSongPlaylist SET rb_local_deleted = 1 WHERE PlaylistID = ?').run('2000')
    db.close()
    expect(runRekordboxRead(path, undefined, 'membership', [FILE])).toEqual({ [FILE]: [] })
  })

  it('finds the collection entry of one file and stops finding it once rekordbox drops it, so a file is never taken for in use from an old read', async () => {
    const path = await collection()
    const lookup = { file: FILE, resolve: false, quiet: true }
    const found = runRekordboxRead(path, undefined, 'track', lookup)
    expect(found && 'id' in found ? found.fileName : null).toBe('Night Train.aiff')
    const db = openRekordboxDb(path)
    if (!db) throw new Error('did not open')
    db.prepare('UPDATE djmdContent SET rb_local_deleted = 1 WHERE FileNameL = ?').run(
      'Night Train.aiff',
    )
    db.close()
    expect(runRekordboxRead(path, undefined, 'track', lookup)).toBeNull()
  })

  // The rise of every row of a list is looked up at once, so each file keeps its own answer.
  it('tells the analysis of each file of a list, and nothing for a file it does not hold', async () => {
    const path = await collection()
    expect(
      runRekordboxRead(path, undefined, 'analysisPathsOfFiles', { files: [FILE], resolve: false }),
    ).toEqual([null])
    const db = openRekordboxDb(path)
    if (!db) throw new Error('did not open')
    db.prepare('UPDATE djmdContent SET AnalysisDataPath = ? WHERE FileNameL = ?').run(
      '/PIONEER/USBANLZ/a/b/ANLZ0000.DAT',
      'Night Train.aiff',
    )
    db.close()
    const files = ['/Volumes/NoSuchNAS/Music/Nowhere.aiff', FILE]
    expect(
      runRekordboxRead(path, undefined, 'analysisPathsOfFiles', { files, resolve: false }),
    ).toEqual([null, '/PIONEER/USBANLZ/a/b/ANLZ0000.DAT'])
  })

  // Which of two rows holds the file's own analysis is not known, so neither is taken.
  it('tells no analysis for a file the collection holds twice', async () => {
    const path = await collection()
    const db = openRekordboxDb(path)
    if (!db) throw new Error('did not open')
    db.prepare('UPDATE djmdContent SET AnalysisDataPath = ?').run(
      '/PIONEER/USBANLZ/a/b/ANLZ0000.DAT',
    )
    db.prepare(
      'UPDATE djmdContent SET FolderPath = ?, FileNameL = ? WHERE ID = (SELECT ID FROM djmdContent WHERE FileNameL <> ? LIMIT 1)',
    ).run(FILE, 'Night Train.aiff', 'Night Train.aiff')
    db.close()
    expect(
      runRekordboxRead(path, undefined, 'analysisPathsOfFiles', { files: [FILE], resolve: false }),
    ).toEqual([null])
  })

  it('answers the empty read without a collection, the normal case for a DJ who does not use rekordbox', () => {
    expect(emptyRekordboxRead('tree')).toEqual([])
    expect(emptyRekordboxRead('membership')).toEqual({})
    expect(emptyRekordboxRead('marked')).toBe(0)
    expect(emptyRekordboxRead('hasSeparator')).toBe(false)
  })

  // Surco brings its own blank second when the DJ has none, so Insert separator above is
  // offered to every DJ; the separator of their own still decides whether it is needed.
  it("offers a separator without one of the DJ's own, and tells the two apart", async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbreads-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.filter((c) => c.ID !== '109' && c.ID !== '110'),
      links: ORGANISE_FIXTURE.links.filter((l) => l.ContentID !== '109' && l.ContentID !== '110'),
    })
    expect(runRekordboxRead(path, undefined, 'hasSeparator', undefined)).toBe(true)
    expect(runRekordboxRead(path, undefined, 'ownSeparator', undefined)).toBe(false)
    expect(runRekordboxRead(await collection(), undefined, 'ownSeparator', undefined)).toBe(true)
  })

  it('fails on a collection that is there but does not read, so the list says it could not read instead of showing no playlists', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbreads-')), 'master.db')
    expect(() => runRekordboxRead(path, undefined, 'tree', undefined)).toThrow()
  })
})

describe('the collection dump', () => {
  it('returns the cached collection while master.db and its wal are unchanged, so opening the editor does not decrypt the database again', async () => {
    const path = await collection()
    const first = runRekordboxRead(path, undefined, 'collection', undefined)
    vi.mocked(openRekordboxDb).mockClear()
    expect(runRekordboxRead(path, undefined, 'collection', undefined)).toBe(first)
    expect(openRekordboxDb).not.toHaveBeenCalled()
  })

  it('reads again once the wal changes, so a track rekordbox just added shows up', async () => {
    const path = await collection()
    runRekordboxRead(path, undefined, 'collection', undefined)
    vi.mocked(openRekordboxDb).mockClear()
    writeFileSync(`${path}-wal`, 'changed')
    utimesSync(`${path}-wal`, new Date(), new Date(Date.now() + 5000))
    runRekordboxRead(path, undefined, 'collection', undefined)
    expect(openRekordboxDb).toHaveBeenCalledTimes(1)
  })
})

describe('the rekordboxRead worker job', () => {
  it('runs the read it names, so the thread and the inline fallback answer alike', async () => {
    const path = await collection()
    expect(
      await runWorkerJob({ type: 'rekordboxRead', path, name: 'trackCount', arg: undefined }),
    ).toBe(runRekordboxRead(path, undefined, 'trackCount', undefined))
  })
})
