import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import {
  ByteVector,
  Id3v2AttachmentFrame,
  type Id3v2Tag,
  Picture,
  PictureType,
  StringType,
  File as TagFile,
  TagTypes,
  type XiphComment,
} from 'node-taglib-sharp'
import { describe, expect, it } from 'vitest'
import { withSeratoCues } from '../shared/seratoMarkers'
import { seratoV1Block } from '../shared/seratoMarkersFixture'
import { seratoTrackCuesOf } from './seratoCues'
import { readSeratoTrack, setSeratoMarkers } from './seratoTags'

function audioFile(ext: string): string {
  const file = join(mkdtempSync(join(tmpdir(), 'surco-serato-cues-')), `track.${ext}`)
  const input = ['-f', 'lavfi', '-i', 'anullsrc=r=44100', '-t', '0.3']
  execFileSync(ffmpegStatic as unknown as string, ['-v', 'error', ...input, file, '-y'])
  return file
}

function edit(file: string, write: (f: TagFile) => void): string {
  const f = TagFile.createFromPath(file)
  try {
    write(f)
    f.save()
  } finally {
    f.dispose()
  }
  return file
}

function withGeob(file: string, description: string, body: Uint8Array): string {
  return edit(file, (f) => {
    const picture = Picture.fromFullData(
      ByteVector.fromByteArray(body),
      PictureType.NotAPicture,
      'application/octet-stream',
      description,
    )
    picture.filename = ''
    const frame = Id3v2AttachmentFrame.fromPicture(picture)
    frame.textEncoding = StringType.Latin1
    ;(f.getTag(TagTypes.Id3v2, true) as Id3v2Tag).addFrame(frame)
  })
}

async function left(file: string): Promise<true | undefined> {
  const track = readSeratoTrack(file)
  if (!track) throw new Error('fixture did not open')
  return (await seratoTrackCuesOf(`serato:${file}`, track)).marksLeftOut
}

const cueAt = (index: number) => ({ index, ms: 100, color: 0xcc0000, name: '' })
const withMarkers = (file: string, cues: ReturnType<typeof cueAt>[]): string => {
  setSeratoMarkers(file, withSeratoCues(null, cues))
  return file
}

describe('the marks a Serato file holds and the editor does not show', () => {
  it('tells of a tag it could not read, which is no track without cues', async () => {
    const broken = new Uint8Array([9, 9, 1, 2, 3])
    expect(await left(withGeob(audioFile('mp3'), 'Serato Markers2', broken))).toBe(true)
    expect(await left(withGeob(audioFile('mp3'), 'Serato Markers_', broken))).toBe(true)
    const flac = edit(audioFile('flac'), (f) =>
      (f.getTag(TagTypes.Xiph, true) as XiphComment).setFieldAsStrings('SERATO_MARKERS_V2', '!!'),
    )
    expect(await left(flac)).toBe(true)
  })

  // Serato shows the older block over the newer one in an MP3.
  it('tells of cues or loops only the older block holds', async () => {
    const empty = () => withMarkers(audioFile('mp3'), [])
    expect(await left(withGeob(empty(), 'Serato Markers_', seratoV1Block([100])))).toBe(true)
    const looped = seratoV1Block([], 1)
    looped[6 + 5 * 22] = 0
    expect(await left(withGeob(empty(), 'Serato Markers_', looped))).toBe(true)
    expect(await left(withGeob(empty(), 'Serato Markers_', seratoV1Block([])))).toBe(undefined)
  })

  it('says nothing of a file with no tag, or whose cues are all shown', async () => {
    expect(await left(audioFile('mp3'))).toBe(undefined)
    expect(await left(withMarkers(audioFile('flac'), [cueAt(0)]))).toBe(undefined)
  })
})
