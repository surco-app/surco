import type { FormatSetting, OutputFormat } from './types'

// AIFF rips use both .aif and .aiff; everything else is a single extension. These
// mirror the input-detection ffmpeg.ts uses to decide on a stream copy.
const INPUT_EXT: Record<OutputFormat, RegExp> = {
  mp3: /\.mp3$/i,
  wav: /\.wav$/i,
  flac: /\.flac$/i,
  aiff: /\.aiff?$/i,
  // ALAC's container. An .m4a may hold lossy AAC instead, which planConversion copies
  // untouched rather than decoding it: the container is what the file is kept in. An .mp4 is
  // that same container.
  alac: /\.(m4a|mp4)$/i,
}

// An .m4a or .mp4: iTunes atoms for tags, AAC or ALAC inside.
export function isMp4Container(path: string): boolean {
  return INPUT_EXT.alac.test(path)
}

export function isMp4File(path: string): boolean {
  return /\.mp4$/i.test(path)
}

// True when the chosen export format is the one the file is already in, so the audio is
// stream-copied and only the tags change. Whether that lands on the original or on a copy
// in the output folder is editsInPlace's call.
export function formatMatchesInput(format: OutputFormat, input: string): boolean {
  return INPUT_EXT[format].test(input)
}

export function sameAudioFormat(a: string, b: string): boolean {
  return Object.values(INPUT_EXT).some((ext) => ext.test(a) && ext.test(b))
}

// The on-disk extension for a chosen output format. Every format names its own
// extension except ALAC, which lives in an MPEG-4 container (.m4a). An .mp4 kept in its
// container keeps its extension too: it may hold a video, and an .m4a refuses some of them.
export function formatExtension(format: OutputFormat, inputPath = ''): string {
  if (format !== 'alac') return format
  return isMp4File(inputPath) ? 'mp4' : 'm4a'
}

export const fileNamePart = (name: string): string => name.slice(name.lastIndexOf('/') + 1)

// Whether a path lies somewhere under a folder. The volumes Surco runs on ignore case, macOS
// hands names back decomposed (NFD) and Windows writes backslashes, so one folder reaches
// here spelled several ways; compared raw, a file inside it read as outside.
export function insideFolder(path: string, folder: string | undefined): boolean {
  if (!folder) return false
  const key = (p: string) =>
    p.normalize('NFC').replaceAll('\\', '/').toLowerCase().replace(/\/+$/, '')
  return key(path).startsWith(`${key(folder)}/`)
}

// Whether an export edits the source file in place (rewrite/rename where it lives)
// instead of writing a fresh file elsewhere: the target format is the one the file is
// already in, or overwrite mode forces it. `copiesToFolder` is the exception to the first
// rule: a loose track sent to the output folder is copied there in its own format too,
// its original left alone. Overwrite never forces ALAC over another format's file: an
// .m4a is only rewritten in place as its own container, where planConversion keeps an AAC
// stream as AAC. The main process and the editor's warnings both decide through here so
// what the UI promises is what resolveOutputTarget does.
export function editsInPlace(
  format: OutputFormat,
  inputPath: string,
  overwriteOriginal = false,
  copiesToFolder = false,
): boolean {
  return (
    (overwriteOriginal && format !== 'alac') ||
    (formatMatchesInput(format, inputPath) && !copiesToFolder)
  )
}

// A source an MP3 cannot give back: lossless, or an .m4a whether it holds ALAC or AAC. Main
// and the editor's confirmation both ask before an MP3 replaces one with no backup kept.
export const IRREVERSIBLE_TO_MP3 = /\.(wav|aiff?|flac|m4a|mp4)$/i

// Whether 'source' has a real OutputFormat to keep a file in. Surco imports .opus,
// .ogg, .oga and .aac, none of which INPUT_EXT maps to — resolveJobFormat
// would fall back and transcode those, which the renderer's 'source' skip (see
// useTrackProcessing.processOne) uses this to catch before that fallback ever fires.
export function hasFormatEquivalent(inputPath: string): boolean {
  return (Object.keys(INPUT_EXT) as OutputFormat[]).some((f) => formatMatchesInput(f, inputPath))
}

