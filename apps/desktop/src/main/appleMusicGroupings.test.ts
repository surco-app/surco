import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'surco-amgroupings-'))
  return { app: { getPath: () => dir } }
})

import { rmSync } from 'node:fs'
import { app } from 'electron'
import {
  buildLibraryGroupingsScript,
  locateMusicTracks,
  musicLocationNow,
  readMusicGroupings,
} from './appleMusicPlaylists'

const US = '\u001f'
const RS = '\u001e'

type Row = { pid: string; grouping: string; modified: number }

function serve(run: ReturnType<typeof vi.fn>, rows: Row[], paths: Record<string, string>): void {
  run.mockImplementation(async (script: string) => {
    if (!script.includes('location.path'))
      return rows.map((r) => [r.pid, r.grouping, String(r.modified)].join(US)).join(RS)
    return Object.entries(paths)
      .filter(([pid]) => script.includes(JSON.stringify(pid)))
      .map(([pid, path]) => `${pid}${US}${path}`)
      .join(RS)
  })
}

const locationReads = (run: ReturnType<typeof vi.fn>): string[] =>
  run.mock.calls.map((c) => c[0] as string).filter((s) => s.includes('location.path'))

beforeEach(() => {
  rmSync(app.getPath('userData'), { recursive: true, force: true })
})

// Music keeps a WAV's grouping in its own library and never writes it to the file, so the
// grouping each track has in Music is read in one go from the library database, never asked
// of Music track by track.
describe('reading every grouping Music holds', () => {
  it('reads the whole library in one script, from the database and not from Music', () => {
    const script = buildLibraryGroupingsScript()
    expect(script).toContain("ObjC.import('iTunesLibrary')")
    expect(script).toContain("col('grouping')")
    expect(script).not.toContain('tell application')
    expect(() => new Function(script)).not.toThrow()
  })

  it('gives each grouped track with its grouping, and resolves no file', async () => {
    const run = vi.fn()
    serve(
      run,
      [
        { pid: 'AAAAAAAAAAAAAAA1', grouping: 'Bases', modified: 1 },
        { pid: 'AAAAAAAAAAAAAAA2', grouping: 'Peak\ttime\nlate', modified: 2 },
      ],
      {},
    )

    expect(await readMusicGroupings(run)).toEqual([
      { persistentId: 'AAAAAAAAAAAAAAA1', grouping: 'Bases', modified: '1' },
      { persistentId: 'AAAAAAAAAAAAAAA2', grouping: 'Peak\ttime\nlate', modified: '2' },
    ])
    expect(locationReads(run)).toEqual([])
  })
})

// Resolving a location asks the NAS file by file; the fill does it a few tracks at a time,
// only for the tracks it is about to look at.
describe('locating the grouped tracks', () => {
  const track = (pid: string, modified: number) => ({
    persistentId: pid,
    modified: String(modified),
  })

  it('gives each track its file, and nothing for one without a file', async () => {
    const run = vi.fn()
    serve(run, [], { AAAAAAAAAAAAAAA1: '/m/a.wav' })
    expect(
      await locateMusicTracks([track('AAAAAAAAAAAAAAA1', 1), track('AAAAAAAAAAAAAAA2', 1)], run),
    ).toEqual(new Map([['AAAAAAAAAAAAAAA1', '/m/a.wav']]))
  })

  it('resolves no file again for a track Music has not modified since', async () => {
    const run = vi.fn()
    serve(run, [], { AAAAAAAAAAAAAAA1: '/m/a.wav' })
    await locateMusicTracks([track('AAAAAAAAAAAAAAA1', 1)], run)
    run.mockClear()

    expect(await locateMusicTracks([track('AAAAAAAAAAAAAAA1', 1)], run, async () => true)).toEqual(
      new Map([['AAAAAAAAAAAAAAA1', '/m/a.wav']]),
    )
    expect(locationReads(run)).toEqual([])
  })

  it('resolves again a track Music modified since', async () => {
    const run = vi.fn()
    serve(run, [], { AAAAAAAAAAAAAAA1: '/m/a.wav' })
    await locateMusicTracks([track('AAAAAAAAAAAAAAA1', 1)], run)
    serve(run, [], { AAAAAAAAAAAAAAA1: '/n/a.wav' })
    run.mockClear()

    expect(await locateMusicTracks([track('AAAAAAAAAAAAAAA1', 2)], run)).toEqual(
      new Map([['AAAAAAAAAAAAAAA1', '/n/a.wav']]),
    )
    expect(locationReads(run)).toHaveLength(1)
  })

  // Consolidating or moving the library rewrites every location without touching a modified
  // date: a file kept from before would be the copy Music no longer plays.
  it('finds the file again when Music moved the folder its kept file was in', async () => {
    const run = vi.fn()
    const old = '/Volumes/Old/Music/Media.localized/a.wav'
    const moved = '/Volumes/New/Music/Media.localized/a.wav'
    serve(run, [], { AAAAAAAAAAAAAAA1: old })
    const mounts = async () => ['/Volumes/Old', '/Volumes/New']
    await locateMusicTracks([track('AAAAAAAAAAAAAAA1', 1)], run, async () => true, mounts)
    serve(run, [], { AAAAAAAAAAAAAAA1: moved })

    expect(
      await locateMusicTracks([track('AAAAAAAAAAAAAAA1', 1)], run, async () => false, mounts),
    ).toEqual(new Map([['AAAAAAAAAAAAAAA1', moved]]))
  })

  it('asks Music where one track is now, past every kept file', async () => {
    const run = vi.fn()
    serve(run, [], { AAAAAAAAAAAAAAA1: '/m/a.wav' })
    await locateMusicTracks([track('AAAAAAAAAAAAAAA1', 1)], run, async () => true)
    serve(run, [], { AAAAAAAAAAAAAAA1: '/n/a.wav' })
    expect(await musicLocationNow('AAAAAAAAAAAAAAA1', run)).toBe('/n/a.wav')
    expect(await musicLocationNow('AAAAAAAAAAAAAAA2', run)).toBeNull()
  })
})
