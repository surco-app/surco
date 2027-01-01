// @vitest-environment jsdom
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./electronFake')).electronFake())
vi.mock('../main/engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => true) }))

import { buildEngineDatabase, loadSqlJs } from '../main/engine'
import { isEngineDjRunning } from '../main/engineProcess'
import { coverJpg, makeTrack, scenarioDir } from './fixtures'
import { openSurco, type Scenario } from './harness'

async function query(db: string, sql: string): Promise<unknown[][]> {
  const SQL = await loadSqlJs()
  const opened = new SQL.Database(readFileSync(db))
  try {
    return opened.exec(sql)[0]?.values ?? []
  } finally {
    opened.close()
  }
}

describe('Convert into Engine DJ while Engine DJ is open', () => {
  let library: string
  let mdb: string
  let before: Buffer
  let surco: Scenario

  beforeAll(async () => {
    const root = scenarioDir('engine-open')
    library = join(root, 'Engine Library')
    mdb = join(library, 'Database2', 'm.db')
    mkdirSync(join(library, 'Database2'), { recursive: true })
    before = Buffer.from(
      await buildEngineDatabase(
        [
          {
            relativePath: '../Old/kept.mp3',
            filename: 'kept.mp3',
            fileType: 'mp3',
            fileBytes: 1,
            title: 'Already There',
            artist: 'Someone',
            album: '',
            genre: '',
            comment: '',
            bpm: 120,
            bpmAnalyzed: 120,
            year: null,
            durationSec: 300,
            rating: 0,
          },
        ],
        'Surco',
      ),
    )
    writeFileSync(mdb, before)

    const crate = join(root, 'Crate')
    makeTrack(join(crate, 'a.flac'), {
      title: 'Plastic Dreams',
      artist: 'Jaydee',
      coverJpg: coverJpg(join(root, 'cover.jpg')),
    })
    surco = await openSurco({
      settings: { outputDir: join(root, 'Surco'), engineLibraryDir: library, addToEngineDj: true },
    })
    await surco.drop(crate)
    await surco.convertAll()
  }, 60_000)

  it('finishes the conversion without asking to close Engine or failing the track', () => {
    expect(surco.errors).toEqual([])
    expect(surco.summary()?.failed ?? 0).toBe(0)
  })

  it('leaves the library untouched while Engine is open, since Engine would write its own copy back over it', () => {
    expect(readFileSync(mdb).equals(before)).toBe(true)
  })

  it('keeps the track in the Engine queue, so the DJ sees it is still to be added', () => {
    expect(surco.engineQueue().items).toEqual([
      expect.objectContaining({ parts: expect.arrayContaining([{ kind: 'collection' }]) }),
    ])
  })

  it('adds the track with its cover once Engine closes', async () => {
    vi.mocked(isEngineDjRunning).mockResolvedValue(false)
    await surco.engineClosed()
    expect(surco.engineQueue().tracks).toBe(0)
    const rows = await query(
      mdb,
      "SELECT length(a.albumArt) FROM Track t JOIN AlbumArt a ON a.id = t.albumArtId WHERE t.title = 'Plastic Dreams'",
    )
    expect(rows).toHaveLength(1)
    expect(rows[0][0]).toBeGreaterThan(1000)
  })
})

// Engine is closed, and the next write would make its own copy over the one that puts it back.
describe('Convert into Engine DJ while its library is on hold', () => {
  let folder: string
  let before: Record<string, string>
  let surco: Scenario
  const inside = () =>
    Object.fromEntries(
      readdirSync(folder).map((name) => [name, readFileSync(join(folder, name), 'base64')]),
    )

  beforeAll(async () => {
    vi.mocked(isEngineDjRunning).mockResolvedValue(false)
    const root = scenarioDir('engine-on-hold')
    const library = join(root, 'Engine Library')
    folder = join(library, 'Database2')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'm.db'), Buffer.from(await buildEngineDatabase([], 'Surco')))
    before = inside()
    makeTrack(join(root, 'Crate', 'a.flac'), { title: 'Plastic Dreams', artist: 'Jaydee' })
    surco = await openSurco({
      settings: { outputDir: join(root, 'Surco'), engineLibraryDir: library, addToEngineDj: true },
      engineOnHold: true,
    })
    await surco.drop(join(root, 'Crate'))
    await surco.convertAll()
  }, 60_000)

  it('converts the track and leaves the library byte for byte as it was', () => {
    expect(surco.errors).toEqual([])
    expect(surco.summary()?.failed ?? 0).toBe(0)
    expect(inside()).toEqual(before)
  })

  it('keeps the track in the queue, for Apply now once the library is back', () => {
    expect(surco.engineQueue().items).toEqual([
      expect.objectContaining({ parts: expect.arrayContaining([{ kind: 'collection' }]) }),
    ])
  })
})

