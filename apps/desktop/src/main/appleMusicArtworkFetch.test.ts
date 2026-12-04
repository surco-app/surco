import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
    expect(execFile.mock.calls[0]?.[1]).toEqual(['-e', whileMusicOpen(buildArtworkScript(jobs))])
    expect(musicClosed).toBe(true)
  })

  // A conversion embeds the cover Music holds and opens Music for the rest of the job anyway,
  // so its fetch may open Music too rather than write a file without its picture.
  it('opens Music for the covers a conversion needs', async () => {
    const jobs = [{ persistentId: 'PID5', outPath: join(out, 'PID5.jpg') }]
    const { musicClosed } = await fetchAppleMusicArtwork(jobs, { opensMusic: true })
    expect(execFile.mock.calls[0]?.[1]).toEqual(['-e', buildArtworkScript(jobs)])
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

  // The cover being written when Music quit, or when the fetch ran out of time, is cut short;
  // served, it would show broken and be embedded broken in a conversion. A whole JPEG may
  // carry padding after its end marker, and must stay.
  it('drops a cover cut short by a fetch that did not finish, and keeps the whole ones', async () => {
    const whole = join(out, 'PID6.jpg')
    const torn = join(out, 'PID7.jpg')
    const png = join(out, 'PID8.jpg')
    writeFileSync(whole, Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9, 0, 0, 0]))
    writeFileSync(torn, Buffer.from([0xff, 0xd8, 1, 2, 3]))
    writeFileSync(
      png,
      Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]),
        Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]),
      ]),
    )
    execFile.mockImplementationOnce((_f, _a, _o, cb) =>
      cb(new Error('execution error: Music got an error: Connection is invalid. (-609)')),
    )

    const { covers } = await fetchAppleMusicArtwork([
      { persistentId: 'PID6', outPath: whole },
      { persistentId: 'PID7', outPath: torn },
      { persistentId: 'PID8', outPath: png },
    ])

    expect(covers.map((c) => c.path)).toEqual([whole, png])
    expect(existsSync(torn)).toBe(false)
  })

  it('drops a cover cut short when the fetch runs out of time', async () => {
    const torn = join(out, 'PID9.jpg')
    writeFileSync(torn, Buffer.from([0xff, 0xd8, 1, 2, 3]))
    execFile.mockImplementationOnce((_f, _a, _o, cb) => cb(new Error('Command failed: timed out')))

    await expect(
      fetchAppleMusicArtwork([{ persistentId: 'PID9', outPath: torn }]),
    ).rejects.toThrow()
    expect(existsSync(torn)).toBe(false)
  })
})
