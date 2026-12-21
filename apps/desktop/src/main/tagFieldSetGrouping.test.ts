import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import { emptyMetadata } from '../shared/metadata'
import { readMeta } from './ffmpeg'
import { setTagFields } from './tagFieldSet'
import { snapshotTags } from './tagSnapshot'
import { writeTags } from './tags'

const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-fieldset-grouping-'))

// The review's one-field edits (title, artist, album artist, album, genre) never write a
// grouping, so the grouping writeTags put down has to come through them as it was: TIT1,
// and GRP1 where one was written, with no TXXX mirror reappearing.
describe('setTagFields — the grouping on ID3 targets', () => {
  it.each([
    ['mp3', ['id3 GRP1=Wärm Up', 'id3 TIT1=Wärm Up']],
    ['aiff', ['id3 GRP1=Wärm Up', 'id3 TIT1=Wärm Up']],
    ['wav', ['id3 TIT1=Wärm Up']],
  ])('a %s keeps its grouping frames through a title edit', (ext, frames) => {
    const file = join(dir, `g.${ext}`)
    execFileSync(FF, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', file])
    writeTags(file, { ...emptyMetadata(), title: 'Old', grouping: 'Wärm Up' })
    expect(setTagFields(file, [{ field: 'title', from: 'Old', to: 'New' }])).toEqual(['written'])
    const lines = snapshotTags(file)
    expect(lines).toContain('id3 TIT2=New')
    expect(lines.filter((l) => /TIT1|GRP1|grouping/i.test(l))).toEqual(frames)
  })
})

// A WAV whose only tags are a LIST INFO has no frame for a grouping, so one goes into a new ID3
// chunk that mirrors the list for players reading the chunk first. TagLib reads IART as the
// album artist, and the mirror it made put the artist in TPE2 with no TPE1 and lost the album.
describe('setTagFields — a grouping into a WAV with only INFO', () => {
  it('adds the grouping and keeps the title, artist and album every reader saw', async () => {
    const file = join(dir, 'info-only.wav')
    execFileSync(FF, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=d=1',
      '-c:a',
      'pcm_s16le',
      '-map_metadata',
      '-1',
      '-metadata',
      'title=Happiness',
      '-metadata',
      'artist=Sound De-Zign',
      '-metadata',
      'album=Ultimate NRG',
      file,
    ])
    const before = (await readMeta(file)).tags

    expect(setTagFields(file, [{ field: 'grouping', from: '', to: 'Bases' }])).toEqual(['written'])

    const after = (await readMeta(file)).tags
    expect(after.grouping).toBe('Bases')
    expect(after.title).toBe(before.title)
    expect(after.artist).toBe(before.artist)
    expect(after.album).toBe(before.album)
    // The list holds no album artist: the one read before was TagLib's mirror of IART.
    expect(after.albumArtist).toBe('')
    expect(snapshotTags(file).filter((l) => l.startsWith('id3 '))).toEqual([
      'id3 TALB=Ultimate NRG',
      'id3 TIT1=Bases',
      'id3 TIT2=Happiness',
      'id3 TPE1=Sound De-Zign',
    ])
  })
})
