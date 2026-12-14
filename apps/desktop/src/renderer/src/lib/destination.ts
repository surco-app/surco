import { tagsOnly } from '../../../shared/audioProcessing'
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

// Where a converted track ends up. Modeled as one choice rather than independent
// toggles so "no copy anywhere" can't be expressed: every option keeps at least one copy.
// 'beside' writes the conversion as a fresh file next to the source, original kept.
// 'overwrite' rewrites the source file itself in place instead of producing a copy.
// Shared by Settings and the onboarding wizard so the two can never map the choice apart.
export type Destination = 'folder' | 'appleMusic' | 'beside' | 'overwrite'

export const DESTINATIONS: Destination[] = ['folder', 'appleMusic', 'beside', 'overwrite']

// Reads the stored booleans back as the single radio choice. Overwrite is its own axis
// and wins outright, then beside-original, which is FLAC-proof (a fresh FLAC beside the
// source is fine). FLAC can't go to Apple Music, so while it's the format the remaining
// destination is pinned to the output folder. keepOutputCopy no longer forks the read:
// the retired "output folder + Apple Music" choice collapses onto Apple Music here, and
// the stored copy flag keeps honoring an old setting until the user next saves.
export function toDestination(
  addToAppleMusic: boolean,
  flac: boolean,
  overwriteOriginal: boolean,
  convertBesideOriginal = false,
): Destination {
  if (overwriteOriginal) return 'overwrite'
  if (convertBesideOriginal) return 'beside'
  if (flac || !addToAppleMusic) return 'folder'
  return 'appleMusic'
}

// Maps the radio choice onto the stored booleans: Apple Music keeps its own imported
// copy, so choosing it drops the output-folder one. Beside-original writes its copy next
// to the source and does not add it to Apple Music. Overwrite rewrites the source
// itself, so it does not add to Apple Music either.
export function fromDestination(d: Destination): {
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
// there, unless the file already lives in that folder.
export function plannedWrite({
  track,
  format,
  picked,
  settings,
  macOS,
}: {
  track: Pick<TrackItem, 'inputPath' | 'programs' | 'fromAppleMusic' | 'held' | 'musicPersistentId'>
  format: OutputFormat
  picked: WriteFacets
  settings: WriteFacets & { outputDir: string }
  macOS: boolean
}): { library: boolean; inPlace: boolean; inSourceFolder: boolean; overwrites: boolean } {
  const sameFormat = formatMatchesInput(format, track.inputPath)
  const libraryRow = isLibraryRow(track)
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
// and one Music replaces gets nothing for Engine DJ (main's musicReplaces).
export function landsOnlyInMusic({
  track,
  picked,
  settings,
  macOS,
  format,
  inPlace,
}: {
  track: Pick<TrackItem, 'inputPath' | 'programs' | 'fromAppleMusic' | 'held'>
  picked: Pick<ReturnType<typeof fromDestination>, 'addToAppleMusic' | 'keepOutputCopy'>
  settings: { addToAppleMusic: boolean; keepOutputCopy: boolean; addToEngineDj: boolean }
  macOS: boolean
  format: OutputFormat
  inPlace: boolean
}): boolean {
  const libraryRow = isLibraryRow(track)
  const facets = libraryRow ? settings : picked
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
  })
  // Overwriting a lossless master (WAV/AIFF/FLAC) with MP3 is the one irreversible,
  // quality-losing case worth a sharper warning before the user commits to it. It warns of
  // the Edit the original pick, which a library track does not have.
  const lossyOverwrite =
    !library &&
    picked.overwriteOriginal &&
    format === 'mp3' &&
    !formatMatchesInput('mp3', item.inputPath)
  const tagsOnlyExport =
    !isMulti &&
    tagsOnly(
      formatMatchesInput(format, item.inputPath),
      jobAudio(item, normalizeCfg, declickCfg, { normalize, declick }),
    )
  const batchDestination = destinationPicked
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
