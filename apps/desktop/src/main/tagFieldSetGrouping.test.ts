import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { type InfoTag, File as TagFile, TagTypes } from 'node-taglib-sharp'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import { emptyMetadata } from '../shared/metadata'
import { ffprobePath } from './binaries'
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

  // A DJ program that reads the ID3 chunk before the list, as rekordbox and Music do, sees
  // nothing of the list once the chunk exists: every field the list carries goes into the
  // chunk too, or the fill that only meant to add a grouping would wipe the track number,
  // the composer or the copyright from that program's view.
  it('mirrors every field of the list into the new chunk and leaves the list and the audio as they were', async () => {
    const file = join(dir, 'info-full.wav')
    const info: Record<string, string> = {
      INAM: 'All I Want (Fragma Remix)',
      IART: 'JBN',
      IPRD: 'All I Want',
      IGNR: 'Trance',
      ICMT: 'Vinyl rip',
      ICRD: '2001-05-04',
      IPRT: '3',
      ICOP: 'Positiva',
      ITCH: 'Deck Lab',
      ISFT: 'Sound Forge',
      ILNG: 'eng',
    }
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
      '-fflags',
      '+bitexact',
      '-map_metadata',
      '-1',
      ...Object.entries(info).flatMap(([id, value]) => ['-metadata', `${id}=${value}`]),
      file,
    ])
    // ffmpeg writes no INFO id outside its own list; these are the ones only TagLib reads.
    const f = TagFile.createFromPath(file)
    try {
      const list = f.getTag(TagTypes.RiffInfo, false) as InfoTag
      list.setValuesFromStrings('IFRM', ['12'])
      list.setValuesFromStrings('IWRI', ['Jan Bonnie'])
      list.setValuesFromStrings('ICNM', ['Ann Conductor'])
      f.removeTags(f.tagTypes & ~TagTypes.RiffInfo)
      f.save()
    } finally {
      f.dispose()
    }
    expect(chunkIds(file)).not.toContain('id3 ')
    const list = chunkOf(file, 'LIST')
    const audio = hash(chunkOf(file, 'data'))
    const probed = probeTags(file)
    const before = await readMeta(file)
    expect(before.tags).toMatchObject({
      trackNumber: '3',
      trackTotal: '12',
      composer: 'Jan Bonnie',
      conductor: 'Ann Conductor',
      copyright: 'Positiva',
      encodedBy: 'Deck Lab',
    })

    expect(setTagFields(file, [{ field: 'grouping', from: '', to: 'Bases' }])).toEqual(['written'])

    expect(snapshotTags(file).filter((l) => l.startsWith('id3 '))).toEqual([
      'id3 COMM[XXX,]=Vinyl rip',
      'id3 TALB=All I Want',
      'id3 TCOM=Jan Bonnie',
      'id3 TCON=Trance',
      'id3 TCOP=Positiva',
      'id3 TDAT=0405',
      'id3 TENC=Deck Lab',
      'id3 TIT1=Bases',
      'id3 TIT2=All I Want (Fragma Remix)',
      'id3 TLAN=eng',
      'id3 TPE1=JBN',
      'id3 TPE3=Ann Conductor',
      'id3 TRCK=3/12',
      'id3 TYER=2001',
    ])
    expect(chunkIds(file)).toContain('id3 ')
    expect(chunkOf(file, 'LIST')).toEqual(list)
    expect(hash(chunkOf(file, 'data'))).toBe(audio)
    // An ffprobe that also reads the ID3 chunk, as the Linux build does, adds the mirror's own
    // fields to what the list alone gave.
    expect(probeTags(file)).toMatchObject(probed)
    const after = await readMeta(file)
    expect(after.tags).toEqual({ ...before.tags, grouping: 'Bases', albumArtist: '' })
    expect(after.foreignTags).toEqual(before.foreignTags)
    // ffmpeg names the new TPE3 "performer": read as a foreign tag, it would sit beside the
    // conductor in «Otras etiquetas» and travel into every conversion as a second credit.
    expect(after.foreignTags.map((t) => t.name.toLowerCase())).not.toContain('performer')
  })
})

const hash = (bytes: Buffer | undefined): string | undefined =>
  bytes && createHash('sha256').update(bytes).digest('hex')

function chunks(file: string): [string, Buffer][] {
  const b = readFileSync(file)
  const found: [string, Buffer][] = []
  for (let p = 12; p + 8 <= b.length; ) {
    const size = b.readUInt32LE(p + 4)
    found.push([b.toString('latin1', p, p + 4), b.subarray(p, p + 8 + size)])
    p += 8 + size + (size & 1)
  }
  return found
}

const chunkIds = (file: string): string[] => chunks(file).map(([id]) => id)

const chunkOf = (file: string, id: string): Buffer | undefined =>
  chunks(file).find(([held]) => held === id)?.[1]

const probeTags = (file: string): Record<string, string> =>
  JSON.parse(
    execFileSync(ffprobePath, [
      '-v',
      'error',
      '-show_entries',
      'format_tags',
      '-of',
      'json',
      file,
    ]).toString(),
  ).format.tags
