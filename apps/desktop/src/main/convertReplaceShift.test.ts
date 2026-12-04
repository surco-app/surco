import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const watch = vi.hoisted(() => ({
  onDecode: undefined as
    | ((args: string[], child: { exitCode: number | null; signalCode: string | null }) => void)
    | undefined,
  traktorCueOffsetMs: 0,
  killDelayMs: 0,
  shiftWorkerFails: false,
  shiftWorkerAnswer: undefined as
    | { moved: number }
    | { unmoved: 'noMatch' | 'unreadable' }
    | undefined,
}))

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({
  getSettings: () => ({
    syncTraktor: true,
    traktorNmlPath: '/x.nml',
    traktorCueOffsetMs: watch.traktorCueOffsetMs,
  }),
}))
vi.mock('./rekordboxBatch', () => ({ recordRekordboxRepoint: vi.fn() }))
vi.mock('./nmlBatch', () => ({ recordNmlPatch: vi.fn() }))
vi.mock('./worker', async (importOriginal) => {
  const real = await importOriginal<typeof import('./worker')>()
  return {
    ...real,
    runInWorker: vi.fn(async (job: Parameters<typeof real.runInWorker>[0], transfer) => {
      if (watch.shiftWorkerFails && job.type === 'replaceShift') throw new Error('worker gone')
      if (watch.shiftWorkerAnswer && job.type === 'replaceShift') return watch.shiftWorkerAnswer
      return real.runInWorker(job, transfer)
    }),
  }
})
vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>()
  const { promisify } = await import('node:util')
  const promised = (real.execFile as unknown as Record<symbol, (...a: unknown[]) => unknown>)[
    promisify.custom
  ]
  const execFile = Object.assign(
    (...a: unknown[]) => (real.execFile as unknown as (...b: unknown[]) => unknown)(...a),
    {
      [promisify.custom]: (...a: unknown[]) => {
        const pending = promised(...a) as {
          child: { kill: (...k: unknown[]) => boolean; exitCode: null; signalCode: null }
        }
        const realKill = pending.child.kill.bind(pending.child)
        if (watch.killDelayMs > 0)
          pending.child.kill = (...k) => {
            setTimeout(() => realKill(...k), watch.killDelayMs)
            return true
          }
        watch.onDecode?.(a[1] as string[], pending.child)
        return pending
      },
    },
  )
  return { ...real, default: { ...real, execFile }, execFile }
})

import { withSeratoCues } from '../shared/seratoMarkers'
import type { OutputFormat, TrackMetadata } from '../shared/types'
import { convertAudio } from './ffmpeg'
import { recordNmlPatch } from './nmlBatch'
import { recordRekordboxRepoint } from './rekordboxBatch'
import { seratoLeadOfFile } from './seratoClock'
import { readSeratoTrack, setSeratoMarkers } from './seratoTags'

// A replacement is a new master of a track the DJ already prepared: every cue, loop and grid
// they set lives on the old file's audio. If the new master starts later or earlier, each
// program has to move those cues by exactly that much or they land off the beat in the booth.
// The shift is measured once in the conversion and handed to rekordbox, Engine DJ, VirtualDJ,
// Traktor and Serato in their own units and signs.
const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-convert-replace-shift-'))
const SECONDS = 200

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

function music(path: string, seed: number, rate = 44100): void {
  execFileSync(FF, [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `anoisesrc=color=pink:seed=${seed}:d=${SECONDS}:r=${rate}:a=0.3`,
    '-f',
    'lavfi',
    '-i',
    `aevalsrc='if(lt(mod(t,0.437),0.002),0.8,0)':s=${rate}:d=${SECONDS}`,
    '-filter_complex',
    'amix=inputs=2:normalize=0',
    '-ac',
    '2',
    path,
  ])
}

function derive(from: string, to: string, args: string[]): void {
  execFileSync(FF, ['-y', '-v', 'error', '-i', from, ...args, to])
}

