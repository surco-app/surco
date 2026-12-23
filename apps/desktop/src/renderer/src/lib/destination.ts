import { tagsOnly } from '../../../shared/audioProcessing'
import { type Destination as SettingsDestination, toDestination } from '../../../shared/destination'
import {
  editsInPlace,
  formatMatchesInput,
  hasFormatEquivalent,
  insideFolder,
} from '../../../shared/format'
import { isLibraryTrack } from '../../../shared/trackOrigin'
import type {
  DeclickConfig,
  FormatSetting,
  NormalizeConfig,
  OutputFormat,
  Settings,
} from '../../../shared/types'
import type { LibraryVerdict } from '../hooks/useLibraryVerdict'
import type { TrackItem } from '../types'
import { jobAudio } from './reapply'
import { fileHoldsTrack } from './upToDate'

export { settingsDestination, toDestination } from '../../../shared/destination'

// Replace in library is a pick of the library button alone, not a place Settings can store:
// it converts the track where the library keeps it and retires the old file.
export type Destination = SettingsDestination | 'library'
export type { SettingsDestination }

export const DESTINATIONS: SettingsDestination[] = ['folder', 'appleMusic', 'beside', 'overwrite']

// The library button's picks once the format changes: a copy is the default, since the DJ
// pressing Convert to get an MP3 to send lost the AIFF the library used (23/12). Apple Music
// would add the same song a second time, and Edit the original is what Replace does.
export const LIBRARY_DESTINATIONS: readonly Destination[] = ['beside', 'folder', 'library']

// Whether the button offers a pick for this track: a library track its own picks, a loose one
// any but Replace in library. A pick remembered or made before main answered may be neither.
export function offersDestination(d: Destination, libraryRow: boolean): boolean {
  return libraryRow ? LIBRARY_DESTINATIONS.includes(d) : d !== 'library'
}

// Maps the radio choice onto the stored booleans: Apple Music keeps its own imported
// copy, so choosing it drops the output-folder one. Beside-original writes its copy next
// to the source and does not add it to Apple Music. Overwrite rewrites the source
// itself, so it does not add to Apple Music either.
export function fromDestination(d: SettingsDestination): {
  addToAppleMusic: boolean
  keepOutputCopy: boolean
  overwriteOriginal: boolean
  convertBesideOriginal: boolean
} {
  if (d === 'overwrite') {
    return {
      addToAppleMusic: false,
      keepOutputCopy: true,
      overwriteOriginal: true,
      convertBesideOriginal: false,
    }
  }
  if (d === 'beside') {
    return {
      addToAppleMusic: false,
      keepOutputCopy: true,
      overwriteOriginal: false,
      convertBesideOriginal: true,
    }
  }
  return {
    addToAppleMusic: d !== 'folder',
    keepOutputCopy: d !== 'appleMusic',
    overwriteOriginal: false,
    convertBesideOriginal: false,
  }
}

// The row gets the library button: a library uses the file and it has a format of its own to
// stay in. Main converts a file with none (.opus, .ogg…) as a loose one.
export function isLibraryRow(
  t: Pick<TrackItem, 'inputPath' | 'programs' | 'fromAppleMusic' | 'held'>,
): boolean {
  return isLibraryTrack(t) && hasFormatEquivalent(t.inputPath)
}

// A library track is never newly added to Music, from the convert button, its done footer or
// the palette. A Music row keeps the offer, which updates the entry it already has.
export function neverToMusic(
  tracks: readonly Pick<TrackItem, 'inputPath' | 'programs' | 'fromAppleMusic' | 'held'>[],
): boolean {
  return tracks.length > 0 && tracks.every((t) => isLibraryRow(t) && !t.fromAppleMusic)
}

// The facets a pick stands for in a loose job. Replace in library names no place for a loose
// file, so a loose job under it reads Settings, as with no pick at all.
export function looseFacets(
  d: Destination | undefined,
): ReturnType<typeof fromDestination> | undefined {
  return d && d !== 'library' ? fromDestination(d) : undefined
}

// Where a library track converted to another format is copied, or undefined when the job is
// no copy: Replace in library picked, the format kept, or a loose track. Main writes the copy
// as a loose track with that destination and leaves the library alone (copyOutOfLibrary on
// the job). A job with no destination stays the library one: the editor always sends one for
// a library track, and a batch sends the one runDestination gives it.
export function copyOutOfLibrary(
  track: Pick<TrackItem, 'inputPath' | 'programs' | 'fromAppleMusic' | 'held'>,
  format: OutputFormat,
  destination: Destination | undefined,
): 'beside' | 'folder' | undefined {
  if (!isLibraryRow(track) || formatMatchesInput(format, track.inputPath)) return undefined
  if (destination === undefined || destination === 'library') return undefined
  return destination === 'folder' ? 'folder' : 'beside'
}

