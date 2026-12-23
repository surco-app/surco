import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({
  getSettings: () => ({ syncTraktor: true, traktorNmlPath: '/x.nml', traktorCueOffsetMs: 0 }),
}))
vi.mock('./rekordboxBatch', () => ({ recordRekordboxRepoint: vi.fn() }))
vi.mock('./nmlBatch', () => ({ recordNmlPatch: vi.fn() }))

import type { TrackMetadata } from '../shared/types'
import { convertAudio } from './ffmpeg'
import { recordNmlPatch } from './nmlBatch'
import { recordRekordboxRepoint } from './rekordboxBatch'

// Every program the DJ syncs follows a conversion through what it records here: rekordbox,
// Engine DJ, VirtualDJ and Serato through the repoint, Traktor through the patch, whose entry
// takes the new name when the file lands in the source's own folder. A copy written out of
// the library beside a rekordbox AIFF moved the AIFF's row onto the MP3 sent by WhatsApp.
const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-copy-out-of-library-'))
let n = 0

const meta: TrackMetadata = {
  title: 'T',
  artist: 'A',
  album: '',
  albumArtist: '',
  year: '',
  genre: '',
  grouping: '',
  comment: '',
  trackNumber: '',
  discNumber: '',
  bpm: '128',
  key: '',
  publisher: '',
  catalogNumber: '',
  remixArtist: '',
}

function aiff(): string {
  const sub = join(dir, `case-${++n}`)
  mkdirSync(sub)
  const path = join(sub, 'Song.aiff')
  execFileSync(FF, [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=2:sample_rate=44100',
    '-c:a',
    'pcm_s16be',
    path,
  ])
  return path
}

function convert(input: string, output: string, copyOutOfLibrary?: true) {
  return convertAudio(
    input,
    output,
    'mp3',
    meta,
    undefined, // coverPath
    undefined, // normalize
    undefined, // removeCover
    undefined, // quality
    undefined, // onChild
    undefined, // onTmp
    undefined, // finderCovers
    undefined, // declick
    undefined, // trim
    undefined, // clearExtras
    undefined, // foreignRemoved
    undefined, // replacesPath
    undefined, // isCancelled
    undefined, // keepOverwritten
    undefined, // rewritesSource
    undefined, // keepAudio
    undefined, // reviewAgainst
    copyOutOfLibrary,
  )
}

beforeEach(() => {
  vi.mocked(recordRekordboxRepoint).mockClear()
  vi.mocked(recordNmlPatch).mockClear()
})

describe('a conversion written out of the library', () => {
  it('tells no program to follow the copy written beside the library file', async () => {
    const input = aiff()
    await convert(input, input.replace(/\.aiff$/, '.mp3'), true)

    expect(recordRekordboxRepoint).not.toHaveBeenCalled()
    expect(recordNmlPatch).not.toHaveBeenCalled()
  }, 60_000)

  it('still tells the programs to follow a conversion of the library file itself', async () => {
    const input = aiff()
    await convert(input, input.replace(/\.aiff$/, '.mp3'))

    expect(recordRekordboxRepoint).toHaveBeenCalledOnce()
    expect(recordNmlPatch).toHaveBeenCalledOnce()
  }, 60_000)
})