// ffmpeg writes the LAME tag a LAME download carries, encoder delay included, but signs it
// "Lavc"; re-signed, rekordboxTimeline.ts reads the 51.18 ms lead a Soulseek MP3 has.
function lameMp3(from: string, path: string): void {
  derive(from, path, ['-c:a', 'libmp3lame', '-b:a', '320k'])
  const bytes = readFileSync(path)
  const at = bytes.indexOf('Lavc', 0, 'latin1')
  bytes.write('LAME', at, 'latin1')
  writeFileSync(path, bytes)
}

const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')
const repoint = () => vi.mocked(recordRekordboxRepoint).mock.calls.at(-1)?.[0]
const patch = () => vi.mocked(recordNmlPatch).mock.calls.at(-1)?.[0]

let oldWav: string
let later: string
let other: string
let other48: string
let n = 0

function fresh(name: string): string {
  const sub = join(dir, `case-${++n}`)
  mkdirSync(sub)
  return join(sub, name)
}

function replace(
  input: string,
  output: string,
  replacesPath: string | undefined,
  extra: {
    trim?: { startSec: number; endSec?: number }
    isCancelled?: () => boolean
    onTmp?: (p: string) => void
    format?: OutputFormat
    reviewAgainst?: string
  } = {},
) {
  return convertAudio(
    input,
    output,
    extra.format ?? 'aiff',
    meta,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    extra.onTmp,
    undefined,
    undefined,
    extra.trim,
    undefined,
    undefined,
    replacesPath,
    extra.isCancelled,
    undefined,
    undefined,
    undefined,
    extra.reviewAgainst,
  )
}

const near = (actual: number | undefined, expected: number) =>
  expect(Math.abs((actual ?? Number.NaN) - expected)).toBeLessThanOrEqual(1)

beforeAll(() => {
  oldWav = join(dir, 'old.wav')
  later = join(dir, 'later.flac')
  other = join(dir, 'other.flac')
  other48 = join(dir, 'other48.flac')
  music(oldWav, 11)
  derive(oldWav, later, ['-af', 'adelay=1500:all=1'])
  music(other, 23)
  music(other48, 23, 48000)
})

beforeEach(() => {
  vi.mocked(recordRekordboxRepoint).mockClear()
  vi.mocked(recordNmlPatch).mockClear()
  watch.traktorCueOffsetMs = 0
  watch.onDecode = undefined
  watch.killDelayMs = 0
  watch.shiftWorkerFails = false
  watch.shiftWorkerAnswer = undefined
})