type WriteFacets = Pick<
  ReturnType<typeof fromDestination>,
  'addToAppleMusic' | 'overwriteOriginal' | 'convertBesideOriginal'
>

const musicTakes = (addToAppleMusic: boolean, macOS: boolean, format: OutputFormat): boolean =>
  addToAppleMusic && macOS && format !== 'flac'

// Where main's planDestination (processTrack.ts) writes one job, so the button, the batch
// label and the confirmations promise what main does. A library job carries no destination:
// kept in its format it is updated where it is, converted it is written in its own folder and
// the old file retired, as Edit the original does. Only a format change of a track Music holds
// by id still goes through Music, with the Settings facets, since the job sends none of its
// own. A loose job goes where it is sent; in its own format to the output folder it is a copy
// there, unless the file already lives in that folder. A library track copied out of the
// library (copyOutOfLibrary) is written as that loose job.
export function plannedWrite({
  track,
  format,
  picked: loosePicked,
  settings,
  macOS,
  destination,
}: {
  track: Pick<TrackItem, 'inputPath' | 'programs' | 'fromAppleMusic' | 'held' | 'musicPersistentId'>
  format: OutputFormat
  picked: WriteFacets
  settings: WriteFacets & { outputDir: string }
  macOS: boolean
  destination?: Destination
}): { library: boolean; inPlace: boolean; inSourceFolder: boolean; overwrites: boolean } {
  const sameFormat = formatMatchesInput(format, track.inputPath)
  const copy = copyOutOfLibrary(track, format, destination)
  const picked = copy ? fromDestination(copy) : loosePicked
  const libraryRow = isLibraryRow(track) && !copy
  const library =
    libraryRow &&
    (sameFormat || !track.musicPersistentId || !musicTakes(settings.addToAppleMusic, macOS, format))
  if (library) return { library, inPlace: true, inSourceFolder: true, overwrites: true }
  // A library row reaching here is a Music replacement: one file, where Music files it, so the
  // Settings word on the original adds no second file beside it (main's musicReplaces).
  const facets = libraryRow
    ? { ...settings, overwriteOriginal: false, convertBesideOriginal: false }
    : picked
  const overwrites = facets.overwriteOriginal
  const beside = facets.convertBesideOriginal && !overwrites
  const copiesToFolder =
    sameFormat &&
    !overwrites &&
    !beside &&
    !musicTakes(facets.addToAppleMusic, macOS, format) &&
    !insideFolder(track.inputPath, settings.outputDir)
  const rewrites = editsInPlace(format, track.inputPath, overwrites, copiesToFolder)
  return {
    library,
    inPlace: !beside && rewrites,
    inSourceFolder: beside || rewrites,
    overwrites,
  }
}

// Whether a conversion lands only in Music's media folder, as main's isAppleMusicOnly reads the
// job: Music takes it, no copy stays in the output folder, Engine DJ gets none and it is not
// rewritten where it lives. A library row sends no destination, so main reads Settings for it,
// and one Music replaces gets nothing for Engine DJ (main's musicReplaces). A copy out of the
// library goes where its own destination says.
export function landsOnlyInMusic({
  track,
  picked,
  settings,
  macOS,
  format,
  inPlace,
  destination,
}: {
  track: Pick<TrackItem, 'inputPath' | 'programs' | 'fromAppleMusic' | 'held'>
  picked: Pick<ReturnType<typeof fromDestination>, 'addToAppleMusic' | 'keepOutputCopy'>
  settings: { addToAppleMusic: boolean; keepOutputCopy: boolean; addToEngineDj: boolean }
  macOS: boolean
  format: OutputFormat
  inPlace: boolean
  destination?: Destination
}): boolean {
  const copy = copyOutOfLibrary(track, format, destination)
  const libraryRow = isLibraryRow(track) && !copy
  const facets = copy ? fromDestination(copy) : libraryRow ? settings : picked
  const keepsCopy =
    facets.keepOutputCopy ||
    (facets.addToAppleMusic && settings.addToAppleMusic && settings.keepOutputCopy)
  return (
    musicTakes(facets.addToAppleMusic, macOS, format) &&
    !keepsCopy &&
    !(settings.addToEngineDj && !libraryRow) &&
    !inPlace
  )
}

