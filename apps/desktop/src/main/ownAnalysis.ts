import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { type GridSignals, gridIsSure } from '../shared/gridSure'
import { forcedInputArgs } from '../shared/inputFormat'
import type { KeyResult } from '../shared/types'
import { colourWaves, monoWaves } from './anlzWaves'
import { buildAnlzFiles } from './anlzWrite'
import { fitBeatGrid, ownBeatGrid } from './beatGrid'
import { f32Chunks, spawnBackgroundDecode } from './ffmpegStream'
import { detectKey } from './musicalKey'
import {
  m4aMoov,
  measuredM4a,
  measuredMp3Frames,
  mp3Head,
  rekordboxTimeline,
  type TimelineEnd,
} from './rekordboxTimeline'
import { TEMPO_SAMPLE_RATE } from './tempo'
import { threadLog } from './threadLog'

// What crosses the worker boundary: a Buffer arrives as a plain Uint8Array.
type AnlzFiles = Record<'dat' | 'ext' | 'twoEx', Uint8Array>

export interface OwnAnalysisRun {
  files: AnlzFiles
  bpm: number
  key: KeyResult | null
}

export interface OwnAnalysis {
  path: string
  size: number
  mtimeMs: number
  bpm: number
  key: KeyResult | null
  dir: string
}

const FILE_NAMES = { dat: 'ANLZ0000.DAT', ext: 'ANLZ0000.EXT', twoEx: 'ANLZ0000.2EX' } as const

// Surco only ever puts a folder in place whole, so one of its folders missing a file was cut by
// something outside Surco. It is the caller's to discard: nothing here removes a finished folder.
export class IncompleteAnalysis extends Error {
  constructor(readonly dir: string) {
    super(`${dir} holds an incomplete analysis`)
  }
}

// The folder is named after the file's path, size and date, so two tracks called the same in
// different folders never share one, and a file rewritten since its analysis gets a new one.
const folderOf = (path: string, size: number, mtimeMs: number): string =>
  createHash('sha256')
    .update(`${resolve(path)}\0${size}\0${mtimeMs}`)
    .digest('hex')
    .slice(0, 32)

export function createOwnAnalysis(deps: {
  root: string
  run: (path: string) => Promise<OwnAnalysisRun | null>
}): {
  analyse: (path: string) => Promise<OwnAnalysis | null>
  discard: (analysis: Pick<OwnAnalysis, 'dir'>) => Promise<void>
} {
  const root = resolve(deps.root)

  const complete = async (dir: string): Promise<boolean> => {
    const names = await readdir(dir).catch(() => [] as string[])
    return Object.values(FILE_NAMES).every((name) => names.includes(name))
  }

  // The new files are written beside the folder and renamed into place, so it never holds one or
  // two of the three. The rename fails if the folder is already there; its name comes from the
  // file's path, size and date, so a complete one holds an analysis of the same bytes and stays.
  // Nothing complete is ever removed; the only removal is the partial folder, a dot-named child
  // of root.
  async function keep(dir: string, files: AnlzFiles): Promise<void> {
    await mkdir(root, { recursive: true })
    const partial = join(root, `.${basename(dir)}.${randomUUID()}.partial`)
    await mkdir(partial)
    try {
      for (const part of ['dat', 'ext', 'twoEx'] as const)
        await writeFile(join(partial, FILE_NAMES[part]), files[part])
      await rename(partial, dir)
    } catch (err) {
      await rm(partial, { recursive: true, force: true })
      if (await complete(dir)) return
      if (await lstat(dir).catch(() => null)) throw new IncompleteAnalysis(dir)
      throw err
    }
  }

  return {
    async analyse(path) {
      const before = await stat(path)
      const result = await deps.run(path)
      if (!result) return null
      const after = await stat(path).catch(() => null)
      if (after?.size !== before.size || after.mtimeMs !== before.mtimeMs) return null
      const dir = join(root, folderOf(path, before.size, before.mtimeMs))
      await keep(dir, result.files)
      return {
        path,
        size: before.size,
        mtimeMs: before.mtimeMs,
        bpm: result.bpm,
        key: result.key,
        dir,
      }
    },
    // A test in this project once emptied a real home folder: nothing is removed unless it is a
    // folder directly inside root.
    async discard({ dir }) {
      const target = resolve(dir)
      if (dirname(target) !== root || target === root)
        throw new Error(`${dir} is not an analysis folder of ${root}`)
      if (!(await stat(target)).isDirectory()) throw new Error(`${dir} is not a folder`)
      await rm(target, { recursive: true, force: true })
    },
  }
}