// Turns the Default format setting into the format a single job will actually use.
// 'source' keeps each file in the format it already has, which is what lets a mixed
// batch be tagged without re-encoding — planConversion stream-copies when input and
// output formats agree. Inputs with no matching output format (Surco imports .opus,
// .ogg and .aac, which no OutputFormat represents) fall back and transcode, the
// same as they do today. An .m4a or .mp4 resolves to ALAC, its container, AAC or not.
// Upconverting an mp3 or an AAC m4a to lossless can't restore what the lossy encoder
// discarded — the file only grows. With the Keep MP3 setting the source keeps its
// format, which routes the job into the same stream-copy path a same-format export
// already takes.
export function resolveJobFormat(
  setting: FormatSetting,
  inputPath: string,
  fallback: OutputFormat,
  keepMp3 = false,
  // True for a track Music or a DJ program lists (keepsOwnFormat). Such a track is not a
  // loose file: it belongs to a collection the user has already organised, so its format is
  // respected the way its tags are. A WAV imported that way used to offer "Convert to
  // AIFF" off the app's default destination, rewriting a file the user's library already
  // indexed without anyone asking for it.
  fromLibrary = false,
  // True once the user picked a format by hand for this job. Their choice wins over the
  // respect for the original: asking for AIFF means AIFF, imported or not.
  formatChosen = false,
  // The stream an .m4a holds, once known. ALAC is already lossless, so the Keep rule, which
  // spares lossy audio a pointless upconversion, does not hold it back. Unknown is held: an
  // .m4a is AAC far more often.
  codec?: string,
): OutputFormat {
  if (keepMp3 && formatMatchesInput('mp3', inputPath)) return 'mp3'
  if (keepMp3 && formatMatchesInput('alac', inputPath) && codec !== 'alac') return 'alac'
  if (fromLibrary && !formatChosen) {
    const own = (Object.keys(INPUT_EXT) as OutputFormat[]).find((f) =>
      formatMatchesInput(f, inputPath),
    )
    if (own) return own
  }
  if (setting !== 'source') return setting
  const match = (Object.keys(INPUT_EXT) as OutputFormat[]).find((f) =>
    formatMatchesInput(f, inputPath),
  )
  return match ?? fallback
}

// Whether a run would re-encode an MP3 over itself while an active filter (normalize,
// trim or declick) is forcing planConversion off its stream-copy shortcut (see
// ffmpeg.ts's copyOk). MP3 is the only lossy OutputFormat, so it is the only case where
// that forced re-encode permanently degrades the sole copy of the file — every other
// format is lossless and gains nothing from a warning here.
export function reencodesLossyInPlace(
  setting: FormatSetting,
  inputPath: string,
  overwriteOriginal: boolean,
  filtersActive: boolean,
  fallback: OutputFormat,
  keepMp3 = false,
  // copiesToFolder: the run writes the file anew elsewhere (a loose file to the output folder,
  // or beside the original), so even in its own format the original is left alone.
  source: {
    fromLibrary?: boolean
    formatChosen?: boolean
    lossyM4a?: boolean
    copiesToFolder?: boolean
  } = {},
): boolean {
  if (!filtersActive) return false
  const resolved = resolveJobFormat(
    setting,
    inputPath,
    fallback,
    keepMp3,
    source.fromLibrary,
    source.formatChosen,
  )
  const lossy =
    resolved === 'mp3' ||
    (resolved === 'alac' && formatMatchesInput('alac', inputPath) && !!source.lossyM4a)
  return lossy && editsInPlace(resolved, inputPath, overwriteOriginal, source.copiesToFolder)
}

// Whether the Keep MP3 rule applies to a whole batch. A batch pins one format for the
// run, losing where it came from, so provenance is judged by value: no format, or the
// same value the setting holds, is settings-derived; a different value can only be an
// explicit menu pick, which wins over the rule.
export function batchKeepMp3(
  format: FormatSetting | undefined,
  outputFormat: FormatSetting,
  keepMp3Sources: boolean,
): boolean {
  return keepMp3Sources && (format === undefined || format === outputFormat)
}
