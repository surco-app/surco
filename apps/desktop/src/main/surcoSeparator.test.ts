import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffprobeInstaller from '@ffprobe-installer/ffprobe'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const { userData } = vi.hoisted(() => ({ userData: { dir: '' } }))
vi.mock('electron', () => ({ app: { getPath: () => userData.dir } }))

import type { ContentFacts } from './rekordboxContentAdd'
import {
  ensureSurcoSeparator,
  surcoSeparatorDir,
  surcoSeparatorFile,
  surcoSeparatorFor,
} from './surcoSeparator'

const FF = ffmpegStatic as unknown as string

describe('ensureSurcoSeparator', () => {
  let dir: string
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'surco-separator-'))
  })
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('writes a one-second untitled mp3, which is what the DJ programs recognise as a separator', async () => {
    const file = await ensureSurcoSeparator(dir, FF)
    expect(file).toBe(join(dir, 'Surco separator.mp3'))
    const probe = JSON.parse(
      execFileSync(ffprobeInstaller.path, [
        '-v',
        'error',
        '-show_entries',
        'format=duration:format_tags=title:stream=codec_name,sample_rate,channels,bit_rate',
        '-of',
        'json',
        file,
      ]).toString(),
    )
    const duration = Number(probe.format.duration)
    expect(duration).toBeGreaterThan(0.9)
    expect(duration).toBeLessThan(1.1)
    expect(probe.format.tags?.title).toBeUndefined()
    expect(probe.streams[0]).toMatchObject({
      codec_name: 'mp3',
      sample_rate: '44100',
      channels: 2,
      bit_rate: '320000',
    })
  })

  it('does not rewrite an existing separator, so DJ programs keep seeing the same file', async () => {
    const file = await ensureSurcoSeparator(dir, FF)
    const before = statSync(file).mtimeMs
    await new Promise((r) => setTimeout(r, 20))
    expect(await ensureSurcoSeparator(dir, FF)).toBe(file)
    expect(statSync(file).mtimeMs).toBe(before)
  })

  it('leaves no .part file behind', async () => {
    const fresh = mkdtempSync(join(tmpdir(), 'surco-separator-'))
    try {
      await ensureSurcoSeparator(fresh, FF)
      expect(statSync(join(fresh, 'Surco separator.mp3')).size).toBeGreaterThan(0)
      expect(() => statSync(join(fresh, 'Surco separator.mp3.part'))).toThrow()
    } finally {
      rmSync(fresh, { recursive: true, force: true })
    }
  })
})

// VirtualDJ's reader knows Surco's separator only by its path, so the path it is handed must
// be the file the edit put in the list.
it('names the very file it makes, for the readers that know Surco’s separator by its path', async () => {
  userData.dir = mkdtempSync(join(tmpdir(), 'surco-separator-userdata-'))
  try {
    expect(await ensureSurcoSeparator(surcoSeparatorDir(), FF)).toBe(surcoSeparatorFile())
  } finally {
    rmSync(userData.dir, { recursive: true, force: true })
  }
})

// The write looks for the DJ's own separator again and prefers it, so a collection that could
// not be read beforehand still gets Surco's rather than losing its breaks under a wrong reason.
it("brings Surco's separator when the collection could not be read for one of its own", async () => {
  const facts = { path: '/sep/Surco separator.mp3' } as ContentFacts
  const separator = await surcoSeparatorFor(
    { kind: 'insertSeparator', playlistId: 'p', beforeLinkId: 'l' },
    () => Promise.reject(new Error('locked')),
    async () => facts,
    'Traktor',
  )
  expect(separator).toBe(facts)
})
