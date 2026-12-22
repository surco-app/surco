import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { File as TagFile, TagTypes } from 'node-taglib-sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import { rewriteTagFields, tagRewriteBusy } from './musicFieldWrite'
import { groupingFillWritable } from './musicGroupingFill'
import { configureOriginalKeeper } from './originalKeeper'
import { diffSnapshots, snapshotTags } from './tagSnapshot'

const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-grouping-fill-'))
const COVER = join(dir, 'cover.jpg')
execFileSync(FF, [
  '-y',
  '-v',
  'error',
  '-f',
  'lavfi',
  '-i',
  'color=red:s=32x32',
  '-frames:v',
  '1',
  COVER,
])

const audioMd5 = (file: string): string =>
  execFileSync(FF, ['-v', 'error', '-i', file, '-map', '0:a', '-f', 'md5', '-']).toString().trim()

const groupingOf = (file: string): string => {
  const f = TagFile.createFromPath(file)
  try {
    return f.tag.grouping ?? ''
  } finally {
    f.dispose()
  }
}

// The shapes Music leaves on disk: a WAV with an ID3 chunk, and an AIFF, an MP3, a FLAC and an
// M4A with a cover.
function make(name: string, ext: string, args: string[], cover: boolean): string {
  const file = join(dir, `${name}.${ext}`)
  const art = cover
    ? ['-i', COVER, '-map', '0:a', '-map', '1:v', '-c:v', 'copy', '-disposition:v', 'attached_pic']
    : []
  execFileSync(FF, [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=2',
    ...art,
    '-map_metadata',
    '-1',
    '-metadata',
    'title=Happiness',
    '-metadata',
    'artist=Sound De-Zign',
    '-metadata',
    'genre=Electronic',
    ...args,
    file,
  ])
  return file
}

function id3OnlyWav(): string {
  const file = make('id3-only', 'wav', ['-c:a', 'pcm_s16le', '-fflags', '+bitexact'], false)
  const f = TagFile.createFromPath(file)
  try {
    f.getTag(TagTypes.Id3v2, true).title = 'Happiness'
    f.removeTags(TagTypes.RiffInfo | TagTypes.MovieId | TagTypes.DivX)
    f.save()
  } finally {
    f.dispose()
  }
  return file
}

const infoOnlyWav = (): string =>
  make('info-only', 'wav', ['-c:a', 'pcm_s16le', '-fflags', '+bitexact'], false)

const SHAPES: [string, () => string][] = [
  ['an ID3-only WAV', id3OnlyWav],
  ['an AIFF', () => make('aiff', 'aiff', ['-c:a', 'pcm_s16be', '-write_id3v2', '1'], true)],
  ['an MP3', () => make('mp3', 'mp3', ['-c:a', 'libmp3lame', '-id3v2_version', '3'], true)],
  ['a FLAC', () => make('flac', 'flac', ['-c:a', 'flac'], true)],
  ['an M4A', () => make('m4a', 'm4a', ['-c:a', 'alac'], true)],
]

afterEach(() => configureOriginalKeeper(null))

// Filling a grouping from Music is invisible: nobody asked for it, so it may not keep a copy
// of the file in Copias (40 GB of WAVs for one empty field), and it may change nothing but
// the grouping.
describe('writing the grouping Music holds into a file without one', () => {
  it.each(SHAPES)('in %s changes the grouping and nothing else', async (_shape, makeFile) => {
    const file = makeFile()
    const tags = snapshotTags(file)
    const audio = audioMd5(file)
    const keeper = vi.fn().mockResolvedValue({ id: 'b1' })
    configureOriginalKeeper(keeper)

    const { outcomes, backup } = await rewriteTagFields(
      file,
      [{ field: 'grouping', from: '', to: 'Bases' }],
      undefined,
      undefined,
      'setTagFields',
      false,
    )

    expect(outcomes).toEqual(['written'])
    expect(groupingOf(file)).toBe('Bases')
    const { added, removed } = diffSnapshots(tags, snapshotTags(file))
    expect(removed).toEqual([])
    expect(added.length).toBeGreaterThan(0)
    expect(added.every((line) => line.includes('Bases'))).toBe(true)
    expect(audioMd5(file)).toBe(audio)
    expect(keeper).not.toHaveBeenCalled()
    expect(backup).toBeUndefined()
    expect(readdirSync(dir).filter((n) => n.includes('.tmp-'))).toEqual([])
  })

  // The new ID3 chunk is the whole change: the list and the audio stay as they were.
  it('in an INFO-only WAV adds the grouping beside the list it leaves alone', async () => {
    const file = infoOnlyWav()
    const list = snapshotTags(file).filter((line) => line.startsWith('riff '))
    const audio = audioMd5(file)
    const keeper = vi.fn().mockResolvedValue({ id: 'b1' })
    configureOriginalKeeper(keeper)

    const { outcomes, backup } = await rewriteTagFields(
      file,
      [{ field: 'grouping', from: '', to: 'Bases' }],
      undefined,
      undefined,
      'setTagFields',
      false,
    )

    expect(outcomes).toEqual(['written'])
    expect(groupingOf(file)).toBe('Bases')
    expect(snapshotTags(file).filter((line) => line.startsWith('riff '))).toEqual(list)
    expect(audioMd5(file)).toBe(audio)
    expect(keeper).not.toHaveBeenCalled()
    expect(backup).toBeUndefined()
  })

  it('never overwrites a grouping the file already has', async () => {
    const file = make('own', 'mp3', ['-c:a', 'libmp3lame', '-metadata', 'grouping=Peak'], false)
    const before = snapshotTags(file)

    const { outcomes } = await rewriteTagFields(
      file,
      [{ field: 'grouping', from: '', to: 'Bases' }],
      undefined,
      undefined,
      'setTagFields',
      false,
    )

    expect(outcomes).toEqual(['unchanged'])
    expect(groupingOf(file)).toBe('Peak')
    expect(snapshotTags(file)).toEqual(before)
  })
})

