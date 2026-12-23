import type { ConversionQuality } from '../shared/types'
import type { convertAudio } from './ffmpeg'
import type { ProcessTrackDeps } from './processTrack'

// The job's arguments in the order ffmpeg's convertAudio takes them, with what main reads at job
// time slotted in. Every one is forwarded, none dropped: this adapter used to stop at
// foreignRemoved, so the path the conversion supersedes never reached ffmpeg and the repoint fell
// back to the file being converted, a FLAC in a download folder rekordbox has never indexed
// (measured from the user's log 15/09: from= named the FLAC and the lookup found zero rows). A
// copy out of the library dropped here would move the source's program rows onto the copy.
export function convertAudioArgs(
  [
    input,
    output,
    format,
    meta,
    coverPath,
    normalize,
    removeCover,
    onChild,
    onTmp,
    declick,
    trim,
    clearExtras,
    foreignRemoved,
    replacesPath,
    keepOverwritten,
    rewritesSource,
    keepAudio,
    reviewAgainst,
    copyOutOfLibrary,
  ]: Parameters<ProcessTrackDeps['convertAudio']>,
  run: { quality: Partial<ConversionQuality>; finderCovers: boolean; isCancelled: () => boolean },
): Parameters<typeof convertAudio> {
  return [
    input,
    output,
    format,
    meta,
    coverPath,
    normalize,
    removeCover,
    run.quality,
    onChild,
    onTmp,
    run.finderCovers,
    declick,
    trim,
    clearExtras,
    foreignRemoved,
    replacesPath,
    run.isCancelled,
    keepOverwritten,
    rewritesSource,
    keepAudio,
    reviewAgainst,
    copyOutOfLibrary,
  ]
}
