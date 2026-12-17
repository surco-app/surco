import { type OtherAudioFormat, spanSuspect } from './analysisShift'

// A DJ program keeps its analysis by the row and not by the file: a row pointed at another
// file, or a file replaced in place, keeps the grid, wave and phrases of the audio it had. The
// same recording at another speed is a few per cent longer or shorter, while the program's
// wave and Surco's decode of one file differ by a few frames. Each length must be its own
// side's: the row's Length is written with the analysis and goes stale with it.
const OTHER_AUDIO_RATIO = 0.02
// The codec delay the program keeps and Surco trims (64 ms on MP3, up to 130 ms at 8 kHz, about
// 50 ms on M4A) is over 2 % of a file of a few seconds: a second apart is no codec's.
const OTHER_AUDIO_MIN_MS = 1000

export interface AudioLengths {
  analysisMs?: number
  fileMs?: number
}

export function analysedOtherAudio(read: AudioLengths): boolean {
  const { analysisMs, fileMs } = read
  if (!analysisMs || !fileMs) return false
  const apart = Math.abs(analysisMs - fileMs)
  return apart > OTHER_AUDIO_MIN_MS && apart / fileMs > OTHER_AUDIO_RATIO
}

// The analysis has a length and the file's is not known yet (no wave of Surco's, no length in
// its header): whether the analysis is of this audio cannot be told.
export function audioUnproven(read: AudioLengths): boolean {
  return !!read.analysisMs && !read.fileMs
}

// The analysis is of this recording but sits a few frames off its file, out of its format's band
// (analysisShift.ts) and under what analysedOtherAudio already tells.
export function shiftedAudio(read: AudioLengths & { format: OtherAudioFormat }): boolean {
  const { analysisMs, fileMs, format } = read
  if (!analysisMs || !fileMs) return false
  return spanSuspect(format, fileMs, analysisMs) && !analysedOtherAudio(read)
}
