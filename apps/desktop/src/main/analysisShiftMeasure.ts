import { readFile, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { formatOfFile, type OtherAudioFormat, type OtherAudioShift } from '../shared/analysisShift'
import { ANALYSIS_SHIFT_NAMESPACE, cachedAnalysis } from './analysisCache'
import { colorWaveWords } from './anlz'
import { shiftedWords } from './cueWords'
import { isMp4, m4aIsAlac, m4aMoov, rekordboxShiftOfFile } from './rekordboxTimeline'
import { runInWorker } from './worker'

export type AnalysisShiftPriority = 'high' | 'renew'

// An M4A holds AAC or ALAC, and ALAC sits as close to its analysis as a WAV.
export async function fileFormatOf(file: string): Promise<OtherAudioFormat> {
  const kind = extname(file).toLowerCase()
  return formatOfFile(file, isMp4(kind) ? m4aIsAlac(await m4aMoov(file)) : undefined)
}

// How far today's file moved its audio from the one rekordbox analysed, piece by piece, or null
// when the analysis keeps no colour wave, the file cannot be decoded or holds no music. The wave
// rekordbox drew is all that is left of the old audio, so it is held against the same words
// decoded from today's file, moved onto rekordbox's timeline.
export async function analysisShiftOf(
  track: { file: string; ext: string; sampleRate: number },
  priority: AnalysisShiftPriority,
  words: (file: string, priority: AnalysisShiftPriority) => Promise<Uint16Array | null>,
): Promise<OtherAudioShift | null> {
  const { file, ext, sampleRate } = track
  let was: Uint16Array | null
  let marks: string
  try {
    const [audio, analysis, bytes] = await Promise.all([stat(file), stat(ext), readFile(ext)])
    was = colorWaveWords(bytes)
    // The cache keys by the file's path and date; its size and the analysis's own size and date
    // tell a file rewritten in the same second or an analysis rekordbox redid.
    marks = `${audio.size} ${analysis.size} ${analysis.mtimeMs}`
  } catch {
    return null
  }
  if (!was) return null
  const old = was
  return cachedAnalysis(`${ANALYSIS_SHIFT_NAMESPACE} ${marks}`, file, async () => {
    const decoded = await words(file, priority).catch(() => null)
    if (!decoded) return null
    const now = shiftedWords(decoded, await rekordboxShiftOfFile(file, sampleRate))
    return runInWorker<OtherAudioShift | null>({ type: 'analysisShift', was: old, now }, [
      old.buffer as ArrayBuffer,
      now.buffer as ArrayBuffer,
    ])
  })
}