// A 2-hour mix would hold about 1.4 GB of waveform samples plus 320 MB for the grid, in a worker
// that shares the app's process: running out of memory there takes Surco down. Audio past 20
// minutes is left to rekordbox's own analysis.
const MAX_DURATION_MS = 20 * 60_000
const OWN_FORMATS = new Set(['.wav', '.aif', '.aiff', '.flac', '.m4a', '.mp3'])
// The waveforms come out the same at 44.1, 48 and 96 kHz (docs/anlz-secciones.md, PWV7), and a
// 10-minute track at 96 kHz would hold about 230 MB of samples, at 48 kHz half.
const WAVE_MAX_RATE = 48000
// The same opening four minutes the key Surco shows is measured over (decodeAnalysisPcm).
const KEY_SECONDS = 240
const DECODE_TIMEOUT_MS = 120_000

// Each channel cut at full scale before the downmix, as rekordbox's decode does: an MP3 or M4A
// often decodes past it, and the wave heights hang from the track's peak. A float file can also
// hold a sample that is not a number or is infinite, and one would spoil every filter after it.
// The samples within it are answered first because aeval works each expression out per sample.
const FULL_SCALE =
  "aeval='if(between(val(ch),-1,1),val(ch),if(isnan(val(ch))+isinf(val(ch)),0,clip(val(ch),-1,1)))':c=same"
// Samples stored as integers can do neither, and the cut takes seconds on a long file.
const INTEGER_CODEC = /^(pcm_[su]\d|flac$|alac$)/

async function timelineEnd(input: string, ext: string): Promise<TimelineEnd | null> {
  if (ext === '.mp3') {
    const head = await mp3Head(input)
    const frames = head && measuredMp3Frames(head)
    return frames ? { mp3Frames: frames } : null
  }
  if (ext === '.m4a') return measuredM4a(await m4aMoov(input))
  return 'exact'
}

// Streams the decode straight into one buffer sized from the track's duration, starting at
// `at`, so the samples are never held twice; it only grows if the duration was short. The probe
// can under-report a file's length, so the 20-minute cap is held here too, on what the decoder
// actually yields: past it the decode stops and answers null.
function decodeMono(
  input: string,
  ffmpegPath: string,
  sampleRate: number,
  at: number,
  durationMs: number,
  filter: string[] = [],
): Promise<{ pcm: Float32Array; end: number } | null> {
  const limit = at + Math.ceil((MAX_DURATION_MS * sampleRate) / 1000)
  let pcm = new Float32Array(at + Math.ceil(((durationMs + 1000) * sampleRate) / 1000))
  let end = at
  let over = false
  return new Promise((done, fail) => {
    const child = spawnBackgroundDecode(
      ffmpegPath,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        // One decoder thread, as the background lane gives every other sweep decode.
        '-threads',
        '1',
        ...forcedInputArgs(input),
        '-i',
        input,
        ...filter,
        // Unity-gain downmix, as decodePcm: the heights are read as the file's own level.
        '-ac',
        '1',
        '-rematrix_maxval',
        '1.0',
        '-ar',
        String(sampleRate),
        '-f',
        'f32le',
        '-',
      ],
      DECODE_TIMEOUT_MS,
    )
    child.stdout.on(
      'data',
      f32Chunks((floats) => {
        if (over) return
        if (end + floats.length > limit) {
          over = true
          pcm = new Float32Array(0)
          child.kill()
          return
        }
        if (end + floats.length > pcm.length) {
          const grown = new Float32Array(
            Math.min(limit, Math.max(end + floats.length, Math.ceil(pcm.length * 1.5))),
          )
          grown.set(pcm.subarray(0, end))
          pcm = grown
        }
        pcm.set(floats, end)
        end += floats.length
      }),
    )
    child.on('error', fail)
    child.on('close', (code) => {
      if (over) done(null)
      else if (code === 0) done({ pcm, end })
      else fail(new Error(`own analysis decode exited with code ${code}`))
    })
  })
}

// The decode buffer is zero past what ffmpeg wrote, which is the silence rekordbox's timeline
// runs on to; only a timeline longer than the buffer needs a copy.
function padded(pcm: Float32Array, length: number): Float32Array {
  if (length <= pcm.length) return pcm.subarray(0, length)
  const out = new Float32Array(length)
  out.set(pcm)
  return out
}

