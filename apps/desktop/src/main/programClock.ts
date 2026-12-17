import type { DjProgram } from '../shared/djProgram'
import { SAME_CLOCK_FILE } from '../shared/gridEdit'
import { probeAudio } from './ffmpeg'
import { rekordboxLeadOfFile } from './rekordboxTimeline'
import { traktorLeadOfFile } from './traktorTimeline'

const AAC_PRIMING_SAMPLES = 2112
const MP4 = /\.(m4a|mp4)$/i
const MEASURED = (file: string) =>
  SAME_CLOCK_FILE.test(file) || /\.mp3$/i.test(file) || MP4.test(file)

// Engine DJ grids sit on ffmpeg's clock for WAV, AIFF, FLAC and both MP3s (with and without a
// LAME tag), and an AAC M4A 2112 samples earlier at 44.1 and 48 kHz: Engine drops the AAC
// priming once more than ffmpeg's edit list does (docs/llevar-a-otro-programa-medidas.md).
async function engineLeadOfFile(file: string): Promise<number | null> {
  if (!MEASURED(file)) return null
  if (!MP4.test(file)) return 0
  const probe = await probeAudio(file).catch(() => null)
  if (probe?.codecName === 'alac') return 0
  const sampleRate = Number(probe?.sampleRate)
  return probe?.codecName === 'aac' && sampleRate
    ? -(AAC_PRIMING_SAMPLES / sampleRate) * 1000
    : null
}

export async function programLeadOfFile(program: DjProgram, file: string): Promise<number | null> {
  switch (program) {
    case 'rekordbox':
      return rekordboxLeadOfFile(file)
    case 'traktor':
      // Traktor drops an M4A's priming as ffmpeg does (docs/llevar-a-otro-programa-medidas.md).
      return MP4.test(file) ? 0 : traktorLeadOfFile(file)
    case 'serato':
      return 0
    case 'engine':
      return engineLeadOfFile(file)
    case 'virtualdj':
      // VirtualDJ's grid falls on ffmpeg's clock in every format; the one-frame MP3 shift of
      // docs/virtualdj-medidas.md is only how it imports Serato's cues
      // (docs/llevar-a-otro-programa-medidas.md).
      return MEASURED(file) ? 0 : null
  }
}
