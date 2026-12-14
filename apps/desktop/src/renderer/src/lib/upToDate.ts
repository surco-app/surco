import { foldAccents } from '../../../shared/foldAccents'
import { fileNamePart } from '../../../shared/format'
import { sanitizeOutputName } from '../../../shared/outputName'
import type { TrackItem } from '../types'
import { hasStagedEdits } from './sessionEdits'

// Whether the file on disk already holds everything the editor shows for this track, so a
// tags-only update would write nothing new: read from disk, no staged edit, no values a
// library filled in or a title the file lacks, and the name it would be saved under is
// the one it has or the one a program that uses the file kept it from. One track and a selection both ask this of each track, so the footer
// goes quiet on the same evidence either way. The format, destination and required tags
// are the editor's and are checked by the caller; the name the naming pattern gives the
// track comes in resolved. Both names are spelled the way the writer spells them (planDestination):
// folded under «ASCII file names», cleaned of what a disk cannot hold, and equal to the one
// on disk in either Unicode form.
export function fileHoldsTrack(
  track: TrackItem,
  defaultOutputName: string,
  asciiFileNames: boolean,
): boolean {
  const written = (name: string) =>
    sanitizeOutputName(
      asciiFileNames ? foldAccents(name) : name,
      track.fileName,
      track.fileName,
    ).normalize('NFC')
  return (
    track.status === 'idle' &&
    track.diskSignature !== undefined &&
    !hasStagedEdits(track) &&
    track.fillSignature !== track.diskSignature &&
    !(track.notInFile?.signature === track.diskSignature && track.notInFile.fields.length > 0) &&
    nameHolds(track, written(fileNamePart(track.outputName?.trim() || defaultOutputName)), written)
  )
}

// Last of the checks: spelling the name the writer's way costs the most, and a selection
// of thousands asks it of every track on each change.
function nameHolds(track: TrackItem, name: string, written: (name: string) => string): boolean {
  return (
    name === track.fileName.normalize('NFC') ||
    (track.nameHeld !== undefined && name === written(track.nameHeld))
  )
}
