import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import type { NormalizeConfig, TrackMetadata } from '../shared/types'
import { convertAudio, normalizeFilter } from './ffmpeg'

const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-peakovers-'))
const hot = join(dir, 'hot.wav')

const meta: TrackMetadata = {
  title: 'Hot',
  artist: 'Test',
  album: '',
  albumArtist: '',
  year: '',
  genre: '',
  grouping: '',
  comment: '',
  trackNumber: '',
  discNumber: '',
  bpm: '',
  key: '',
  publisher: '',
  catalogNumber: '',
  remixArtist: '',
}

const peak: NormalizeConfig = { mode: 'peak', targetLufs: -14, truePeakDb: -1, peakDb: -1 }

// Read in float on purpose: an s16 reading (volumedetect) clips at 0 dBFS and would
// report the very figure this suite is about.
function floatPeakDb(path: string): number {
  const { stderr } = spawnSync(
    FF,
    [
      '-hide_banner',
      '-nostats',
      '-i',
      path,
      '-af',
      'aformat=sample_fmts=flt,astats',
      '-f',
      'null',
      '-',
    ],
    { encoding: 'utf8', maxBuffer: 1024 * 1024 * 16 },
  )
  const overall = stderr.slice(stderr.indexOf('Overall'))
  const m = overall.match(/Peak level dB:\s*(-?[\d.]+)/)
  if (!m) throw new Error('astats reported no overall peak')
  return Number(m[1])
}

beforeAll(() => {
  // lavfi's sine is 1/8 full scale (-18.06 dBFS); +21 dB lands its peak near +2.94 dBFS,
  // which only a float container can hold. A loud MP3 decodes the same way: its overs
  // are real samples above 0 dBFS that the normalization has to bring down.
  execFileSync(FF, [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=3',
    '-af',
    'volume=21dB',
    '-c:a',
    'pcm_f32le',
    hot,
  ])
})

describe('peak normalization of a source with overs', () => {
  it('sizes the gain against the real peak above 0 dBFS, not a clipped 0.0', async () => {
    expect(floatPeakDb(hot)).toBeCloseTo(2.94, 1)
    const filter = await normalizeFilter(hot, peak)
    const gain = Number(filter?.match(/^volume=(-?[\d.]+)dB$/)?.[1])
    expect(
      gain,
      'a gain sized against 0.0 dB leaves the track ~3 dB above its ceiling',
    ).toBeCloseTo(-3.94, 1)
  })

  it('lands the converted file on the ceiling the DJ asked for', async () => {
    const out = join(dir, 'hot-normalized.wav')
    await convertAudio(hot, out, 'wav', meta, undefined, peak)
    expect(floatPeakDb(out)).toBeCloseTo(-1, 1)
  })
})
