import type { DjProgram } from '../shared/djProgram'
import { SAME_CLOCK_FILE } from '../shared/gridEdit'
import { probeAudio } from './ffmpeg'
import { firstFramePair, leadingTags } from './mp3Head'
import {
  m4aMoov,
  m4aPrimingMs,
  mp3Head,
  mpeg1Info,
  rekordboxShiftOfFile,
  xingTagAt,
} from './rekordboxTimeline'
import { traktorLeadOfFile } from './traktorTimeline'

const AAC_PRIMING_SAMPLES = 2112
const UNPROBED_SAMPLE_RATE = 44100
const VBRI_AT = 36
const MP3 = /\.mp3$/i
const MP4 = /\.(m4a|mp4)$/i

// Measured only on a constant-bitrate MP3 with an Info tag and on one with no tag at all; a
// VBR file (Xing or VBRI header) stays unmeasured in Engine and VirtualDJ.
async function measuredMp3(file: string): Promise<boolean> {
  const head = await mp3Head(file).catch(() => null)
  const frame = head && firstFramePair(head, leadingTags(head).end)
  if (!head || frame === null) return false
  const tagAt = xingTagAt(head, frame)
  if (tagAt === null)
    return head.toString('latin1', frame + VBRI_AT, frame + VBRI_AT + 4) !== 'VBRI'
  return head.toString('latin1', tagAt, tagAt + 4) === 'Info'
}

// Measured only on AAC whose edit list holds 2112 samples of priming (ffmpeg aac_at); ALAC and
// other primings were not. Answers the sample rate of a measured file.
async function measuredAacRate(file: string): Promise<number | null> {
  const probe = await probeAudio(file).catch(() => null)
  const sampleRate = Number(probe?.sampleRate)
  if (probe?.codecName !== 'aac' || !sampleRate) return null
  const priming = Math.round((m4aPrimingMs(await m4aMoov(file), sampleRate) * sampleRate) / 1000)
  return priming === AAC_PRIMING_SAMPLES ? sampleRate : null
}

// Engine DJ, Traktor and VirtualDJ grids, docs/llevar-a-otro-programa-medidas.md. Engine puts an
// AAC M4A 2112 samples earlier than ffmpeg at 44.1 and 48 kHz: it drops the AAC priming once
// more than ffmpeg's edit list does. Traktor and VirtualDJ drop it as ffmpeg does. VirtualDJ's
// grid falls on ffmpeg's clock for MP3 too; the one-frame MP3 shift of docs/virtualdj-medidas.md
// is only how it imports Serato's cues.
async function measuredLeadOfFile(
  program: 'engine' | 'traktor' | 'virtualdj',
  file: string,
): Promise<number | null> {
  if (MP4.test(file)) {
    const sampleRate = await measuredAacRate(file)
    if (sampleRate === null) return null
    return program === 'engine' ? -(AAC_PRIMING_SAMPLES / sampleRate) * 1000 : 0
  }
  if (program === 'traktor') return traktorLeadOfFile(file)
  if (SAME_CLOCK_FILE.test(file)) return 0
  return MP3.test(file) && (await measuredMp3(file)) ? 0 : null
}

// rekordbox's clock against ffmpeg's, not against Chromium's (rekordboxLeadOfFile): its analysis
// of one audio put the first beat 51 ms later in a LAME MP3 and the priming later in an AAC
// than in the WAV (docs/anlz-secciones.md). The sample rate only counts an M4A's priming when
// its moov has no edit list in its own timescale. An MP3 another encoder tagged (ffmpeg's Lavc)
// is told as 1105 and as 1152 samples off with no fixture to pin it, so it stays unmeasured.
async function rekordboxLeadOf(file: string): Promise<number | null> {
  if (MP3.test(file)) {
    const head = await mp3Head(file).catch(() => null)
    const encoder = head && mpeg1Info(head)?.encoder
    if (encoder && encoder !== 'LAME') return null
  }
  const sampleRate = MP4.test(file)
    ? Number((await probeAudio(file).catch(() => null))?.sampleRate) || UNPROBED_SAMPLE_RATE
    : UNPROBED_SAMPLE_RATE
  return rekordboxShiftOfFile(file, sampleRate)
}

export async function programLeadOfFile(program: DjProgram, file: string): Promise<number | null> {
  switch (program) {
    case 'rekordbox':
      return rekordboxLeadOf(file)
    case 'serato':
      return 0
    default:
      return measuredLeadOfFile(program, file)
  }
}