describe('a replacement measured in the conversion', () => {
  // The new master has 1.5 s more lead-in: every beat sounds 1.5 s later, so every program
  // must carry the DJ's cues 1.5 s later too, each in its own sign.
  it('shifts every program by 1.5 s when the new master starts 1.5 s later', async () => {
    const { written } = await replace(later, fresh('Song.aiff'), oldWav)

    near((written.replaceShift as { moved: number }).moved, 1500)
    expect(repoint()?.replaced).toBe(true)
    near(repoint()?.audio?.cueShiftMs, 1500)
    near(repoint()?.engineShift?.trimmedMs, -1500)
    expect(repoint()?.engineShift?.sampleRateHz).toBe(44100)
    near(patch()?.cueShift?.shiftMs, -1500)
  }, 120_000)

  // rekordbox places a LAME MP3's first sample 51 ms into its timeline and an AIFF's at 0:
  // cues set on the MP3 have to lose that lead or they sit 51 ms after their kick.
  it("adds rekordbox's lead of the old LAME MP3", async () => {
    const oldMp3 = fresh('old.mp3')
    lameMp3(oldWav, oldMp3)

    await replace(later, fresh('Song.aiff'), oldMp3)

    near(repoint()?.audio?.cueShiftMs, 1449)
  }, 120_000)

  // The lossless master of the LAME MP3 the DJ prepared: the same audio, so ffmpeg measures
  // no shift, but rekordbox placed the MP3 51 ms into its timeline and the AIFF at 0. A cue
  // set on the kick at 10 000 ms has to land at 9 949 ms, or every pad fires 51 ms late.
  it("takes the old LAME MP3's rekordbox lead off a replacement that moved nothing", async () => {
    const oldMp3 = fresh('old.mp3')
    lameMp3(oldWav, oldMp3)
    const same = fresh('same.flac')
    derive(oldWav, same, [])

    const { written } = await replace(same, fresh('Song.aiff'), oldMp3)

    near((written.replaceShift as { moved: number }).moved, 0)
    near(10000 + (repoint()?.audio?.cueShiftMs ?? Number.NaN), 9949)
  }, 120_000)

  // An Apple AAC declares its priming as 2112 samples in iTunSMPB, which the replaced file's
  // own rate turns into milliseconds: 44 ms at 48 kHz, 47.9 read at 44.1 kHz. An .mp4 AAC is
  // read as an .m4a for the priming, and its rate has to be read too.
  it("takes the lead of an old 48 kHz .mp4 AAC at that file's own rate", async () => {
    const oldMp4 = fresh('old.mp4')
    derive(oldWav, oldMp4, [
      '-ar',
      '48000',
      '-c:a',
      'aac',
      '-use_editlist',
      '0',
      '-movflags',
      'use_metadata_tags',
      '-metadata',
      `iTunSMPB= 00000000 00000840 000001C0 ${'0'.repeat(16)}`,
    ])
    const same = fresh('same.flac')
    derive(oldWav, same, [])

    const { written } = await replace(same, fresh('Song.aiff'), oldMp4)

    const moved = (written.replaceShift as { moved: number }).moved
    near(repoint()?.audio?.cueShiftMs, moved - (2112 / 48000) * 1000)
  }, 120_000)

  it("moves a replaced entry's cues by the measured shift alone, since the DJ set them by ear in Traktor where the rig offset already counts", async () => {
    watch.traktorCueOffsetMs = -51

    await replace(later, fresh('Song.aiff'), oldWav)

    near(patch()?.cueShift?.shiftMs, -1500)
  }, 120_000)

  // Traktor's codec offset is a property of the file the DJ's cues were set on: it has to be
  // read from the replaced MP3 against the new file, not from the download, or every cue on a
  // swapped MP3 lands off its kick by the MP3's decoder delay (51.18 ms that ffmpeg skips on
  // a LAME MP3 and Traktor does not).
  it("takes Traktor's codec offset from the replaced MP3, not from the download", async () => {
    watch.traktorCueOffsetMs = -10
    const oldMp3 = fresh('old.mp3')
    lameMp3(oldWav, oldMp3)

    await replace(later, fresh('Song.aiff'), oldMp3)

    expect(patch()?.cueShift?.shiftMs).toBeCloseTo(-1500 + 51.18, 1)
  }, 120_000)

  // A header-less MP3 download is copied as it is, and Traktor plays it exactly as ffmpeg
  // decodes it, encoder delay included: the measured shift already holds that delay, so the
  // cue moves by it alone. Adding libmp3lame's 1105 samples again put every cue 25 ms after
  // the beat the DJ set.
  it('moves Traktor cues by the measured shift alone onto a header-less MP3 replacement', async () => {
    const bare = fresh('later.mp3')
    derive(later, bare, ['-c:a', 'libmp3lame', '-b:a', '320k', '-write_xing', '0'])

    const { written } = await replace(bare, fresh('Song.mp3'), oldWav, { format: 'mp3' })

    const moved = (written.replaceShift as { moved: number }).moved
    near(moved, 1525)
    near(patch()?.cueShift?.shiftMs, -moved)
  }, 120_000)

  // Another recording has no shift to measure: moving the cues to the best fit of noise would
  // scatter them, so nothing moves and the measure says why. The row now points at other audio
  // and rekordbox never analyses a repointed file by itself, so it is told to analyse it again
  // with its cues left where they were.
  it('moves no cue and has rekordbox re-analyse when the new file is another recording', async () => {
    const { written } = await replace(other, fresh('Song.aiff'), oldWav)

    expect(written.replaceShift).toEqual({ unmoved: 'noMatch' })
    expect(repoint()?.audio).toEqual({ cueShiftMs: 0 })
    expect(repoint()?.engineShift?.trimmedMs).toBe(0)
    expect(patch()?.cueShift).toBeUndefined()
  }, 120_000)

  // Engine DJ keeps cues in samples: a 48 kHz file read with 44.1 kHz positions puts every cue
  // 8.8 % early, so the new rate travels even when the shift could not be measured.
  it('rescales Engine DJ to a 48 kHz replacement it could not measure', async () => {
    await replace(other48, fresh('Song.aiff'), oldWav)

    expect(repoint()?.engineShift).toEqual({
      trimmedMs: 0,
      sampleRateHz: 48000,
      sampleCount: SECONDS * 48000,
    })
  }, 120_000)

  // Engine DJ stores each track's length in samples and Surco's own scan reads a row longer or
  // shorter than its file as damaged: a 30 s longer master left with the old length would be
  // flagged as lost cues, or "repaired" from the retired original, moving the cues twice.
  it("gives Engine DJ the replacement's real length when it lasts longer", async () => {
    const longer = fresh('longer.flac')
    derive(oldWav, longer, ['-af', 'apad=pad_dur=30'])

    await replace(longer, fresh('Song.aiff'), oldWav)

    expect(repoint()?.engineShift?.sampleCount).toBe((SECONDS + 30) * 44100)
  }, 120_000)

  // When the new file lands on the old file's path, the rename destroys the old audio: measured
  // after it, the conversion would compare the new file with itself and never move a cue.
  it('measures before the rename when the new file takes the replaced path', async () => {
    const oldAiff = fresh('Song.aiff')
    derive(oldWav, oldAiff, [])
    const bytes = statSync(oldAiff).size

    const { written } = await replace(later, oldAiff, oldAiff)

    near((written.replaceShift as { moved: number }).moved, 1500)
    expect(repoint()).toMatchObject({ from: oldAiff, to: oldAiff, fromBytes: bytes })
  }, 120_000)

  // With "Add to Engine DJ" on, the destination moves the old row onto the new file before
  // the repoint runs, and only the old file's size tells the repoint the shift is still owed.
  it("hands the libraries the replaced file's size when the new file lands elsewhere", async () => {
    await replace(later, fresh('Song.aiff'), oldWav)

    expect(repoint()?.fromBytes).toBe(statSync(oldWav).size)
  }, 120_000)

  // The libraries hold the names of the file being replaced, not of the download: a download
  // spelled otherwise read as the DJ's own edit in Traktor, Engine DJ and Serato, and the
  // names typed in Surco never reached them.
  it("hands the libraries the names to replace from the replaced file's tags, not the download's", async () => {
    const old = fresh('old.mp3')
    derive(oldWav, old, [
      '-c:a',
      'libmp3lame',
      '-b:a',
      '320k',
      '-metadata',
      'title=Old Spelling',
      '-metadata',
      'artist=A',
    ])
    const download = fresh('download.flac')
    derive(later, download, ['-metadata', 'title=Download Spelling', '-metadata', 'artist=A'])

    await replace(download, fresh('Song.aiff'), old)

    expect(repoint()?.names).toEqual({ title: { from: 'Old Spelling', to: 'T' } })
    expect(patch()?.tags).toEqual({ title: { from: 'Old Spelling', to: 'T' } })
  }, 120_000)

  // A replaced file that is gone cannot be measured, but the DJ asked for the new file and
  // still gets it: a measurement never costs a conversion.
  it('finishes the conversion when the old file cannot be read', async () => {
    const out = fresh('Song.aiff')

    const { written } = await replace(later, out, join(dir, 'gone.wav'))

    expect(existsSync(out)).toBe(true)
    expect(written.replaceShift).toEqual({ unmoved: 'unreadable' })
  }, 120_000)

  // A cancel has to stop the batch at once: the measurement's ffmpegs hold the old file open
  // (on Windows that blocks the next rename), and the DJ's file must be left exactly as it was.
  it('stops on a cancel during the measurement and leaves the old file as it was', async () => {
    const oldFile = fresh('old.wav')
    copyFileSync(oldWav, oldFile)
    const before = sha(oldFile)
    let cancelled = false
    let tmp = ''
    watch.killDelayMs = 300
    const decodes: { exitCode: number | null; signalCode: string | null }[] = []
    watch.onDecode = (args, child) => {
      if (!args.includes(oldFile) || !args.includes('f32le')) return
      cancelled = true
      decodes.push(child)
    }

    await expect(
      replace(later, fresh('Song.aiff'), oldFile, {
        isCancelled: () => cancelled,
        onTmp: (p) => {
          tmp = p
        },
      }),
    ).rejects.toThrow(/^SURCO_ERR:conversionCancelled$/)

    expect(decodes.length).toBeGreaterThan(0)
    for (const child of decodes) {
      expect(child.exitCode !== null || child.signalCode !== null).toBe(true)
      expect(child.exitCode).not.toBe(0)
    }
    expect(sha(oldFile)).toBe(before)
    expect(existsSync(tmp)).toBe(false)
  }, 120_000)

  // Serato's cues come from the replaced file. The measure is taken on the finished file,
  // which already lacks the trimmed half second, so taking the trim off again would put every
  // cue half a second early.
  it("carries the replaced file's Serato cues 1.5 s later, without counting the trim twice", async () => {
    const oldFile = fresh('old.wav')
    copyFileSync(oldWav, oldFile)
    setSeratoMarkers(
      oldFile,
      withSeratoCues(null, [{ index: 0, ms: 10000, color: 0xcc0000, name: 'Drop' }]),
    )
    const out = fresh('Song.aiff')

    const { written } = await replace(later, out, oldFile, { trim: { startSec: 0.5 } })

    near((written.replaceShift as { moved: number }).moved, 1000)
    const track = readSeratoTrack(out)
    const lead = await seratoLeadOfFile(out, track?.sampleRate ?? 44100)
    near((track?.markers?.cues[0]?.ms ?? Number.NaN) - lead, 11000)
  }, 120_000)

  // Only a replacement has a file to measure against; an ordinary conversion must not claim
  // a shift the self-check or the UI would then report.
  it('reports no replace shift on an ordinary conversion', async () => {
    const { written } = await replace(later, fresh('Song.aiff'), undefined)

    expect(written.replaceShift).toBeUndefined()
  }, 120_000)
})

