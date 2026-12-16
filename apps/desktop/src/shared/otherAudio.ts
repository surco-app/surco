// A DJ program keeps its analysis by the row and not by the file: a row pointed at another
// file, or a file replaced in place, keeps the grid, wave and phrases of the audio it had. The
// same recording at another speed is a few per cent longer or shorter, while the program's
// wave and Surco's decode of one file differ by a few frames. Each length must be its own
// side's: the row's Length is written with the analysis and goes stale with it.
const OTHER_AUDIO_RATIO = 0.02

export function analysedOtherAudio(read: { analysisMs?: number; fileMs?: number }): boolean {
  const { analysisMs, fileMs } = read
  if (!analysisMs || !fileMs) return false
  return Math.abs(analysisMs - fileMs) / fileMs > OTHER_AUDIO_RATIO
}