export type ExportDestinationContext = {
  item: TrackItem
  isMulti: boolean
  picked: ReturnType<typeof fromDestination>
  format: OutputFormat
  normalizeCfg: NormalizeConfig | undefined
  declickCfg: DeclickConfig | undefined
  normalize: Settings['normalize']
  declick: Settings['declick']
  destinationPicked: boolean
  destination: Destination
  addToAppleMusic: boolean
  formatPick: FormatSetting
  overwriteOriginal: boolean
  convertBesideOriginal: boolean
  macOS: boolean
  outputDir: string
}

export type ExportDestination = {
  library: boolean
  willEditInPlace: boolean
  inSourceFolder: boolean
  lossyOverwrite: boolean
  tagsOnlyExport: boolean
  batchDestination: Destination
}

export function exportDestination({
  item,
  isMulti,
  picked,
  format,
  normalizeCfg,
  declickCfg,
  normalize,
  declick,
  destinationPicked,
  destination,
  addToAppleMusic,
  formatPick,
  overwriteOriginal,
  convertBesideOriginal,
  macOS,
  outputDir,
}: ExportDestinationContext): ExportDestination {
  const {
    library,
    inPlace: willEditInPlace,
    inSourceFolder,
  } = plannedWrite({
    track: item,
    format,
    picked,
    settings: { addToAppleMusic, overwriteOriginal, convertBesideOriginal, outputDir },
    macOS,
    destination,
  })
  // Overwriting a lossless master (WAV/AIFF/FLAC) with MP3 is the one irreversible,
  // quality-losing case worth a sharper warning before the user commits to it. It warns of
  // the Edit the original pick, which a library track does not have, nor its copy.
  const lossyOverwrite =
    !library &&
    !copyOutOfLibrary(item, format, destination) &&
    picked.overwriteOriginal &&
    format === 'mp3' &&
    !formatMatchesInput('mp3', item.inputPath)
  const tagsOnlyExport =
    !isMulti &&
    tagsOnly(
      formatMatchesInput(format, item.inputPath),
      jobAudio(item, normalizeCfg, declickCfg, { normalize, declick }),
    )
  // Replace in library is no row of the loose menu a selection with a loose track shows, so
  // carried into it the run reads Settings, and so does the menu.
  const batchDestination =
    destinationPicked && destination !== 'library'
      ? destination
      : toDestination(
          addToAppleMusic && macOS,
          formatPick === 'flac',
          overwriteOriginal,
          convertBesideOriginal,
        )
  return {
    library,
    willEditInPlace,
    inSourceFolder,
    lossyOverwrite,
    tagsOnlyExport,
    batchDestination,
  }
}

export type ExportReadinessContext = {
  item: TrackItem
  isMulti: boolean
  picked: ReturnType<typeof fromDestination>
  format: OutputFormat
  inLibrary: LibraryVerdict['inLibrary']
  willEditInPlace: boolean
  tagsOnlyExport: boolean
  defaultOutputName: string
  incomplete: boolean
  batchAddsToMusic: boolean
  batchTagsOnly: boolean
  selectionHeld: boolean
  library: boolean
  asciiFileNames: boolean
}

export type ExportReadiness = {
  addsToMusic: boolean
  upToDate: boolean
}

export function exportReadiness({
  item,
  isMulti,
  picked,
  format,
  inLibrary,
  willEditInPlace,
  tagsOnlyExport,
  defaultOutputName,
  incomplete,
  batchAddsToMusic,
  batchTagsOnly,
  selectionHeld,
  library,
  asciiFileNames,
}: ExportReadinessContext): ExportReadiness {
  // A library track is never newly added to Music from here (main's addsToMusic).
  const addsToMusic =
    !isMulti &&
    !library &&
    picked.addToAppleMusic &&
    willEditInPlace &&
    formatMatchesInput(format, item.inputPath) &&
    inLibrary === 'no' &&
    !item.fromAppleMusic
  const upToDate = isMulti
    ? !batchAddsToMusic && !incomplete && batchTagsOnly && selectionHeld
    : !addsToMusic &&
      !incomplete &&
      willEditInPlace &&
      tagsOnlyExport &&
      fileHoldsTrack(item, defaultOutputName, asciiFileNames)
  return { addsToMusic, upToDate }
}
