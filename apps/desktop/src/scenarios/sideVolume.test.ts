import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./electronFake')).electronFake())

import { convertAudio } from '../main/ffmpeg'
import { sidePeaks } from '../main/sidePeaks'
import { splitSide } from '../main/splitSide'
import { eligibleForBatch } from '../renderer/src/lib/batch'
import { normalizeForJob } from '../renderer/src/lib/reapply'
import {
  newSide,
  sidePieces,
  syncSongs,
  wholeSideDials,
  wholeSideVolume,
  withBakedTrim,
} from '../renderer/src/lib/sides'
import type { TrackItem } from '../renderer/src/types'
import type { Side } from '../shared/sides'
import type { DeclickConfig, NormalizeConfig, TrackMetadata, TrimRange } from '../shared/types'

const FF = ffmpegStatic as unknown as string
const root = mkdtempSync(join(tmpdir(), 'surco-side-volume-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const OFF: DeclickConfig = { mode: 'off', noise: 'off' }
const NONE: NormalizeConfig = { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 }
const EMPTY = {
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
  bpm: '',
  key: '',
  publisher: '',
  catalogNumber: '',
  remixArtist: '',
} satisfies TrackMetadata

// The level of the recording at each moment, as a 24-bit side of a 440 Hz tone.
let made = 0
function recording(expr: string, seconds: number): string {
  const path = join(root, `side-${made++}.wav`)
  const source = `aevalsrc=${expr}:s=44100:d=${seconds}`
  execFileSync(FF, ['-v', 'error', '-f', 'lavfi', '-i', source, '-c:a', 'pcm_s24le', path])
  return path
}
const dbfs = (db: number): string => (10 ** (db / 20)).toFixed(8)
const TONE = 'sin(2*PI*440*t)'

function peakOf(path: string): number {
  const raw = execFileSync(FF, ['-v', 'error', '-i', path, '-f', 'f32le', '-'], {
    maxBuffer: 1024 * 1024 * 64,
  })
  const samples = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4)
  return 20 * Math.log10(samples.reduce((max, s) => Math.max(max, Math.abs(s)), 0))
}

const TWO_SONGS = [
  { startSec: 0, endSec: 2.5 },
  { startSec: 2.5, endSec: 5 },
]
const twoTones = (): string => recording(`if(lt(t\\,2.5)\\,${dbfs(-20)}\\,${dbfs(-8)})*${TONE}`, 5)

function wholeSide(songs: { startSec: number; endSec: number; trim?: TrimRange }[]): Side {
  const placed = songs.map((song, i) => ({ ...song, trackId: String(i) }))
  const defaults = { normalize: NONE, declick: OFF }
  return {
    ...newSide({ id: 'rec' } as TrackItem, placed, [], undefined, defaults),
    volume: 'whole',
  }
}

async function dialsFor(side: Side, path: string): Promise<NormalizeConfig[]> {
  return wholeSideDials(side, await sidePeaks(path, sidePieces(side))) as NormalizeConfig[]
}

async function convert(song: string, dial: NormalizeConfig, trim?: TrimRange): Promise<string> {
  const out = join(root, `out-${made++}.wav`)
  const { normalizeSkipped } = await convertAudio(
    song,
    out,
    'wav',
    EMPTY,
    undefined,
    dial,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    OFF,
    trim,
  )
  expect(normalizeSkipped).toBe(false)
  return out
}

const files = (path: string, songs: { startSec: number; endSec: number }[]): Promise<string[]> =>
  splitSide(
    path,
    songs.map((song, i) => ({ ...song, name: `A${i + 1}` })),
  )

describe('converting with the volume of the whole side', () => {
  it('raises both songs by one gain, so the quiet one stays as far below', async () => {
    const path = twoTones()
    const [quiet, loud] = await files(path, TWO_SONGS)
    const dials = await dialsFor(wholeSide(TWO_SONGS), path)
    const after = [peakOf(await convert(quiet, dials[0])), peakOf(await convert(loud, dials[1]))]
    expect(Math.abs(after[1] - -1)).toBeLessThan(0.05)
    expect(Math.abs(after[1] - after[0] - 12)).toBeLessThan(0.05)
  })

  it('converting one song alone gives it the same level as with the others', async () => {
    const path = twoTones()
    const [quiet] = await files(path, TWO_SONGS)
    const whole = wholeSide(TWO_SONGS)
    // The loud one left the list.
    const alone = { ...whole, songs: [whole.songs[0], { ...whole.songs[1], trackId: '' }] }
    const [dial] = await dialsFor(alone, path)
    expect(Math.abs(peakOf(await convert(quiet, dial)) - -13)).toBeLessThan(0.05)
  })

  it('converting again over a file already levelled does not raise it twice', async () => {
    const path = twoTones()
    const [quiet] = await files(path, TWO_SONGS)
    const side = wholeSide(TWO_SONGS)
    const [dial] = await dialsFor(side, path)
    const levelled = await convert(quiet, dial)
    // The row follows the file its conversion wrote.
    const row = { inputBaked: { normalize: { value: dial, at: 1 } } } as TrackItem
    expect(normalizeForJob(row, (await dialsFor(side, path))[0])?.mode).toBe('none')
    // Without the loud one the gain is another, reached from the level the file has now.
    const louder = { ...side, songs: [side.songs[0]] }
    const next = normalizeForJob(row, (await dialsFor(louder, path))[0]) as NormalizeConfig
    expect(Math.abs(peakOf(await convert(levelled, next)) - -1)).toBeLessThan(0.05)
  })

  // The song's file is cut again by its own trim, so what it is measured on has to be too.
  it('measures a trimmed song where its trim leaves it on the recording', async () => {
    const path = recording(
      `if(between(t\\,2.5\\,3)\\,${dbfs(-3)}\\,if(lt(t\\,2.5)\\,${dbfs(-20)}\\,${dbfs(-8)}))*${TONE}`,
      5,
    )
    const [quiet, loud] = await files(path, TWO_SONGS)
    const trim = { startSec: 0.6, endSec: 2.2 }
    const side = wholeSide([TWO_SONGS[0], { ...TWO_SONGS[1], trim }])
    const dials = await dialsFor(side, path)
    expect(Math.abs(peakOf(await convert(loud, dials[1], trim)) - -1)).toBeLessThan(0.05)
    expect(Math.abs(peakOf(await convert(quiet, dials[0])) - -13)).toBeLessThan(0.05)
  })

  it('keeps the difference when a side that could not be measured is converted again', async () => {
    const path = twoTones()
    const songs = await files(path, TWO_SONGS)
    const side = wholeSide(TWO_SONGS)
    const standIn = wholeSideVolume(side.each)
    // What the run that could not measure left: files with no gain, and the volume still owed.
    const rows = songs.map(
      (inputPath, i) =>
        ({
          id: String(i),
          inputPath,
          meta: { title: 'T', artist: 'A' },
          status: 'done',
          normalize: standIn,
          processedNormalize: { ...standIn, mode: 'none' },
          normalizeUnmeasured: standIn,
        }) as TrackItem,
    )
    expect(eligibleForBatch(rows, [])).toEqual([])
    const dials = await dialsFor(side, path)
    const measured = rows.map((row, i) => ({ ...row, normalize: dials[i] }))
    expect(eligibleForBatch(measured, [])).toEqual(['0', '1'])
    const [quiet, loud] = await Promise.all(songs.map((song, i) => convert(song, dials[i])))
    expect(Math.abs(peakOf(loud) - -1)).toBeLessThan(0.05)
    expect(Math.abs(peakOf(loud) - peakOf(quiet) - 12)).toBeLessThan(0.05)
  })

  it('counts a trim made on a song already cut from where it was cut', async () => {
    // Loud only between 3 and 3.5 s: out of the song after its first cut, and of the piece too.
    const path = recording(
      `if(between(t\\,3\\,3.5)\\,${dbfs(-3)}\\,if(lt(t\\,2.5)\\,${dbfs(-20)}\\,${dbfs(-8)}))*${TONE}`,
      5,
    )
    const [quiet, loud] = await files(path, TWO_SONGS)
    const none = { ...NONE }
    const cut = await convert(loud, none, { startSec: 0.8 })
    const trim = { startSec: 0.4 }
    const [narrowed] = withBakedTrim([wholeSide(TWO_SONGS)], '1', { startSec: 0.8 })
    const [side] = syncSongs(
      [narrowed],
      [{ id: '1', trim, inputBaked: {}, normalize: wholeSideVolume(narrowed.each) } as TrackItem],
    )
    const dials = await dialsFor(side, path)
    expect(Math.abs(peakOf(await convert(cut, dials[1], trim)) - -1)).toBeLessThan(0.05)
    expect(Math.abs(peakOf(await convert(quiet, dials[0])) - -13)).toBeLessThan(0.05)
  })

  it('gives a silent song no gain, and the other the one it would have alone', async () => {
    const path = recording(`if(lt(t\\,1)\\,0\\,${dbfs(-8)}*${TONE})`, 2)
    const side = wholeSide([
      { startSec: 0, endSec: 0.9 },
      { startSec: 1, endSec: 2 },
    ])
    const dials = await dialsFor(side, path)
    expect(dials[0]).toMatchObject({ mode: 'none', wholeSide: true })
    expect(dials[1]).toMatchObject({ mode: 'peak', peakDb: -1, wholeSide: true })
  })
})
