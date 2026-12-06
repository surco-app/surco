import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffprobeInstaller from '@ffprobe-installer/ffprobe'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ensureSurcoSeparator } from './surcoSeparator'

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