// Its own function so the low-rate samples are gone before the waveform decode starts.
async function gridOf(job: OwnAnalysisJob) {
  const decoded = await decodeMono(job.input, job.ffmpegPath, TEMPO_SAMPLE_RATE, 0, job.durationMs)
  if (!decoded) return null
  const tempo = decoded.pcm.subarray(0, decoded.end)
  const fit = fitBeatGrid(tempo, TEMPO_SAMPLE_RATE)
  if (!fit) return null
  // Spaced on the unrounded tempo, not on the hundredths written beside them: rekordbox's own
  // grids do the same (docs/anlz-secciones.md, PQTZ).
  const grid = ownBeatGrid(tempo, TEMPO_SAMPLE_RATE, fit, job.shiftMs, job.durationMs)
  if (grid === null) return null
  return {
    beats: grid.beats,
    // rekordbox keeps the tempo as hundredths (BPM × 100 in every beat).
    bpm: Math.round(grid.bpm * 100) / 100,
    key: detectKey(tempo.subarray(0, KEY_SECONDS * TEMPO_SAMPLE_RATE), TEMPO_SAMPLE_RATE),
    signals: grid.signals,
  }
}

export interface OwnAnalysisJob {
  input: string
  ffmpegPath: string
  sampleRate: number
  // As ffprobe names it.
  codec?: string
  shiftMs: number
  durationMs: number
}

// The verdict is taken here, in the job, as soon as the grid is known: a grid that is not sure
// is never written, and the waveform decode and the waveforms are most of the work. sure is
// gridIsSure in the app; a function cannot cross to the worker, so tests hand their own here.
export async function runOwnAnalysis(
  job: OwnAnalysisJob,
  sure: (signals: GridSignals | null) => boolean = gridIsSure,
): Promise<OwnAnalysisRun | null> {
  if (job.durationMs > MAX_DURATION_MS) return null
  const ext = extname(job.input).toLowerCase()
  if (!OWN_FORMATS.has(ext)) return null
  const end = await timelineEnd(job.input, ext)
  if (end === null) return null
  const grid = await gridOf(job)
  if (grid === null) return null
  if (!sure(grid.signals)) {
    // One line per track, read by the measurement that will set gridIsSure's thresholds.
    threadLog.info(
      `own analysis of ${basename(job.input)} left to rekordbox, grid not sure: ${JSON.stringify(grid.signals)}`,
    )
    return null
  }
  const waves = await wavesOf(job, end)
  if (!waves) return null
  return {
    files: buildAnlzFiles({
      fileName: basename(job.input),
      beats: grid.beats,
      bpm: grid.bpm,
      ...waves,
      mp3Frames: typeof end === 'object' ? end.mp3Frames : undefined,
    }),
    bpm: grid.bpm,
    key: grid.key,
  }
}

async function wavesOf(job: OwnAnalysisJob, end: TimelineEnd) {
  const rate = Math.min(job.sampleRate, WAVE_MAX_RATE)
  const timeline = rekordboxTimeline(rate, job.shiftMs, end)
  const decoded = await decodeMono(
    job.input,
    job.ffmpegPath,
    rate,
    timeline.lead,
    job.durationMs,
    INTEGER_CODEC.test(job.codec ?? '') ? [] : ['-af', FULL_SCALE],
  )
  if (!decoded) return null
  const length = timeline.length(decoded.end - timeline.lead)
  const placed = padded(decoded.pcm, length)
  return { mono: monoWaves(placed, rate), colour: colourWaves(placed, rate) }
}

// The waveforms alone, on the timeline rekordbox lays the file on, for an analysis rekordbox
// already has: a track relocated onto today's audio gets its wave drawn again, with its grid and
// cues left to the save. The same caps as the whole analysis hold.
export async function runAnalysisWaves(
  job: OwnAnalysisJob,
): Promise<{ mono: ReturnType<typeof monoWaves>; colour: ReturnType<typeof colourWaves> } | null> {
  if (job.durationMs > MAX_DURATION_MS) return null
  if (!OWN_FORMATS.has(extname(job.input).toLowerCase())) return null
  const ext = extname(job.input).toLowerCase()
  // An MP3 whose frame count rekordbox's seek index needs is not known (VBR, another encoder)
  // only leaves the end of the wave to the decode: the codec delay before it is shiftMs, and
  // the wave runs to within a frame (26 ms) of rekordbox's.
  const end = (await timelineEnd(job.input, ext)) ?? (ext === '.mp3' ? 'exact' : null)
  if (end === null) return null
  return wavesOf(job, end)
}

// Whether today's waves of a file can be drawn at all, told without decoding it: what
// runAnalysisWaves takes.
export async function wavesDrawable(input: string, durationMs: number): Promise<boolean> {
  const ext = extname(input).toLowerCase()
  if (durationMs > MAX_DURATION_MS || !OWN_FORMATS.has(ext)) return false
  return ext !== '.m4a' || (await timelineEnd(input, ext)) !== null
}
