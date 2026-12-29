import { stat, unlink } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { errorWithKey } from '../shared/errorKeys'
import { editsInPlace, fileNamePart, formatExtension } from '../shared/format'
import type { OutputFormat, TrashReason } from '../shared/types'
import { keepOriginal } from './originalKeeper'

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
      outputPath: join(
        dirname(inputPath),
        `${fileNamePart(name)}.${formatExtension(format, inputPath)}`,
      ),
      inPlace: false,
    }
  }
  const inPlace = library || editsInPlace(format, inputPath, overwriteOriginal, copiesToFolder)
  const outputPath = inPlace
    ? join(dirname(inputPath), `${fileNamePart(name)}.${formatExtension(format, inputPath)}`)
    : join(outputDir, `${name}.${formatExtension(format, inputPath)}`)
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

// One share mounted twice (a NAS reached as /Volumes/Music and /Volumes/Music-1) can give the
// same file two device numbers, and isSameFile then reads it as two. Before a source is removed
// for good from its folder, a file with its name, size and modification time to the millisecond
// is taken for the source itself. Missing files are never alike.
export async function looksLikeSameFile(a: string, b: string): Promise<boolean> {
  if (basename(a).normalize('NFC') !== basename(b).normalize('NFC')) return false
  const [aStat, bStat] = await Promise.all([stat(a).catch(() => null), stat(b).catch(() => null)])
  return (
    !!aStat &&
    !!bStat &&
    aStat.size === bStat.size &&
    Math.floor(aStat.mtimeMs) === Math.floor(bStat.mtimeMs)
  )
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
// `reason` is what Backups says became of it: a loose source removed once its copy reached the
// output folder is 'moved', since nothing renamed it.
export async function removeRenamedOriginal(
  input: string,
  output: string,
  alreadyKept = false,
  reason: TrashReason = 'renamed',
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
      !(await keepOriginal(input, reason, output, {
        untilChecked: true,
        ...(reason === 'moved' && { evictsNothing: true }),
      }))
    )
      await unlink(input).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err
      })
  }
}
