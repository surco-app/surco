import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import log from 'electron-log/main'
import {
  formatOfFile,
  type OtherAudioFormat,
  type OtherAudioShift,
  spanSuspect,
} from '../shared/analysisShift'
import type { AudioLengths } from '../shared/otherAudio'
import { ANALYSIS_SHIFT_NAMESPACE, cachedAnalysis } from './analysisCache'
import { colorWaveWords } from './anlz'
import { shiftedWords } from './cueWords'
import { isMp4, m4aIsAlac, m4aMoov, rekordboxShiftOfFile } from './rekordboxTimeline'
import { runInWorker } from './worker'

export type AnalysisShiftPriority = 'high' | 'renew'

const alacOf = new Map<string, Promise<boolean>>()

// An M4A holds AAC or ALAC, and ALAC sits as close to its analysis as a WAV. Every read of a
// crate asks this, so the moov is read only where the two bands judge the lengths differently,
// once per file and date; a header that cannot be read counts as AAC, the wider band.
export async function fileFormatOf(file: string, lengths: AudioLengths): Promise<OtherAudioFormat> {
  if (!isMp4(extname(file).toLowerCase())) return formatOfFile(file)
  const { analysisMs, fileMs } = lengths
  if (
    !analysisMs ||
    !fileMs ||
    spanSuspect('lossless', fileMs, analysisMs) === spanSuspect('aac', fileMs, analysisMs)
  )
    return 'aac'
  try {
    const key = `${file}\0${(await stat(file)).mtimeMs}`
    let alac = alacOf.get(key)
    if (!alac) {
      alac = m4aMoov(file).then(m4aIsAlac)
      alacOf.set(key, alac)
      alac.catch(() => alacOf.delete(key))
    }
    return formatOfFile(file, await alac)
  } catch {
    return 'aac'
  }
}

interface Kept {
  shift: OtherAudioShift | null
}

const measuring = new Map<
  string,
  { priority: AnalysisShiftPriority; run: Promise<OtherAudioShift | null> }
>()

// How far today's file moved its audio from the one rekordbox analysed, piece by piece, or null
// when the analysis keeps no colour wave, the file cannot be decoded or holds no music. The wave
// rekordbox drew is all that is left of the old audio, so it is held against the same words
// decoded from today's file, moved onto rekordbox's timeline. The sweep joins a measure already
// running for the track. The editor does not join the sweep's: its decode waits on 'renew' until
// every other queue is empty, minutes behind a folder's analysis, so the editor starts its own at
// 'high' and both keep the same answer.
export async function analysisShiftOf(
  track: { file: string; ext: string; sampleRate: number },
  priority: AnalysisShiftPriority,
  words: (file: string, priority: AnalysisShiftPriority) => Promise<Uint16Array | null>,
): Promise<OtherAudioShift | null> {
  const { file, ext } = track
  let marks: string
  try {
    const [audio, analysis] = await Promise.all([stat(file), stat(ext)])
    // rekordbox rewrites an analysis in place, often at the same size, and a tag edit can leave
    // a file at its size: both dates and sizes tell the track apart from the one measured.
    marks = `${audio.size} ${audio.mtimeMs} ${analysis.size} ${analysis.mtimeMs}`
  } catch {
    return null
  }
  const namespace = `${ANALYSIS_SHIFT_NAMESPACE} ${marks}`
  const key = `${namespace}\0${file}`
  const running = measuring.get(key)
  if (running && (running.priority === 'high' || priority === 'renew')) return running.run
  const entry = {
    priority,
    run: cachedAnalysis<Kept | null>(namespace, file, () => measure(track, priority, words)).then(
      (kept) => kept?.shift ?? null,
    ),
  }
  measuring.set(key, entry)
  void entry.run.finally(() => {
    if (measuring.get(key) === entry) measuring.delete(key)
  })
  return entry.run
}

// Null when the measure failed, and it is not kept: a file the NAS failed to serve once is tried
// again on the next pass of the sweep instead of going unmeasured until it changes. An analysis
// with no colour wave and a file with no music are answers, kept like a measure.
async function measure(
  { file, ext, sampleRate }: { file: string; ext: string; sampleRate: number },
  priority: AnalysisShiftPriority,
  words: (file: string, priority: AnalysisShiftPriority) => Promise<Uint16Array | null>,
): Promise<Kept | null> {
  try {
    const was = colorWaveWords(await readFile(ext))
    if (!was) return { shift: null }
    const decoded = await words(file, priority)
    if (!decoded) return null
    const now = shiftedWords(decoded, await rekordboxShiftOfFile(file, sampleRate))
    const shift = await runInWorker<OtherAudioShift | null>({ type: 'analysisShift', was, now }, [
      was.buffer as ArrayBuffer,
      now.buffer as ArrayBuffer,
    ])
    return { shift }
  } catch (err) {
    log.warn(`analysis shift not measured for ${basename(file)}: ${err}`)
    return null
  }
}