describe('Convert into AIFF while Engine DJ is open and follows moves', () => {
  let library: string
  let output: string
  let mdb: string
  let before: Buffer
  let surco: Scenario

  beforeAll(async () => {
    vi.mocked(isEngineDjRunning).mockResolvedValue(true)
    const root = scenarioDir('engine-open-sync')
    library = join(root, 'Engine Library')
    output = join(root, 'Surco')
    mdb = join(library, 'Database2', 'm.db')
    mkdirSync(join(library, 'Database2'), { recursive: true })
    const crate = join(root, 'Crate')
    before = Buffer.from(
      await buildEngineDatabase(
        [
          {
            relativePath: '../Crate/a.flac',
            filename: 'a.flac',
            fileType: 'flac',
            fileBytes: 1,
            title: 'Plastic Dreams',
            artist: 'Jaydee',
            album: '',
            genre: '',
            comment: '',
            bpm: 120,
            bpmAnalyzed: 120,
            year: null,
            durationSec: 300,
            rating: 0,
          },
        ],
        'Surco',
      ),
    )
    writeFileSync(mdb, before)

    makeTrack(join(crate, 'a.flac'), { title: 'Plastic Dreams', artist: 'Jaydee' })
    makeTrack(join(crate, 'b.flac'), { title: 'Higher State', artist: 'Josh Wink' })
    surco = await openSurco({
      settings: {
        outputDir: output,
        outputFormat: 'aiff',
        engineLibraryDir: library,
        syncEngineDj: true,
        addToEngineDj: true,
      },
    })
    // Replace in library for the track Engine has, then a loose download: a selection with
    // both would copy the library one, which never reaches Engine.
    await surco.drop(join(crate, 'a.flac'))
    surco.patchTrack('a.flac', { held: 'listed' })
    await surco.convertAll('confirm', 'aiff', 'library')
    await surco.drop(join(crate, 'b.flac'))
    await surco.convertAll()
  }, 60_000)

  it('finishes the conversion without asking to close Engine, as adding to an open Engine promises', () => {
    expect(surco.errors).toEqual([])
    expect(surco.summary()?.failed ?? 0).toBe(0)
  })

  it('leaves the library untouched while Engine is open, since Engine would write its own copy back over it', () => {
    expect(readFileSync(mdb).equals(before)).toBe(true)
  })

  it('keeps both the move of the track Engine has and the add of the new one in the Engine queue', () => {
    expect(surco.engineQueue().tracks).toBe(2)
  })

  it('moves the track Engine has to its AIFF and adds the new one once Engine closes, without a second row for the moved one', async () => {
    vi.mocked(isEngineDjRunning).mockResolvedValue(false)
    await surco.engineClosed()
    expect(surco.engineQueue().tracks).toBe(0)
    const rows = await query(mdb, 'SELECT title, path FROM Track ORDER BY title')
    expect(rows).toEqual([
      ['Higher State', expect.stringMatching(/b\.aiff$/)],
      ['Plastic Dreams', expect.stringMatching(/a\.aiff$/)],
    ])
  })
})
