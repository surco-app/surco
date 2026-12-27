import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import log from 'electron-log/main'
import { anlzSections } from './anlz'
import type { colourWaves, monoWaves } from './anlzWaves'
import { replaceSection } from './anlzWrite'
import type { OwnAnalysisJob } from './ownAnalysis'
import { type AnlzPaths, replaceAtomically } from './rekordboxGridWrite'
import type { BatchResult, QueueOp } from './rekordboxQueueOps'
import { relocatedSave } from './relocatedAnswers'

// What crosses the worker boundary: a Buffer arrives as a plain Uint8Array.
type Sections<T> = { [K in keyof T]: Uint8Array }

export interface AnalysisWaves {
  mono: Sections<ReturnType<typeof monoWaves>>
  colour: Sections<ReturnType<typeof colourWaves>>
}

// The length of audio the waves were drawn for, as rekordbox reads it off PWV5: 150 columns a
// second (colorWaveSpanMs).
export function waveSpanMs(waves: AnalysisWaves): number | undefined {
  const s = Buffer.from(waves.colour.pwv5)
  if (s.length < 20) return undefined
  const count = Math.min(s.readUInt32BE(16), Math.floor((s.length - s.readUInt32BE(4)) / 2))
  return count > 0 ? (count * 1000) / 150 : undefined
}

// Where rekordbox keeps each wave (docs/anlz-secciones.md), the same files Surco's own analysis
// writes them to.
const placed = (waves: AnalysisWaves) => ({
  dat: { PWAV: waves.mono.pwav, PWV2: waves.mono.pwv2 },
  ext: { PWV3: waves.mono.pwv3, PWV5: waves.colour.pwv5, PWV4: waves.colour.pwv4 },
  twoEx: { PWV7: waves.colour.pwv7, PWV6: waves.colour.pwv6, PWVC: waves.colour.pwvc },
})

// Only the waves are swapped, each whole in its own place, and the phrases when the save moved
// them onto other beats: the grid, the cues and whatever else rekordbox keeps stay byte for
// byte. A wave the analysis does not have is not
// added, nor is a file it does not have made: rekordbox did not draw it, and Surco does not
// know what it would make of one it did not write.
export async function writeWaveFiles(
  paths: AnlzPaths,
  waves: AnalysisWaves,
  written: string[],
  phrases?: (ext: Buffer) => Buffer | null,
): Promise<void> {
  const files = { ...paths, twoEx: paths.dat.replace(/\.DAT$/, '.2EX') }
  for (const [part, waveSections] of Object.entries(placed(waves)) as [
    keyof typeof files,
    Record<string, Uint8Array>,
  ][]) {
    const path = files[part]
    if (!existsSync(path)) continue
    let bytes: Buffer = await readFile(path)
    const moved = part === 'ext' && phrases ? phrases(bytes) : null
    const sections: Record<string, Uint8Array> = moved
      ? { ...waveSections, PSSI: moved }
      : waveSections
    const has = new Set(anlzSections(bytes).map((s) => s.tag))
    const tags = Object.keys(sections).filter((tag) => has.has(tag))
    if (tags.length === 0) continue
    for (const tag of tags) bytes = replaceSection(bytes, tag, Buffer.from(sections[tag]))
    await replaceAtomically(path, bytes, written)
  }
}

// Kept for the saves the queue may try more than once while rekordbox stays open, so each file
// is decoded once and not on every try. Every try asks for all the relocated saves queued, a
// crate's worth at times; the waves of a ten-minute track take about 0.6 MB, let go once its
// save is written (wavesWritten).
const KEPT = 64

// The files whose relocated saves a batch wrote, waves and all. A batch refused whole tells the
// saves it wrote before it stopped.
export function wavesWritten(ops: QueueOp[], result: BatchResult): string[] {
  const told = result.ok ? result.outcomes : (result.written ?? [])
  const applied = new Set(told.filter((o) => o.applied).map((o) => o.id))
  return ops.flatMap((op) =>
    op.kind === 'cues' && relocatedSave(op) && applied.has(op.id) ? [op.path] : [],
  )
}

// Today's waveforms of a track's file, drawn off the main thread on rekordbox's timeline like
// its own analysis. Null when the file cannot give them; that is not kept, a NAS that failed to
// serve the file once is asked again. Not through the analysis limiter: the DJ waits on the
// save, and the own analysis thread it is drawn on already runs one job at a time, so a save
// waits at most for the job under way there, not for every background pass queued.
export function todayWavesRunner(deps: {
  ffmpegPath: string
  properties: (path: string) => Promise<{ sampleRateHz: number; codec: string }>
  duration: (path: string) => Promise<number | null>
  shift: (path: string, sampleRate: number) => Promise<number>
  work: (job: OwnAnalysisJob) => Promise<AnalysisWaves | null>
}): ((file: string) => Promise<AnalysisWaves | null>) & { forget: (file: string) => void } {
  const kept = new Map<string, Promise<AnalysisWaves | null>>()
  const draw = async (file: string) => {
    const [props, seconds] = await Promise.all([deps.properties(file), deps.duration(file)])
    if (!seconds || !(seconds > 0) || !props.sampleRateHz) return null
    return deps.work({
      input: file,
      ffmpegPath: deps.ffmpegPath,
      sampleRate: props.sampleRateHz,
      codec: props.codec,
      shiftMs: await deps.shift(file, props.sampleRateHz),
      durationMs: Math.round(seconds * 1000),
    })
  }
  const failed = (file: string, err: unknown): null => {
    log.warn(`today's waveform not drawn for ${basename(file)}: ${String(err)}`)
    return null
  }
  const run = async (file: string): Promise<AnalysisWaves | null> => {
    const marks = await stat(file).catch((err) => failed(file, err))
    if (!marks) return null
    const key = `${file}\0${marks.size}\0${marks.mtimeMs}`
    let waves = kept.get(key)
    if (!waves) {
      waves = draw(file)
      kept.set(key, waves)
      if (kept.size > KEPT) kept.delete(kept.keys().next().value as string)
    }
    const out = await waves.catch((err) => failed(file, err))
    if (!out && kept.get(key) === waves) kept.delete(key)
    return out
  }
  const forget = (file: string): void => {
    for (const key of [...kept.keys()]) if (key.startsWith(`${file}\0`)) kept.delete(key)
  }
  return Object.assign(run, { forget })
}