describe('which files a grouping from Music is written into', () => {
  it('writes into a WAV that already has an ID3 chunk', async () => {
    expect(await groupingFillWritable(id3OnlyWav())).toBe(true)
  })

  // A WAV whose tags are only an INFO list gets a new ID3 chunk that mirrors the whole list, so
  // a DJ program reading that chunk first still sees every field it saw before.
  it('writes into a WAV whose only tags are an INFO list', async () => {
    expect(await groupingFillWritable(infoOnlyWav())).toBe(true)
  })

  // Beside another tag, the list does not get the chunk, and the grouping would be dropped on
  // save: the same reason a tagless file is left alone.
  it('leaves alone a WAV whose INFO list sits beside a DivX tag', async () => {
    const file = infoOnlyWav()
    const f = TagFile.createFromPath(file)
    try {
      f.getTag(TagTypes.DivX, true).title = 'Happiness'
      f.removeTags(TagTypes.Id3v2 | TagTypes.MovieId)
      f.save()
    } finally {
      f.dispose()
    }
    expect(await groupingFillWritable(file)).toBe(false)
  })

  it('leaves alone a WAV with no tag at all', async () => {
    const file = join(dir, 'tagless.wav')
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
      file,
    ])
    expect(readFileSync(file).includes('LIST')).toBe(false)
    expect(await groupingFillWritable(file)).toBe(false)
  })

  it.each(SHAPES)('writes into %s that has a tag to hold it', async (_shape, makeFile) => {
    expect(await groupingFillWritable(makeFile())).toBe(true)
  })

  // TagLib only rewrites the tags a file already has: a grouping set on a file without one
  // is dropped on save, and the write would claim a success that never reached the disk.
  it('leaves alone an MP3 with no tag at all', async () => {
    const file = make(
      'tagless',
      'mp3',
      ['-c:a', 'libmp3lame', '-id3v2_version', '0', '-write_xing', '0'],
      false,
    )
    expect(await groupingFillWritable(file)).toBe(false)
  })

  it('leaves alone a FLAC with no Vorbis comment block', async () => {
    const file = make('bare', 'flac', ['-c:a', 'flac'], false)
    const f = TagFile.createFromPath(file)
    try {
      f.removeTags(TagTypes.Xiph)
      f.save()
    } finally {
      f.dispose()
    }
    expect(await groupingFillWritable(file)).toBe(false)
  })

  it.each(['ogg', 'opus', 'alac', 'mp4'])(
    'leaves alone a .%s, which Surco does not tag in place',
    async (ext) => {
      expect(await groupingFillWritable(join(dir, `x.${ext}`))).toBe(false)
    },
  )
})

const commentOf = (file: string): string => {
  const f = TagFile.createFromPath(file)
  try {
    return f.tag.comment ?? ''
  } finally {
    f.dispose()
  }
}

// The fill, the comment count, Revisar lista and the genre fix each copy the file, write the
// copy and rename it over: two at once on one file would each start from the original, and
// the rename landing last would throw the other's field away.
describe('two tag rewrites of one file at once', () => {
  it('lands both, the second starting from what the first wrote', async () => {
    const file = make('race', 'mp3', ['-c:a', 'libmp3lame', '-id3v2_version', '3'], false)
    const fill = rewriteTagFields(
      file,
      [{ field: 'grouping', from: '', to: 'Bases' }],
      undefined,
      undefined,
      'setTagFields',
      false,
    )
    const count = rewriteTagFields(file, [{ field: 'comment', from: '', to: '4 cues' }])
    expect(tagRewriteBusy(file)).toBe(true)

    await Promise.all([fill, count])

    expect(groupingOf(file)).toBe('Bases')
    expect(commentOf(file)).toBe('4 cues')
    expect(tagRewriteBusy(file)).toBe(false)
  })

  it('tells a path busy whatever normal form names it', async () => {
    const file = make('Café', 'mp3', ['-c:a', 'libmp3lame', '-id3v2_version', '3'], false)
    const write = rewriteTagFields(file, [{ field: 'comment', from: '', to: 'x' }])
    expect(tagRewriteBusy(file.normalize('NFD'))).toBe(true)
    await write
  })
})
