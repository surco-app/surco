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
// Each flag gets its own pattern across the cases, so two flags swapped on the way differ in at
// least one of them.
const FLAGS = [
  {
    removeCover: true,
    clearExtras: false,
    keepOverwritten: false,
    rewritesSource: false,
    keepAudio: true,
    copyOutOfLibrary: true,
    finderCovers: true,
  },
  {
    removeCover: false,
    clearExtras: true,
    keepOverwritten: false,
    rewritesSource: true,
    keepAudio: false,
    copyOutOfLibrary: true,
    finderCovers: true,
  },
  {
    removeCover: false,
    clearExtras: false,
    keepOverwritten: true,
    rewritesSource: true,
    keepAudio: true,
    copyOutOfLibrary: undefined,
    finderCovers: true,
  },
] as const

describe('convertAudioArgs', () => {
  it.each(FLAGS)(
    'hands ffmpeg every job argument in its place, with what main reads at job time (%o)',
    (f) => {
      const args = convertAudioArgs(
        [
          '/lib/Song.aiff',
          '/lib/Song.mp3',
          'mp3',
          meta,
          '/tmp/cover.jpg',
          normalize,
          f.removeCover,
          onChild,
          onTmp,
          { mode: 'off', noise: 'off' },
          { startSec: 1 },
          f.clearExtras,
          ['TRAKTOR4'],
          '/lib/Old.mp3',
          f.keepOverwritten,
          f.rewritesSource,
          f.keepAudio,
          '/lib/Review.aiff',
          f.copyOutOfLibrary,
        ],
        { quality: { mp3Quality: 'v0' }, finderCovers: f.finderCovers, isCancelled },
      )

      expect(args).toEqual([
        '/lib/Song.aiff',
        '/lib/Song.mp3',
        'mp3',
        meta,
        '/tmp/cover.jpg',
        normalize,
        f.removeCover,
        { mp3Quality: 'v0' },
        onChild,
        onTmp,
        f.finderCovers,
        { mode: 'off', noise: 'off' },
        { startSec: 1 },
        f.clearExtras,
        ['TRAKTOR4'],
        '/lib/Old.mp3',
        isCancelled,
        f.keepOverwritten,
        f.rewritesSource,
        f.keepAudio,
        '/lib/Review.aiff',
        f.copyOutOfLibrary,
      ])
      expect(args).toHaveLength(22)
    },
  )
})
