import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { Picture, PictureType, File as TagFile } from 'node-taglib-sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import { convertAudio, extractCover, extractCoverFile, readMeta, readTags } from './ffmpeg'

const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-mp4-update-'))
const coverPath = join(dir, 'cover.jpg')

const ff = (...args: string[]): void => {
  execFileSync(FF, ['-y', '-loglevel', 'error', ...args])
}

// The packets of the streams picked, untouched by a rewrite of the container around them.
const packets = (file: string, map: string): string =>
  execFileSync(FF, ['-loglevel', 'error', '-i', file, '-map', map, '-c', 'copy', '-f', 'md5', '-'])
    .toString()
    .trim()

const SOUND = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2']
const PICTURE = ['-f', 'lavfi', '-i', 'testsrc=duration=2:size=160x120:rate=25']

function tagged(file: string, cover = false): void {
  const f = TagFile.createFromPath(file)
  try {
    f.tag.title = 'Old title'
    f.tag.beatsPerMinute = 128
    f.tag.initialKey = '8A'
    if (cover) {
      const p = Picture.fromPath(coverPath)
      p.type = PictureType.FrontCover
      f.tag.pictures = [p]
    }
    f.save()
  } finally {
    f.dispose()
  }
}

const pictures = (file: string): number => {
  const f = TagFile.createFromPath(file)
  try {
    return f.tag.pictures.length
  } finally {
    f.dispose()
  }
}

beforeAll(() => {
  ff('-f', 'lavfi', '-i', 'color=red:size=64x64', '-frames:v', '1', coverPath)
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('updating an .mp4 in its own container', () => {
  it('writes the tags and keeps the audio as it was', async () => {
    const file = join(dir, 'audio.mp4')
    ff(...SOUND, '-c:a', 'aac', file)
    tagged(file, true)
    const audio = packets(file, '0:a')

    await convertAudio(file, file, 'alac', { ...(await readTags(file)), title: 'New title' })

    expect(packets(file, '0:a')).toBe(audio)
    // The tempo is the one field only TagLib reads: seen as empty, an update would erase it.
    expect(await readTags(file)).toMatchObject({ title: 'New title', bpm: '128', key: '8A' })
    expect(pictures(file)).toBe(1)
  }, 60_000)

  it.each([
    ['without art', false],
    ['with art', true],
  ])(
    'keeps the picture of a music video %s',
    async (name, cover) => {
      const file = join(dir, `video ${name}.mp4`)
      ff(...PICTURE, ...SOUND, '-c:v', 'mpeg4', '-c:a', 'aac', file)
      tagged(file, cover)
      const video = packets(file, '0:V')
      const audio = packets(file, '0:a')

      await convertAudio(file, file, 'alac', { ...(await readTags(file)), title: 'New title' })

      expect(packets(file, '0:V')).toBe(video)
      expect(packets(file, '0:a')).toBe(audio)
      expect((await readTags(file)).title).toBe('New title')
      expect(pictures(file)).toBe(cover ? 1 : 0)
    },
    60_000,
  )

  it('keeps the subtitles of a music video', async () => {
    const srt = join(dir, 'words.srt')
    writeFileSync(srt, '1\n00:00:00,000 --> 00:00:01,000\nSing along\n')
    const file = join(dir, 'subtitled.mp4')
    ff(...PICTURE, ...SOUND, '-i', srt, '-c:v', 'mpeg4', '-c:a', 'aac', '-c:s', 'mov_text', file)
    const words = packets(file, '0:s')

    await convertAudio(file, file, 'alac', { ...(await readTags(file)), title: 'New title' })

    expect(packets(file, '0:s')).toBe(words)
  }, 60_000)

  it('gives the size of the cover, not of the video', async () => {
    const file = join(dir, 'sizes.mp4')
    ff(...PICTURE, ...SOUND, '-c:v', 'mpeg4', '-c:a', 'aac', file)
    tagged(file, true)

    expect(await extractCover(file)).toMatchObject({ width: 64, height: 64 })
    expect((await readMeta(file)).cover).toMatchObject({ width: 64, height: 64 })
  }, 60_000)

  // Taken for an AAC like any other codec but ALAC, a lossless original was encoded to AAC and
  // written over itself.
  it('keeps a FLAC inside an .mp4 lossless when its audio is processed', async () => {
    const file = join(dir, 'flac.mp4')
    ff(...SOUND, '-c:a', 'flac', '-strict', '-2', file)

    const { written } = await convertAudio(
      file,
      file,
      'alac',
      await readTags(file),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { startSec: 0.5 },
    )

    expect(written.plan.codec).toBe('alac')
  }, 60_000)

  // A trim cuts the audio alone, which would leave it out of step with the picture.
  it('refuses to trim a music video and leaves it as it was', async () => {
    const file = join(dir, 'trim.mp4')
    ff(...PICTURE, ...SOUND, '-c:v', 'mpeg4', '-c:a', 'aac', file)
    const audio = packets(file, '0:a')

    await expect(
      convertAudio(
        file,
        file,
        'alac',
        await readTags(file),
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { startSec: 0.5 },
      ),
    ).rejects.toThrow('videoTrim')
    expect(packets(file, '0:a')).toBe(audio)
  }, 60_000)

  it('takes no frame of a video for its cover', async () => {
    const file = join(dir, 'frame.mp4')
    ff(...PICTURE, ...SOUND, '-c:v', 'mpeg4', '-c:a', 'aac', file)

    const cover = await extractCoverFile(file)

    expect(cover !== null && existsSync(cover)).toBe(false)
  }, 60_000)
})
