import type { ReplaceShift } from '../shared/replaceShift'
import type { MeasuredPair } from './duplicateReplace'
import type { EngineShift } from './engineRepoint'
import type { RekordboxRepoint } from './rekordboxBatch'
import type { RekordboxMeta } from './rekordboxMetadata'

// What a finished conversion has to tell rekordbox, or null when it has nothing to say.
//
// Deliberately simpler than the Traktor rule next to it in ffmpeg.ts. Traktor addresses a
// track as volume + directory + file and only ever rewrites the file part, so a
// conversion that writes into a different folder cannot be followed there and is left
// pointing at the original on purpose. rekordbox keeps the whole path in one column, so
// the entry can follow the file wherever it landed — which is what the user asked for.
export function rekordboxRepointFor(
  input: string,
  output: string,
  // The file this conversion supersedes, when it is replacing a copy already in the
  // library. That file — not the one being converted — is what the collection has indexed:
  // a FLAC downloaded into some folder has never been in rekordbox, so repointing from it
  // matched nothing and left the entry on the old MP3.
  options: {
    replaces?: string
    meta?: RekordboxMeta
    // Set when the conversion rewrote the audio rather than copying it: where each file's
    // first sample sits in rekordbox's timeline (see rekordboxTimeline.ts), how much
    // silence was cut from the start and the rate the audio was resampled to, if it was.
    audio?: {
      sourceShiftMs: number
      outputShiftMs: number
      trimmedMs: number
      sampleRateHz?: number
      // The output's exact length in samples, when a trim or a resample changed it.
      sampleCount?: number
    }
    // How far the replacement moved the audio against the file it replaces, measured on
    // what ffmpeg decodes: positive when the new file's audio starts later.
    replaceShift?: ReplaceShift
    // Where rekordbox places the first sample of the replaced file and of the replacement,
    // the replacement's real rate and, if the conversion counted it, its length in samples.
    replaceAudio?: {
      oldShiftMs: number
      newShiftMs: number
      sampleRateHz?: number
      sampleCount?: number
    }
    // The size of the file the row is on before the conversion: the source rewritten on its
    // own path, or the replaced file.
    fromBytes?: number
    names?: RekordboxRepoint['names']
    engineRating?: number
  } = {},
): RekordboxRepoint | null {
  const from = options.replaces ?? input
  // A replacement's cues were set on the old file's audio: they follow it by the measured
  // shift, plus the difference in where rekordbox places each file's first sample. Engine
  // DJ and VirtualDJ count from the first sample with no lead, and their shift subtracts a
  // trim, so audio that starts later is a negative trim.
  const moved =
    options.replaces && options.replaceShift && 'moved' in options.replaceShift
      ? options.replaceShift.moved
      : undefined
  const replaceAudio = options.replaceAudio ?? { oldShiftMs: 0, newShiftMs: 0 }
  const replaceCueShiftMs =
    moved === undefined ? 0 : Math.round(moved + replaceAudio.newShiftMs - replaceAudio.oldShiftMs)
  // A replacement points the row at another file, and rekordbox never analyses a repointed
  // file by itself (measured 24/10), so its waveform and grid would keep describing the old
  // one even when the samples were copied: it gets the same re-analysis a re-encoded one
  // does. Only a measure that matched both ends of the two files at one spot of rekordbox's
  // timeline vouches for the same audio, and keeps a grid the DJ may have corrected by hand.
  // A shift of zero is not enough alone: the lossless master of a LAME MP3 measures 0 on
  // ffmpeg's clock yet sits 51 ms earlier in rekordbox's. Another master measured on the
  // envelope moves its cues all the same, but its grid and waveform are not the old file's,
  // and its speed can differ a hair from it: rekordbox draws its own grid and the cues then
  // settle on it.
  const otherMaster =
    !!options.replaces &&
    !!options.replaceShift &&
    'moved' in options.replaceShift &&
    options.replaceShift.master === 'other'
  const reanalyse =
    !!options.replaces && !!options.replaceShift && (moved === undefined || otherMaster)
  const audio =
    options.replaces && (options.audio || reanalyse || replaceCueShiftMs !== 0)
      ? { cueShiftMs: replaceCueShiftMs }
      : options.audio && {
          cueShiftMs: Math.round(
            options.audio.outputShiftMs - options.audio.sourceShiftMs - options.audio.trimmedMs,
          ),
        }
  // Engine DJ keeps cues in samples at the old file's rate, so a replacement at another rate
  // has to hand it the new one even when the shift was not trusted and nothing moves in time.
  const engineShift: EngineShift | undefined =
    moved !== undefined || (options.replaces && replaceAudio.sampleRateHz)
      ? {
          trimmedMs: moved === undefined ? 0 : 0 - Math.round(moved),
          ...(replaceAudio.sampleRateHz ? { sampleRateHz: replaceAudio.sampleRateHz } : {}),
          ...(replaceAudio.sampleCount ? { sampleCount: replaceAudio.sampleCount } : {}),
        }
      : options.audio &&
          !options.replaces &&
          (options.audio.trimmedMs > 0 || options.audio.sampleRateHz || options.audio.sampleCount)
        ? {
            trimmedMs: options.audio.trimmedMs,
            ...(options.audio.sampleRateHz ? { sampleRateHz: options.audio.sampleRateHz } : {}),
            ...(options.audio.sampleCount ? { sampleCount: options.audio.sampleCount } : {}),
          }
        : undefined
  const extra = {
    ...(options.meta ? { meta: options.meta } : {}),
    ...(audio ? { audio } : {}),
    ...(engineShift ? { engineShift } : {}),
    ...(reanalyse ? { reanalyse: true as const } : {}),
    ...(otherMaster ? { snapToGrid: true as const } : {}),
    ...(options.fromBytes !== undefined ? { fromBytes: options.fromBytes } : {}),
    ...(options.names ? { names: options.names } : {}),
    ...(options.engineRating !== undefined ? { engineRating: options.engineRating } : {}),
  }
  if (from === output && !options.meta && !audio) return null
  return { from, to: output, ...(options.replaces ? { replaced: true as const } : {}), ...extra }
}

// A removed duplicate's lone row moves onto the kept copy as a Replace would move it, for every
// library whose writer takes a RekordboxRepoint's shift and re-analysis. A library that stores
// the kept file's length in samples (Engine DJ, VirtualDJ) asks for its count.
export async function asReplace(
  { from, to, measure, samples }: MeasuredPair,
  counted = false,
): Promise<RekordboxRepoint> {
  if (!measure) return { from, to }
  const { shift, replaceAudio } = await measure()
  const sampleCount = counted ? await samples?.() : undefined
  // Never null: that is a conversion onto its own path, and a lone removed copy is never on the
  // kept file's path (the same row would have matched both and been no-match).
  return rekordboxRepointFor(from, to, {
    replaces: from,
    replaceShift: shift,
    replaceAudio: { ...replaceAudio, ...(sampleCount ? { sampleCount } : {}) },
  }) as RekordboxRepoint
}
