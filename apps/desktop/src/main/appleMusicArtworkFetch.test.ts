import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'surco-music-art-'))
  return { app: { getPath: () => dir } }
})
const execFile = vi.fn(
  (
    _file: string,
    _args: string[],
    _opts: unknown,
    cb: (err: unknown, out?: { stdout: string }) => void,
  ) => cb(null, { stdout: '' }),
)
vi.mock('node:child_process', () => ({
  execFile: (
    file: string,
    args: string[],
    opts: unknown,
    cb: (err: unknown, out?: { stdout: string }) => void,
  ) => execFile(file, args, opts, cb),
}))

import { app } from 'electron'
import { buildArtworkScript, fetchAppleMusicArtwork } from './appleMusicArtwork'
import { MUSIC_CLOSED, whileMusicOpen } from './applemusic'
import { coverThumbPathOf } from './coverThumbs'

const out = mkdtempSync(join(tmpdir(), 'surco-music-art-out-'))
afterAll(() => {
  rmSync(app.getPath('userData'), { recursive: true, force: true })
  rmSync(out, { recursive: true, force: true })
})

// Music's artwork is the full-resolution picture, and a playlist import fetched it for
// every track whose file carries none (half a real library). It used to cross to the
// renderer and sit in each track's state as a base64 data URL; it now travels as a short
// URL to a copy in the thumbnail store, like the files' own embedded covers.
// Each build names its side file afresh, so scripts are compared without that name.
const sameRun = (script: unknown): string =>
  String(script).replace(/\.[0-9a-f]{8}\.part"/g, '.part"')

describe('fetchAppleMusicArtwork', () => {
  beforeEach(() => {
    execFile.mockClear()
  })

  it('hands each cover that landed over as a short URL to its bytes', async () => {
    const outPath = join(out, 'PID1.jpg')
    writeFileSync(outPath, Buffer.alloc(4000, 5))

    const {
      covers: [cover],
    } = await fetchAppleMusicArtwork([{ persistentId: 'PID1', outPath }])

    expect(cover.path).toBe(outPath)
    expect(cover.url).toMatch(/^surco:\/\/cover\//)
    expect(readFileSync(coverThumbPathOf(cover.url) as string)).toEqual(Buffer.alloc(4000, 5))
  })

  // The covers of a playlist shown from its saved copy are fetched with Music closed, and a
  // plain tell would open it on the DJ.
  it('asks Music for covers only while it is open, and says when it was closed', async () => {
    const jobs = [{ persistentId: 'PID2', outPath: join(out, 'PID2.jpg') }]
    execFile.mockImplementationOnce((_f, _a, _o, cb) => cb(null, { stdout: `${MUSIC_CLOSED}\n` }))
    const { musicClosed } = await fetchAppleMusicArtwork(jobs)
    expect(sameRun(execFile.mock.calls[0]?.[1][1])).toBe(
      sameRun(whileMusicOpen(buildArtworkScript(jobs))),
    )
    expect(musicClosed).toBe(true)
  })

  // A conversion embeds the cover Music holds and opens Music for the rest of the job anyway,
  // so its fetch may open Music too rather than write a file without its picture.
  it('opens Music for the covers a conversion needs', async () => {
    const jobs = [{ persistentId: 'PID5', outPath: join(out, 'PID5.jpg') }]
    const { musicClosed } = await fetchAppleMusicArtwork(jobs, { opensMusic: true })
    expect(sameRun(execFile.mock.calls[0]?.[1][1])).toBe(sameRun(buildArtworkScript(jobs)))
    expect(musicClosed).toBe(false)
  })

  // Quitting Music halfway through a batch used to fail the whole fetch, and the covers
  // already written were thrown away with it.
  it('keeps the covers that landed before Music quit mid-fetch', async () => {
    const outPath = join(out, 'PID3.jpg')
    writeFileSync(outPath, Buffer.alloc(4000, 7))
    execFile.mockImplementationOnce((_f, _a, _o, cb) =>
      cb(new Error('execution error: Music got an error: Connection is invalid. (-609)')),
    )

    const { covers, musicClosed } = await fetchAppleMusicArtwork([
      { persistentId: 'PID3', outPath },
      { persistentId: 'PID4', outPath: join(out, 'PID4.jpg') },
    ])

    expect(covers.map((c) => c.path)).toEqual([outPath])
    expect(musicClosed).toBe(true)
  })
})