// An ordinary conversion of a track a DJ program already holds moves that program's entry onto
// the new file and moves no cue. Its cues were set on the old copy, so "To review" has to say
// whether the new audio still lines up with them, measured like a replacement but only reported.
describe('a conversion measured against the copy its programs held', () => {
  const decodesOf = (path: string) => {
    const seen: string[][] = []
    watch.onDecode = (args) => {
      if (args.includes(path) && args.includes('f32le')) seen.push(args)
    }
    return seen
  }
  const programCopy = (name: string) => {
    const path = fresh(name)
    copyFileSync(oldWav, path)
    return path
  }

  it('says the cues line up when the conversion kept the audio where it was', async () => {
    const copy = programCopy('old.wav')

    const { written } = await replace(copy, fresh('Song.aiff'), undefined, {
      reviewAgainst: copy,
    })

    expect(written.replaceShift).toEqual({ lined: true })
  }, 120_000)

  it('reports a shift the measure finds and moves no cue for it', async () => {
    const copy = programCopy('old.wav')
    watch.shiftWorkerAnswer = { moved: 30 }

    const { written } = await replace(copy, fresh('Song.aiff'), undefined, {
      reviewAgainst: copy,
    })

    expect(written.replaceShift).toEqual({ offBy: 30 })
    expect(repoint()?.audio).toBeUndefined()
    expect(repoint()?.engineShift).toBeUndefined()
    expect(patch()?.cueShift).toBeUndefined()
  }, 120_000)

  // The trim makes the same audio sound half a second earlier, and the conversion already moved
  // the cues back by it: what is left is no shift at all.
  it('lines up a trimmed conversion of the same audio', async () => {
    const copy = programCopy('old.wav')

    const { written } = await replace(copy, fresh('Song.aiff'), undefined, {
      reviewAgainst: copy,
      trim: { startSec: 0.5 },
    })

    expect(written.replaceShift).toEqual({ lined: true })
  }, 120_000)

  // The search reaches 5 s either way, and a DJ trims a long silent intro: the new file's
  // windows sit where the trim says the same music is, and the whole-file search for another
  // master, which the trim alone would send it to, never runs.
  it('lines up a conversion trimmed by more than the search reaches', async () => {
    const copy = programCopy('old.wav')
    const wholeDecodes = decodesOf(copy)

    const { written } = await replace(copy, fresh('Song.aiff'), undefined, {
      reviewAgainst: copy,
      trim: { startSec: 6 },
    })

    expect(written.replaceShift).toEqual({ lined: true })
    expect(wholeDecodes.filter((args) => !args.includes('-ss'))).toEqual([])
  }, 120_000)

  // Cutting the end takes away the old file's tail window, so the tail is taken where both files
  // still have the music.
  it('lines up a conversion whose end trim cut away the old tail window', async () => {
    const copy = fresh('long.wav')
    execFileSync(FF, ['-y', '-v', 'error', '-stream_loop', '1', '-i', oldWav, '-c', 'copy', copy])
    const wholeDecodes = decodesOf(copy)

    const { written } = await replace(copy, fresh('Song.aiff'), undefined, {
      reviewAgainst: copy,
      trim: { startSec: 0.5, endSec: 300 },
    })

    expect(written.replaceShift).toEqual({ lined: true })
    expect(wholeDecodes.filter((args) => !args.includes('-ss'))).toEqual([])
  }, 120_000)

  // The new file is the program's own copy converted, so it cannot be another master: a miss is
  // reported as it is instead of decoding both whole files for a search that cannot help.
  it('never searches for another master of the copy itself', async () => {
    const copy = programCopy('old.wav')
    watch.shiftWorkerAnswer = { unmoved: 'noMatch' }
    const wholeDecodes = decodesOf(copy)

    const { written } = await replace(copy, fresh('Song.aiff'), undefined, {
      reviewAgainst: copy,
    })

    expect(written.replaceShift).toEqual({ unmoved: 'noMatch' })
    expect(wholeDecodes.filter((args) => !args.includes('-ss'))).toEqual([])
  }, 120_000)

  // A trim that keeps less than the head window's usual depth would leave both windows outside
  // what the new file holds, so they go a third and two thirds into what was kept.
  it('lines up a conversion that keeps only a short stretch', async () => {
    const copy = fresh('short.wav')
    derive(oldWav, copy, ['-t', '180'])

    const { written } = await replace(copy, fresh('Song.aiff'), undefined, {
      reviewAgainst: copy,
      trim: { startSec: 60, endSec: 140 },
    })

    expect(written.replaceShift).toEqual({ lined: true })
  }, 120_000)

  // ffmpeg skips a LAME MP3's header frame and encoder delay and keeps a header-less MP3's, so
  // the new file holds exactly what the measure decodes from the old one. What rekordbox and
  // Traktor draw ahead of that decode is the codec rule's to correct on the cues, not a shift of
  // the audio: taking it off here again would flag every LAME MP3 by 51 ms.
  it('lines up a LAME MP3 and a header-less MP3 with their own lossless conversions', async () => {
    const lame = fresh('lame.mp3')
    lameMp3(oldWav, lame)
    const bare = fresh('bare.mp3')
    derive(oldWav, bare, ['-c:a', 'libmp3lame', '-b:a', '320k', '-write_xing', '0'])

    const fromLame = await replace(lame, fresh('Song.aiff'), undefined, { reviewAgainst: lame })
    const fromBare = await replace(bare, fresh('Song.m4a'), undefined, {
      reviewAgainst: bare,
      format: 'alac',
    })

    expect(fromLame.written.replaceShift).toEqual({ lined: true })
    expect(fromBare.written.replaceShift).toEqual({ lined: true })
  }, 120_000)

  // A stream copy keeps every sample of the program's copy, so there is nothing to decode: an
  // Update of a whole library stays as fast as it was.
  it('lines up a stream copy without measuring', async () => {
    const bare = fresh('bare.mp3')
    derive(oldWav, bare, ['-c:a', 'libmp3lame', '-b:a', '320k', '-write_xing', '0'])
    const seen = decodesOf(bare)

    const { written } = await replace(bare, fresh('Song.mp3'), undefined, {
      reviewAgainst: bare,
      format: 'mp3',
    })

    expect(written.plan.codec).toBe('copy')
    expect(seen).toEqual([])
    expect(written.replaceShift).toEqual({ lined: true })
  }, 120_000)

  // Another copy found by its title keeps its own entry and the new file lands beside it as a
  // second one, so a measure would say nothing about the cues the DJ sees: "To review" keeps
  // saying that Surco could not compare them.
  it('measures nothing against another copy of the track', async () => {
    const seen = decodesOf(oldWav)

    const { written } = await replace(later, fresh('Song.aiff'), undefined, {
      reviewAgainst: oldWav,
    })

    expect(seen).toEqual([])
    expect(written.replaceShift).toBeUndefined()
  }, 120_000)

  // A replacement already measures its old file and every program's cues follow that measure:
  // the copy to review against must not take its place.
  it('leaves a replacement exactly as it was', async () => {
    const { written } = await replace(later, fresh('Song.aiff'), oldWav, { reviewAgainst: oldWav })

    near((written.replaceShift as { moved: number }).moved, 1500)
    near(repoint()?.audio?.cueShiftMs, 1500)
    near(patch()?.cueShift?.shiftMs, -1500)
  }, 120_000)

  it('measures nothing without a copy to review against', async () => {
    const copy = programCopy('old.wav')
    const seen = decodesOf(copy)

    const { written } = await replace(copy, fresh('Song.aiff'), undefined)

    expect(seen).toEqual([])
    expect(written.replaceShift).toBeUndefined()
  }, 120_000)

  // A conversion in place has no entry in "To review", so the four decodes would be time lost.
  it('measures nothing on a conversion in place', async () => {
    const song = fresh('Song.aiff')
    derive(later, song, [])
    const seen = decodesOf(song)

    const { written } = await replace(song, song, undefined, { reviewAgainst: song })

    expect(seen).toEqual([])
    expect(written.replaceShift).toBeUndefined()
  }, 120_000)

  // The DJ asked for the new file: a measure that fails only costs the report. The old file is
  // the input the conversion just read, so "couldn't be read" would not be true: Surco could not
  // compare them.
  it('finishes the conversion when the measure fails', async () => {
    const copy = programCopy('old.wav')
    watch.shiftWorkerFails = true
    const out = fresh('Song.aiff')

    const { written } = await replace(copy, out, undefined, { reviewAgainst: copy })

    expect(existsSync(out)).toBe(true)
    expect(written.replaceShift).toEqual({ unmoved: 'noMatch' })
  }, 120_000)

  it('says it could not compare when the measure reads the old file as unreadable', async () => {
    const copy = programCopy('old.wav')
    watch.shiftWorkerAnswer = { unmoved: 'unreadable' }

    const { written } = await replace(copy, fresh('Song.aiff'), undefined, {
      reviewAgainst: copy,
    })

    expect(written.replaceShift).toEqual({ unmoved: 'noMatch' })
  }, 120_000)

  it('stops on a cancel during the measure', async () => {
    const copy = programCopy('old.wav')
    let cancelled = false
    let tmp = ''
    watch.killDelayMs = 300
    watch.onDecode = (args) => {
      if (args.includes(copy) && args.includes('-ss') && args.includes('f32le')) cancelled = true
    }

    await expect(
      replace(copy, fresh('Song.aiff'), undefined, {
        reviewAgainst: copy,
        isCancelled: () => cancelled,
        onTmp: (p) => {
          tmp = p
        },
      }),
    ).rejects.toThrow(/^SURCO_ERR:conversionCancelled$/)

    expect(cancelled).toBe(true)
    expect(existsSync(tmp)).toBe(false)
  }, 120_000)
})
