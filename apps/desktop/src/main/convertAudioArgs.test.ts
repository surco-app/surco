import { describe, expect, it } from 'vitest'
import type { NormalizeConfig, TrackMetadata } from '../shared/types'
import { convertAudioArgs } from './convertAudioArgs'

const onChild = () => {}
const onTmp = () => {}
const isCancelled = () => false
const meta = { title: 'T' } as TrackMetadata
const normalize: NormalizeConfig = { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 }

// ffmpeg's convertAudio reads its arguments by position, so one dropped or shifted here reaches
// it as another: the replaced path lost made the repoint start from a file rekordbox never had,
// and the copy flag lost moves the source's program rows onto a copy out of the library.
describe('convertAudioArgs', () => {
  it('hands ffmpeg every job argument in its place, with what main reads at job time', () => {
    const args = convertAudioArgs(
      [
        '/lib/Song.aiff',
        '/lib/Song.mp3',
        'mp3',
        meta,
        '/tmp/cover.jpg',
        normalize,
        true,
        onChild,
        onTmp,
        { mode: 'off', noise: 'off' },
        { startSec: 1 },
        true,
        ['TRAKTOR4'],
        '/lib/Old.mp3',
        true,
        false,
        true,
        '/lib/Review.aiff',
        true,
      ],
      { quality: { mp3Quality: 'v0' }, finderCovers: true, isCancelled },
    )

    expect(args).toEqual([
      '/lib/Song.aiff',
      '/lib/Song.mp3',
      'mp3',
      meta,
      '/tmp/cover.jpg',
      normalize,
      true,
      { mp3Quality: 'v0' },
      onChild,
      onTmp,
      true,
      { mode: 'off', noise: 'off' },
      { startSec: 1 },
      true,
      ['TRAKTOR4'],
      '/lib/Old.mp3',
      isCancelled,
      true,
      false,
      true,
      '/lib/Review.aiff',
      true,
    ])
  })
})
