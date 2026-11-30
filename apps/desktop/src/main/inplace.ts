import { stat, unlink } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { errorWithKey } from '../shared/errorKeys'
import { editsInPlace, fileNamePart, formatExtension } from '../shared/format'
import type { OutputFormat } from '../shared/types'
import { keepOriginal } from './originalKeeper'

// Cleans a generated output name that may carry "/" separators (subfolders the file-name
// template asks for). Each segment is sanitized of filesystem-illegal characters on its
// own so the slashes survive as directory boundaries, and a segment a blank field left
// empty is dropped so no stray "" directory is created. "/" is the cross-platform
// separator here; join() turns it into the OS one when the path is built.
// index.ts's sanitizeFilename is the flat-name sibling (cover .jpg export), where "/"
// is an illegal character, not a separator — the divergence is deliberate.
//
// A "." or ".." segment is dropped too, same as an empty one: the name is built from
// a template filled with tag values (artist, album…), which can come from Discogs
// metadata or a hand-edited field — untrusted text that reaches resolveOutputTarget's
// join(outputDir, name). Left in, ".." would let a crafted tag walk the write target
// out of outputDir entirely.
//
// Windows' rules apply on every platform, since libraries live on NAS shares both systems
// open: no control characters, no folder ending in a dot or space (Windows drops them, so
// the name written is not the name asked for; the file name keeps its dot, since the
// extension follows it), no device name (CON, NUL, COM1…, with or without
// an extension). A segment is capped at SEGMENT_MAX_BYTES, measured decomposed as macOS
// writes it, so the conversion's temp (a dot, ".tmp-xxxxxxxx" and the extension added)
// and a " (n)" bump still fit in the 255 bytes a name can hold.
const SEGMENT_MAX_BYTES = 230
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/i

function capBytes(segment: string): string {
  let out = ''
  for (const ch of segment) {
    if (Buffer.byteLength((out + ch).normalize('NFD')) > SEGMENT_MAX_BYTES) break
    out += ch
  }
  return out
}

