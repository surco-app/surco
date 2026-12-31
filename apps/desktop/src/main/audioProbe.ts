import { extname } from 'node:path'
import { forcedInputArgs } from '../shared/inputFormat'
import { ffmpegPath, ffprobePath } from './binaries'
import { ANALYSIS_TIMEOUT_MS, run } from './ffmpegRun'
import { mp3GaplessSeconds } from './mp3Head'

// The container's total duration in seconds, for the track row's time readout.
// Returns null rather than throwing on a missing/unparseable value, so a probe
// failure leaves the row without a time instead of aborting the whole file add
// (which runs this alongside readTags/readCover).
export async function probeDuration(input: string, signal?: AbortSignal): Promise<number | null> {
  try {
    if (extname(input).toLowerCase() === '.mp3') {
      const gapless = await mp3GaplessSeconds(input)
      if (gapless !== null) return gapless
    }
    return (await headerSeconds(input, signal)) ?? (await measureDurationByDecoding(input, signal))
  } catch {
    return null
  }
}

export async function headerSeconds(
  input: string,
  signal?: AbortSignal,
  { estimated = true } = {},
): Promise<number | null> {
  const { stdout, stderr } = await run(
    ffprobePath,
    [
      '-v',
      estimated ? 'error' : 'warning',
      '-show_entries',
      'format=duration',
      '-of',
      'json',
      ...forcedInputArgs(input),
      input,
    ],
    { timeout: ANALYSIS_TIMEOUT_MS, signal },
  )
  if (!estimated && String(stderr).includes(BITRATE_ESTIMATE)) return null
  const seconds = Number(JSON.parse(stdout).format?.duration)
  return Number.isFinite(seconds) ? seconds : null
}

// ffprobe's own word that it divided the file size by a bitrate, having no frame or sample
// count: on a VBR MP3 with no Xing frame that is percents off (27.7 s for 30 s, measured).
export const BITRATE_ESTIMATE = 'Estimating duration from bitrate'

// A container with no duration in its header: a FLAC encoded to a pipe (the encoder
// cannot seek back to write the sample count into STREAMINFO), the shape streaming
// rippers and some download services leave. The spectrum probes are placed by duration,
// twelve 3 s windows over the body of the track, and with none they all collapsed onto
// one window at the very start. Measured on a real track (Pray, 7:08): the same audio
// graded 20 kHz clean with its header and 16 kHz "Reprocessed" without it — a verdict
// meant to come from 36 s of music taken from the first three seconds of the intro. A
// user's originals read 10–13 kHz while the copies Surco re-encoded (and so re-headered)
// read a full 22 kHz (17/09/2026). Decoding the whole file once is the price of an
// honest length; it is only paid by files whose header could not say.
export async function measureDurationByDecoding(
  input: string,
  signal?: AbortSignal,
): Promise<number | null> {
  try {
    const { stdout } = await run(
      ffmpegPath,
      [
        '-hide_banner',
        '-nostats',
        ...forcedInputArgs(input),
        '-i',
        input,
        '-map',
        '0:a:0',
        '-progress',
        '-',
        '-f',
        'null',
        '-',
      ],
      { timeout: ANALYSIS_TIMEOUT_MS, signal, maxBuffer: 1024 * 1024 * 16 },
    )
    const seconds = decodedDurationSec(String(stdout))
    return seconds !== null && seconds > 0 ? seconds : null
  } catch {
    return null
  }
}

export interface ProbeResult {
  // The stream's codec — what tells a genuine float PCM source (pcm_f32le) apart from
  // a lossy decoder that merely emits float (mp3float/aac), see sourceDepth.
  codecName: string
  sampleFmt: string
  bitsPerRawSample: number
  sampleRate: string
  channels: number
  bitRate?: number
  headerSeconds?: number
}

export async function probeAudio(input: string): Promise<ProbeResult> {
  const { stdout } = await run(
    ffprobePath,
    [
      '-v',
      'error',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=codec_name,sample_fmt,bits_per_raw_sample,sample_rate,channels,bit_rate,duration:format=duration',
      '-of',
      'json',
      ...forcedInputArgs(input),
      input,
    ],
    { timeout: ANALYSIS_TIMEOUT_MS },
  )
  const parsed = JSON.parse(stdout)
  const stream = parsed.streams?.[0] ?? {}
  // A stream with no length of its own reports N/A; the container's may still know it.
  const streamSeconds = Number(stream.duration)
  const headerSeconds = streamSeconds > 0 ? streamSeconds : Number(parsed.format?.duration)
  return {
    codecName: String(stream.codec_name ?? ''),
    sampleFmt: stream.sample_fmt ?? 's16',
    bitsPerRawSample: Number(stream.bits_per_raw_sample) || 0,
    sampleRate: String(stream.sample_rate ?? ''),
    channels: Number(stream.channels) || 2,
    bitRate: Number(stream.bit_rate) || undefined,
    headerSeconds: headerSeconds > 0 ? headerSeconds : undefined,
  }
}

// -progress writes `out_time_us=` (microseconds) on its own line, repeated as the
// decode advances; the last one is the decoder's account of how much audio it emitted
// in total. N/A appears on the lines written before any audio has come through.
export function decodedDurationSec(stdout: string): number | null {
  const matches = [...stdout.matchAll(/out_time_us=(\d+)/g)]
  const last = matches.at(-1)
  return last ? Number(last[1]) / 1_000_000 : null
}
