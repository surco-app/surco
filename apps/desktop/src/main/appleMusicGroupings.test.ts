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
import { buildLibraryGroupingsScript, readMusicGroupings } from './appleMusicPlaylists'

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

  it('gives each grouped track its file and its grouping', async () => {
    const run = vi.fn()
    serve(
      run,
      [
        { pid: 'AAAAAAAAAAAAAAA1', grouping: 'Bases', modified: 1 },
        { pid: 'AAAAAAAAAAAAAAA2', grouping: 'Peak\ttime\nlate', modified: 1 },
      ],
      { AAAAAAAAAAAAAAA1: '/m/a.wav', AAAAAAAAAAAAAAA2: '/m/b.aiff' },
    )

    expect(await readMusicGroupings(run)).toEqual([
      { path: '/m/a.wav', grouping: 'Bases' },
      { path: '/m/b.aiff', grouping: 'Peak\ttime\nlate' },
    ])
  })

  it('leaves out a track with no file, such as a streamed one', async () => {
    const run = vi.fn()
    serve(run, [{ pid: 'AAAAAAAAAAAAAAA1', grouping: 'Bases', modified: 1 }], {})
    expect(await readMusicGroupings(run)).toEqual([])
  })

  // Resolving a location asks the NAS file by file; a track Music has not modified since is
  // in the file it was before, as every playlist read already trusts.
  it('resolves no file again for a track Music has not modified since', async () => {
    const run = vi.fn()
    serve(run, [{ pid: 'AAAAAAAAAAAAAAA1', grouping: 'Bases', modified: 1 }], {
      AAAAAAAAAAAAAAA1: '/m/a.wav',
    })
    await readMusicGroupings(run)
    run.mockClear()

    expect(await readMusicGroupings(run)).toEqual([{ path: '/m/a.wav', grouping: 'Bases' }])
    expect(locationReads(run)).toEqual([])
  })

  it('resolves again a track Music modified since', async () => {
    const run = vi.fn()
    serve(run, [{ pid: 'AAAAAAAAAAAAAAA1', grouping: 'Bases', modified: 1 }], {
      AAAAAAAAAAAAAAA1: '/m/a.wav',
    })
    await readMusicGroupings(run)
    serve(run, [{ pid: 'AAAAAAAAAAAAAAA1', grouping: 'Bases', modified: 2 }], {
      AAAAAAAAAAAAAAA1: '/n/a.wav',
    })
    run.mockClear()

    expect(await readMusicGroupings(run)).toEqual([{ path: '/n/a.wav', grouping: 'Bases' }])
    expect(locationReads(run)).toHaveLength(1)
  })
})