const baseRules = (segment: string): string =>
  segment
    .replace(/[\\:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()

// `current` is the name the file has now, without its extension, given only when the
// write lands in the file's own folder. Asked for again (an update that keeps the name),
// it is a name already on this disk, so it is kept as it is: the rules renamed "Aux.wav"
// to "Aux_.wav", "Where's Your Head At?" to "Where's Your Head At-" or cut a long name
// short, and the original went to the backups with every library path still pointing at it.
//
// `source` is the name of the file being converted. A file name made only of dots ("...")
// has nothing left once its leading dots go, and dropped, the folder above it became the
// file name or the file was written as a hidden ".aiff"; the source's own name stands in.
export function sanitizeOutputName(name: string, current?: string, source?: string): string {
  if (current !== undefined && name.normalize('NFC') === current.normalize('NFC')) return name
  const segments = name.split('/')
  return segments
    .map((segment, i) => {
      const last = i === segments.length - 1
      const cleaned = capBytes(
        [...baseRules(segment)].map((ch) => (ch.charCodeAt(0) < 0x20 ? '-' : ch)).join(''),
      ).replace(last ? / +$/ : /[. ]+$/, '')
      const visible = cleaned.replace(/^[. ]+/, '')
      return (last && cleaned && !visible && source ? source : visible).replace(
        WINDOWS_DEVICE,
        '$1_',
      )
    })
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .join('/')
}

export interface OutputTarget {
  outputPath: string
  // True when the file is rewritten where it lives (in place) rather than written as a
  // new file in the output folder or beside the source.
  inPlace: boolean
}

// Decides where an export lands. Same format as the source → edit the original
// file right where it lives (rewrite tags, rename if the name changed), unless
// `copiesToFolder` says a loose track goes to the output folder: then it is a copy there
// under the whole name pattern, original kept, as a real conversion (e.g. WAV→MP3)
// always is. `overwriteOriginal` forces the in-place path regardless of format — except ALAC,
// which renders fresh unless the source is already an .m4a (see editsInPlace): the converted file replaces the
// source in its own folder, and removeRenamedOriginal drops the old-extension
// original afterwards. `besideOriginal` is the non-destructive sibling: a fresh
// file in the source's own folder, NEVER in place — inPlace false is what keeps
// removeRenamedOriginal from unlinking the source, whatever the format (a
// same-format target resolving to the source's own path is the caller's cue to
// bump the name). `name` is the already-sanitized base name.
export function resolveOutputTarget(
  inputPath: string,
  name: string,
  format: OutputFormat,
  outputDir: string,
  overwriteOriginal = false,
  besideOriginal = false,
  copiesToFolder = false,
  // A library track: written in its own folder whatever the format, ALAC included. Its
  // exception guards an .m4a that may hold AAC, which as its own container never gets here.
  library = false,
): OutputTarget {
  // The dir comes from the real inputPath (trusted), like the in-place branch below,
  // so the outputDir escape guard doesn't apply here either.
  if (besideOriginal && !overwriteOriginal) {
    return {
      outputPath: join(dirname(inputPath), `${fileNamePart(name)}.${formatExtension(format)}`),
      inPlace: false,
    }
  }
  const inPlace = library || editsInPlace(format, inputPath, overwriteOriginal, copiesToFolder)
  const outputPath = inPlace
    ? join(dirname(inputPath), `${fileNamePart(name)}.${formatExtension(format)}`)
    : join(outputDir, `${name}.${formatExtension(format)}`)
  // Defense in depth on top of sanitizeOutputName (the primary guard against a
  // crafted tag's ".." walking the write target out of outputDir): only checked
  // for the output-folder branch, where `name` came from a template filled with
  // tag values. The in-place branch's dir comes from the real inputPath, which is
  // already trusted, so it's exempt.
  if (!inPlace) {
    const rel = relative(outputDir, resolve(outputDir, outputPath))
    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw errorWithKey('outputPathEscapes', outputPath)
    }
  }
  return { outputPath, inPlace }
}

// Whether a conversion would clobber an unrelated file. Writing over an existing
// target is a collision worth a prompt — unless the target is the same track's own
// previous output (the intended re-export overwrite), or the source file itself
// (`outputIsInput`): an in-place edit rewriting the file under its own name, where
// the target "existing" is the point, not a collision. An in-place RENAME gets no
// such pass — its target can be an unrelated neighbour, and the clobber would chain
// into removeRenamedOriginal deleting the source too.
//
// The previous-output pass yields to `claimedByAnotherJob`. A reservation on that
// path can only belong to a sibling in this same run (the caller reserves after this
// check), and an earlier overwrite can leave two rows sharing one previousOutputPath
// — without this both would skip the prompt and rename over each other, the silent
// loss outputReservations exists to prevent.
export function isOutputConflict(
  outputPath: string,
  previousOutputPath: string | undefined,
  outputExists: boolean,
  outputIsInput: boolean,
  claimedByAnotherJob = false,
): boolean {
  if (outputIsInput) return false
  return outputExists && (claimedByAnotherJob || outputPath !== previousOutputPath)
}

// Finds the first free "name (n).ext" beside a taken path, so "keep both" never
// overwrites. `exists` is injected so the choice stays a pure, testable decision.
export function uniqueOutputPath(outputPath: string, exists: (p: string) => boolean): string {
  if (!exists(outputPath)) return outputPath
  const dir = dirname(outputPath)
  const ext = extname(outputPath)
  const base = basename(outputPath, ext)
  let n = 2
  while (exists(join(dir, `${base} (${n})${ext}`))) n++
  return join(dir, `${base} (${n})${ext}`)
}

// Whether two paths name the same on-disk file. Device+inode rather than the path
// string, because a case-only difference (Song.WAV vs song.wav) is one file on the
// case-insensitive macOS/Windows volumes Surco runs on. Missing files are never
// "the same" — the conflict check that calls this cares about a target that exists.
// Bigint because NTFS file ids are 64-bit: as numbers, two neighbours whose ids differ
// only past 2^53 round to the same value and would read as one file.
export async function isSameFile(a: string, b: string): Promise<boolean> {
  if (a === b) return true
  const [aStat, bStat] = await Promise.all([
    stat(a, { bigint: true }).catch(() => null),
    stat(b, { bigint: true }).catch(() => null),
  ])
  return !!aStat && !!bStat && aStat.ino === bStat.ino && aStat.dev === bStat.dev
}

// What tells this track's previous output from another file written over it since: a
// conversion lands by renaming its temp into place, so a file another track wrote there
// is a new inode, while a tag edit in place (Traktor writing its cues) keeps it.
export async function fileIdentity(path: string): Promise<string | undefined> {
  const s = await stat(path, { bigint: true }).catch(() => null)
  return s ? `${s.dev}:${s.ino}` : undefined
}

// After an in-place edit, convertAudio has already written the (possibly renamed)
// file; drop the original only when the rename left it behind as a genuinely
// different file. We compare device+inode rather than the path string because a
// rename that only changes case (Song.WAV → Song.wav) is the *same* file on the
// case-insensitive macOS/Windows volumes Surco runs on — unlinking the old path
// there would delete the file we just wrote.
export async function removeRenamedOriginal(
  input: string,
  output: string,
  alreadyKept = false,
  // Held under 'never' until the new file's checks answer. An original retired once its
  // programs followed comes after those checks: held then, nothing ever settled it, so it
  // goes for good when they checked out and is kept regardless of the setting when not.
  {
    untilChecked = true,
    regardlessOfPolicy = false,
  }: { untilChecked?: boolean; regardlessOfPolicy?: boolean } = {},
): Promise<void> {
  if (input === output) return
  const [inStat, outStat] = await Promise.all([
    stat(input, { bigint: true }).catch(() => null),
    stat(output, { bigint: true }),
  ])
  if (inStat && (inStat.ino !== outStat.ino || inStat.dev !== outStat.dev)) {
    // Into Surco's trash when one is configured (see originalKeeper.ts), or the system
    // trash when that has no room for it, so the user can get the old file back; a plain
    // unlink only where the setting keeps no copy or no trash exists (unit tests).
    if (
      alreadyKept ||
      !(await keepOriginal(input, 'renamed', output, { untilChecked, regardlessOfPolicy }))
    )
      await unlink(input).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err
      })
  }
}
