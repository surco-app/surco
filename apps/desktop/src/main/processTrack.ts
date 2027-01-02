import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import log from 'electron-log/main'
import { type AudioProcessing, tagsOnly as tagsOnlyExport } from '../shared/audioProcessing'
import { settingsDestination } from '../shared/destination'
import {
  type DjProgram,
  REACH_PROGRAMS,
  type ReachProgram,
  WRITABLE_PROGRAMS,
  type WritableProgram,
} from '../shared/djProgram'
import {
  type ErrorKey,
  errorKeyOf,
  errorWithKey,
  splitNameLeftMarked,
  withNameLeftMarked,
} from '../shared/errorKeys'
import { foldAccents } from '../shared/foldAccents'
import {
  editsInPlace,
  fileNamePart,
  formatMatchesInput,
  hasFormatEquivalent,
  IRREVERSIBLE_TO_MP3,
  insideFolder,
  isMp4File,
  resolveJobFormat,
} from '../shared/format'
import { sanitizeOutputName } from '../shared/outputName'
import { starsTagToEngineRating } from '../shared/rating'
import { keepsOwnFormat } from '../shared/trackOrigin'
import type {
  DeclickConfig,
  LibraryHold,
  MusicOp,
  NormalizeConfig,
  OutputFormat,
  ProcessJob,
  ProcessResult,
  ProcessStage,
  Settings,
  TrackMetadata,
  TrashEntry,
  TrashReason,
  TrimRange,
} from '../shared/types'
import {
  type PlaceCheck,
  type Verification,
  type VerifyDetailKey,
  type VerifyPlace,
  withChecks,
} from '../shared/verification'
import { createConcurrencyLimiter } from './analysisLimiter'
import { isAppleMusicOnly, shouldAddToAppleMusic } from './applemusic'
import type { BusyPaths } from './busyPaths'
import type { CoverSource, PreparedCover } from './cover'
import type { ConversionWritten } from './ffmpeg'
import {
  isOutputConflict,
  type OutputTarget,
  resolveOutputTarget,
  uniqueOutputPath,
} from './inplace'
import { pathKey } from './libraryPathKey'
import {
  claimHeldOriginal,
  discardBackup,
  keepBeforeMusicRewrite,
  settleHeldOriginal,
} from './originalKeeper'
import type { PlaylistChoice } from './rekordboxBatch'
import type { EngineBefore } from './verifyEngine'
import type { FileExpect } from './verifyFile'
import type { MusicExpect } from './verifyMusic'
import type { VerifyEntry } from './verifyRegistry'
import type { RekordboxBefore } from './verifyRekordbox'
import type { VirtualdjBefore } from './verifyVirtualdj'

// The conversion workflow, lifted out of the process:track IPC handler so it can be
// unit-tested without booting Electron. Every collaborator that touches Electron, the
// filesystem, the network or a child process arrives through deps; the pure decisions
// (output target, conflict, Apple Music gating) stay here where the tests reach them.
// The handler is left a thin adapter that wires the real implementations in.
export interface ProcessTrackDeps {
  settings: Settings
  platform: NodeJS.Platform
  // Emits a progress stage to the renderer for this job.
  sendProgress: (stage: ProcessStage) => void
  hasCoverSource: (job: CoverSource) => boolean
  prepareProcessedCover: (
    src: CoverSource,
    opts: { maxSize: number; square: boolean; upscale: boolean },
  ) => Promise<PreparedCover | undefined>
  convertAudio: (
    input: string,
    output: string,
    format: OutputFormat,
    meta: TrackMetadata,
    coverPath?: string,
    normalize?: NormalizeConfig,
    removeCover?: boolean,
    onChild?: (child: { kill: (signal: string) => void }) => void,
    onTmp?: (path: string) => void,
    declick?: DeclickConfig,
    trim?: TrimRange,
    clearExtras?: boolean,
    foreignRemoved?: string[],
    replacesPath?: string,
    keepOverwritten?: boolean,
    rewritesSource?: boolean,
    keepAudio?: boolean,
    reviewAgainst?: string,
    copyOutOfLibrary?: true,
  ) => Promise<{ normalizeSkipped: boolean; declickedSamples?: number; written: ConversionWritten }>
  // Lets a cancel reach the encode already in flight for this job, not just ones
  // not yet started. Registered around the convertAudio call and unregistered in
  // finally so a cancel after the job settles is a no-op.
  registerActiveConversion: (jobId: string, kill: (signal: string) => void) => void
  unregisterActiveConversion: (jobId: string) => void
  // Brackets the whole job for the close guard, which asks "is work in flight?" — a
  // question registerActiveConversion cannot answer, since the stream-copy shortcut
  // spawns no child and so never registers one. Bracketed around everything below,
  // released in finally however the job ends.
  beginJob: (jobId: string, paths: string[]) => void
  endJob: (jobId: string) => void
  seratoWriting?: Pick<BusyPaths, 'has' | 'idle'>
  // The trail a crash or force-quit mid-encode leaves for the next launch to
  // sweep — trackTmp fires the instant convertAudio picks its temp path, untrackTmp
  // once the job settles normally (convertAudio's own catch already deleted the
  // file by then, so this just keeps the manifest honest).
  trackTmp: (path: string) => void
  untrackTmp: (path: string) => void
  recordConversion: () => void
  removeRenamedOriginal: (
    inputPath: string,
    target: string,
    alreadyKept?: boolean,
    reason?: TrashReason,
  ) => Promise<void>
  addToAppleMusic: (target: string, meta: TrackMetadata, coverPath?: string) => Promise<string>
  updateInAppleMusic: (
    persistentId: string,
    meta: TrackMetadata,
    coverPath?: string,
  ) => Promise<string | null>
  relinkAppleMusicEntry: (persistentId: string, path: string) => Promise<void>
  refreshAppleMusicEntry?: (persistentId: string) => Promise<void>
  librariesKeepingOriginal?: (
    path: string,
    target: string,
    seratoStays?: boolean,
  ) => Promise<DjProgram[]>
  // Whether a DJ program or Music uses the file, read on disk whatever the sync settings
  // say; Music is asked only when askMusic. A check that fails resolves 'unverified'.
  libraryHolds?: (path: string, meta: TrackMetadata, askMusic: boolean) => Promise<LibraryHold>
  // Whether an .mp4 is a music video, whose picture a conversion to another format leaves out.
  hasMovingPicture?: (path: string) => Promise<boolean>
  // Whether an entry in a running Music plays this file, found by its location (musicPlaysFile
  // in applemusic.ts); 'closed' when Music is not running. Rejects when it could not answer.
  musicPlaysFile?: (path: string) => Promise<boolean | 'closed'>
  findAppleMusicEntry?: (
    path: string,
    meta: TrackMetadata,
    launch?: boolean | 'ifHeld',
  ) => Promise<{ persistentId: string; label: string } | undefined>
  // Registers the written file in the user's Engine DJ library database, storing the
  // cover (when there is one) as the row's artwork.
  // `replaces` is the file this conversion supersedes (the replaced Apple Music copy, else
  // the source), whose library row the add may move onto the new file.
  addToEngineDj: (
    target: string,
    meta: TrackMetadata,
    coverPath: string | undefined,
    replaces: string,
  ) => Promise<void>
  isEngineDjRunning?: () => Promise<boolean>
  // Its library is on hold (see LibraryHost.held), and the add waits as with Engine open.
  engineHeld?: () => boolean
  isAllowed?: (path: string) => boolean
  // Marks a written file as streamable through surco://.
  allowMedia: (path: string) => void
  attachPlaylists?: (to: string, program: ReachProgram, choice: PlaylistChoice) => void
  // Hands the run's Engine DJ write the stars the save changed (see EngineRepoint).
  attachEngineRating?: (to: string, engineRating: number) => void
  // The stars a file carries, "" for none, undefined when it cannot be read.
  fileRating?: (path: string) => Promise<string | undefined>
  existsSync: (path: string) => boolean
  // Device+inode identity, so an in-place edit can tell "the target is the source
  // being rewritten" (fine) from "the target is an unrelated file" (a collision).
  isSameFile: (a: string, b: string) => Promise<boolean>
  // Name, size and modification time alike: one file seen through two mounts of a share, which
  // isSameFile can read as two (see looksLikeSameFile). Asked only before a source is removed
  // after output; left unwired, that source stays.
  looksLikeSameFile?: (a: string, b: string) => Promise<boolean>
  fileIdentity: (path: string) => Promise<string | undefined>
  noteWritten?: (path: string) => Promise<unknown>
  mkdir: (path: string, opts: { recursive: boolean }) => Promise<unknown>
  mkdtemp: (prefix: string) => Promise<string>
  rm: (path: string, opts: { recursive: boolean; force: boolean }) => Promise<void>
  // Removes an empty folder; rejects when it still holds anything.
  rmdir: (path: string) => Promise<void>
  // The folder Music copies imports into ("media-folder-url"), undefined when unreadable.
  appleMusicMediaFolder?: () => Promise<string | undefined>
  // Whether any library entry plays this file, looked up by the names it may carry.
  // Rejects when Music could not be asked.
  appleMusicHoldsFile?: (path: string, titles: string[]) => Promise<boolean>
  // A file's size on disk, undefined when it cannot be read.
  fileBytes?: (path: string) => Promise<number | undefined>
  // The DJ libraries that keep a file's size follow one rewritten on its own path (librarySizeFollow).
  followLibrarySize?: (file: string, fromBytes: number) => void
  // Shown only on a real output collision; returns the user's choice. Encapsulates the
  // Electron message box so the branches below stay unit-testable.
  // reservedOnly: nothing is on disk under that name yet, only another job's claim on it.
  confirmConflict: (
    outputName: string,
    reservedOnly: boolean,
  ) => Promise<'overwrite' | 'keepBoth' | 'skip'>
  // Closes the race a concurrent batch opens: two jobs resolving to the same output
  // name both see existsSync() === false until one of them finishes writing, so a
  // path claimed by an in-flight job counts as taken even before it exists on disk.
  isPathReserved: (path: string) => boolean
  reservePath: (path: string) => void
  releasePath: (path: string) => void
  // Where a fresh library entry's file lives, and the rollback for an add that must
  // not stand — both only exercised by the "Apple Music only" copy verification below.
  appleMusicEntryLocation: (persistentId: string) => Promise<string>
  // The same file read with the "artist - name" Music shows for the entry right now.
  appleMusicEntry: (persistentId: string) => Promise<{ path: string; label: string }>
  deleteAppleMusic: (persistentId: string, expectedLabel: string) => Promise<unknown>
  // Copies the superseded entry's normal playlists, play count, rating and favorite onto
  // the one that replaces it (see replaceAppleMusicCopy).
  carryAppleMusicHistory: (
    fromPid: string,
    toPid: string,
    expectedLabel: string,
  ) => Promise<'carried' | 'missing' | 'mismatch'>
  // Renames the superseded entry for the length of the add (marked) and back, each only
  // while the entry still carries the expected label (see replaceAppleMusicCopy).
  markAppleMusicReplacing: (
    persistentId: string,
    expectedLabel: string,
    marked: boolean,
  ) => Promise<'set' | 'missing' | 'mismatch'>
  // The normal playlists holding the entry, read for the self-check of the carry.
  appleMusicPlaylists: (persistentId: string) => Promise<string[]>
  // Corrects the recorded repoint once Music has copied the file into its Media folder.
  // The conversion only knows the temp path it wrote, which no longer exists when the
  // flush runs — the collection would be told to follow a file that is already gone.
  // False when Traktor's entry stays on the source: Music landed the file in another folder.
  redirectRepoint?: (currentTo: string, landedAt: string) => boolean
  // The source's row in each library the conversion will touch, read before anything writes
  // so the check after the batch can say its cues and grid survived. Only the libraries in
  // play are keyed; a read that fails is 'unreadable'.
  snapshotLibraries?: (
    from: string,
  ) => Promise<{ rekordbox?: RekordboxBefore; engine?: EngineBefore; virtualdj?: VirtualdjBefore }>
  // Re-read the written file and the Music entry before the job reports back. The signal is
  // the job's cancel; a cancelled read rejects with conversionCancelled, and the job still
  // returns what it converted with that place unreadable.
  verifyFile: (e: FileExpect, signal: AbortSignal) => Promise<PlaceCheck>
  verifyMusic: (e: MusicExpect, signal: AbortSignal) => Promise<PlaceCheck>
  // Where a path really lands, so a Media folder reached through a link is still the one.
  realPath?: (path: string) => string
  // Hands the job to the registry that checks the libraries once the batch is flushed.
  registerVerification?: (e: VerifyEntry) => void
}

// Imports the converted file and retires the copy it supersedes, returning the new
// entry's id so the rest of the job (and rekordbox) follows the file that now exists.
//
// Deleting the old entry would take with it what the DJ built on it, so in between its
// normal playlists, play count, played date, rating and favorite are copied onto the new
// one. The new entry goes to the END of each playlist: Music offers no way to insert at a
// position. Smart playlists are left alone, Music answers -54 to any attempt to put a
// track in one, and the successor carries the same grouping, genre and year, so their
// rules pick it up on their own. rekordbox needs no help either: its playlists link by
// track ID and the repoint rewrites the existing row's path, so the ID, its crates and
// its cues all survive untouched.
//
// Add first and delete last, so an add that fails destroys nothing. In "Apple Music only"
// the new entry is checked before anything else (see verifyMediaCopy): one left on the temp
// file is rolled back while the old entry is still whole. A copy that fails or is refused
// keeps the old entry: two copies in Music, nothing lost, and the DJ is told.
// Deleting removes the library row only, never the file: the superseded MP3 stays on disk
// for the user's own "trash original" to decide. A delete that fails after the add leaves
// a duplicate, not a failed conversion: the file is already converted and in Music.
//
// Music answers an add whose name, artist and album match an entry it already has with that
// entry, importing nothing (measured 30/10, even across formats): carrying onto it and
// deleting it took the track out of Music. So the old entry is renamed for the length of the
// add and restored right after, before the label-checked carry and delete; an add that still
// answers with the old entry changes nothing and fails the step.
export async function replaceAppleMusicCopy(
  job: ProcessJob,
  target: string,
  coverPath: string | undefined,
  deps: ProcessTrackDeps,
  // Set in "Apple Music only": the entry is checked before anything else (verifyMediaCopy).
  handedOver: { tmpDir?: string } | undefined,
  old: { persistentId?: string; label: string } = {
    persistentId: job.musicPersistentId,
    label: job.replacesLabel ?? metaLabel(job),
  },
): Promise<ReplacedCopy> {
  return replaceLock.run(() => replaceUnlocked(job, target, coverPath, deps, handedOver, old))
}

interface ReplacedCopy {
  added: string
  oldCopyKept?: 'mismatch' | 'error' | 'carry'
  landed?: MediaCopy
  // The old entry's name still ends with the replacing mark.
  nameLeftMarked?: true
  // The old entry's normal playlists before the add, null when Music could not say.
  playlistsBefore?: string[] | null
}

// One replacement at a time across the jobs of a batch: Music only serializes each script,
// and another job's add landing between this one's rename and restore is the window where
// Music hands back a copy other than the one being replaced.
const replaceLock = createConcurrencyLimiter(1)

async function replaceUnlocked(
  job: ProcessJob,
  target: string,
  coverPath: string | undefined,
  deps: ProcessTrackDeps,
  handedOver: { tmpDir?: string } | undefined,
  old: { persistentId?: string; label: string },
): Promise<ReplacedCopy> {
  // Stays true when the rename throws: it may have landed before the script failed, and the
  // restore only touches an entry that still carries the mark.
  let marked = false
  let added: string
  let landed: MediaCopy | undefined
  const playlistsBefore = old.persistentId
    ? await deps.appleMusicPlaylists(old.persistentId).catch((e) => {
        log.warn('process:track could not read the old Music entry playlists', e)
        return null
      })
    : undefined
  try {
    if (old.persistentId) {
      marked = true
      marked = (await deps.markAppleMusicReplacing(old.persistentId, old.label, true)) === 'set'
    }
    added = await deps.addToAppleMusic(target, job.meta, coverPath)
    if (old.persistentId && added === old.persistentId)
      throw errorWithKey('appleMusicAddReturnedOld', added)
    landed = handedOver
      ? await verifyMediaCopy(
          added,
          handedOver.tmpDir,
          target,
          job,
          deps,
          old.persistentId ? 'appleMusicNoMediaCopyKept' : 'appleMusicNoMediaCopy',
        )
      : undefined
  } catch (e) {
    // A restore that fails leaves the mark in the name, never a lost entry, but only the DJ
    // can take it off, so the failure carries that along with its own cause.
    if (marked && !(await restoreName(old, deps))) throw withNameLeftMarked(e)
    throw e
  }
  const nameLeftMarked = marked && !(await restoreName(old, deps))
  const retired = {
    ...(await retireOldEntry(old, added, landed, deps)),
    ...(playlistsBefore === undefined ? {} : { playlistsBefore }),
  }
  return nameLeftMarked ? { ...retired, nameLeftMarked: true } : retired
}

// False when Music could not be asked to take the mark off the old entry's name.
function restoreName(
  old: { persistentId?: string; label: string },
  deps: ProcessTrackDeps,
): Promise<boolean> {
  if (!old.persistentId) return Promise.resolve(true)
  return deps.markAppleMusicReplacing(old.persistentId, old.label, false).then(
    () => true,
    (e) => {
      log.warn('process:track could not restore the old Music entry name', e)
      return false
    },
  )
}

async function retireOldEntry(
  old: { persistentId?: string; label: string },
  added: string,
  landed: MediaCopy | undefined,
  deps: ProcessTrackDeps,
): Promise<ReplacedCopy> {
  if (!old.persistentId) return { added, landed }
  try {
    const carried = await deps.carryAppleMusicHistory(old.persistentId, added, old.label)
    if (carried === 'mismatch') return { added, oldCopyKept: 'mismatch', landed }
  } catch (e) {
    log.warn('process:track kept the old Music entry it could not carry over', e)
    return { added, oldCopyKept: 'carry', landed }
  }
  try {
    await deps.deleteAppleMusic(old.persistentId, old.label)
    return { added, landed }
  } catch (e) {
    return {
      added,
      oldCopyKept: String(e).includes('applemusic-delete-mismatch') ? 'mismatch' : 'error',
      landed,
    }
  }
}

// Where Music copied the file, and whether Traktor's entry could follow it there.
interface MediaCopy {
  path: string
  traktorFollowed: boolean
}

// "Apple Music only" removes the temp conversion in the finally below — safe only when
// Music COPIED the file into its Media folder. With "Copy files to the Media folder when
// adding" off, the fresh entry still references the temp path, and the cleanup would leave
// a library row that plays nothing. Verify where the entry points; a temp reference rolls
// the add back and fails the job out loud. Written straight into the Media folder there is
// no temp to check, only where the entry points for the collections to follow.
async function verifyMediaCopy(
  persistentId: string,
  tmpDir: string | undefined,
  target: string,
  job: ProcessJob,
  deps: ProcessTrackDeps,
  errorKey: 'appleMusicNoMediaCopy' | 'appleMusicNoMediaCopyKept',
): Promise<MediaCopy> {
  const entryPath = await deps.appleMusicEntryLocation(persistentId)
  const key = pathKey({ realPath: deps.realPath })
  if (tmpDir && key(entryPath).startsWith(`${key(tmpDir).replace(/\/+$/, '')}/`)) {
    await deps.deleteAppleMusic(persistentId, metaLabel(job))
    throw errorWithKey(errorKey, entryPath)
  }
  // Music copied the file out of the temp dir, so this is where it actually lives.
  // The repoint recorded during the conversion still names the temp path, which the
  // cleanup below deletes — the flush would then refuse it as output-missing and
  // leave the collection on the old file, which is what the user hit.
  const traktorFollowed = entryPath ? deps.redirectRepoint?.(target, entryPath) !== false : true
  return { path: entryPath, traktorFollowed }
}

// Music files a copy under <Media>/Music/<album artist, else artist>/<album>/. A slash or
// colon in a tag would open another folder (Finder shows "/" as ":"), so both become "_"
// the way Music writes them, and the rest follows the output name's own rules. Dots go off
// both ends: an SMB share renames a folder ending in one, and one starting with it is hidden.
function musicFolder(name: string | undefined, fallback: string): string {
  const folder = sanitizeOutputName((name ?? '').replace(/[/:]/g, '_'))
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .normalize('NFD')
  return folder || fallback
}

// A conversion written into the Media folder that Music never took: the file goes, then each
// folder made for it while it is empty (another job of the run may have filed a track there).
// An add that failed may still have imported it (the 60 s wait for the tags, a refused field,
// an Apple Event timeout), so after one the file stays when an entry plays it, or when Music
// cannot say: deleting it would leave that entry playing nothing. Its name is the job's title,
// or the file name when Music read no tags (WAV).
async function removeUnheldMediaCopy(
  file: string,
  madeFrom: string | undefined,
  addTried: boolean,
  job: ProcessJob,
  deps: ProcessTrackDeps,
): Promise<void> {
  if (addTried) {
    const titles = [job.meta.title, basename(file, extname(file))].filter(Boolean)
    const held = await (deps.appleMusicHoldsFile?.(file, titles) ?? Promise.resolve(true)).catch(
      () => true,
    )
    if (held) {
      log.warn('process:track kept the Media folder copy a Music entry may play', file)
      return
    }
  }
  try {
    await deps.rm(file, { recursive: false, force: true })
  } catch (e) {
    log.warn('process:track could not remove the copy Music never took', file, e)
    return
  }
  if (!madeFrom) return
  for (let dir = dirname(file); dir.startsWith(madeFrom); dir = dirname(dir)) {
    try {
      await deps.rmdir(dir)
    } catch {
      return
    }
  }
}

function metaLabel(job: ProcessJob): string {
  return `${job.meta.artist} - ${job.meta.title}`
}

// What Music is held to when the job replaced an entry: the old one is gone (unless the
// replacement already said it kept it) and the new one sits in its playlists.
function replacedExpect(
  oldPid: string | undefined,
  replaced: ReplacedCopy,
): MusicExpect['replaced'] {
  if (!oldPid) return undefined
  return {
    oldPid,
    playlistsBefore: replaced.playlistsBefore ?? null,
    ...(replaced.oldCopyKept ? { oldKept: true as const } : {}),
  }
}

// The file is written by now, so a reader that throws only means the place could not be
// read, and so does a cancel: it stops the reads, never the conversion already landed.
function settled(
  check: Promise<PlaceCheck>,
  place: VerifyPlace,
  key: VerifyDetailKey,
): Promise<PlaceCheck> {
  return check.catch(() => ({ place, state: 'unreadable', detail: { key } }))
}

// The file Music is held to when the output copy stays where it was written: Music may have
// copied it into its own Media folder, and that copy is the one it plays. Only the entry this
// job's add answered with can be that copy (an add answered with an entry Music already had
// fails the replace); its bytes are no proof, since Music rewrites the copy when the add sets
// its tags and artwork. A retagged entry keeps whatever file it had. Anything else is judged
// against the written file, so a wrong file still reads as one.
async function musicPlays(
  entryAt: string,
  target: string,
  addedByJob: boolean,
  deps: ProcessTrackDeps,
): Promise<string> {
  if (!entryAt || !addedByJob) return target
  const media = await deps.appleMusicMediaFolder?.().catch(() => undefined)
  if (!media) return target
  const key = pathKey({ realPath: deps.realPath })
  const at = key(entryAt.normalize('NFC')).normalize('NFC')
  const folder = key(media.normalize('NFC')).normalize('NFC').replace(/\/+$/, '')
  return at.startsWith(`${folder}/`) ? entryAt : target
}

const MUSIC_STAGE: Record<MusicOp, ProcessStage> = {
  added: 'appleMusic',
  updated: 'appleMusicUpdate',
  replaced: 'appleMusicReplace',
}

const checking = (place: VerifyPlace): PlaceCheck => ({
  place,
  state: 'checking',
  detail: { key: 'checking' },
})

const jobChoice =
  (program: ReachProgram, emptyBase: boolean) =>
  (job: ProcessJob): PlaylistChoice | undefined => {
    const staged = job.playlists?.[program]
    if (!staged?.targets) return undefined
    return { wanted: staged.targets, base: emptyBase ? (staged.base ?? []) : staged.base }
  }

export const JOB_PLAYLISTS: Record<ReachProgram, (job: ProcessJob) => PlaylistChoice | undefined> =
  {
    rekordbox: jobChoice('rekordbox', false),
    traktor: jobChoice('traktor', true),
    engine: jobChoice('engine', true),
    serato: jobChoice('serato', true),
    virtualdj: jobChoice('virtualdj', true),
  }

const sentToMusic = (
  job: ProcessJob,
  settings: Settings,
  platform: NodeJS.Platform,
  format: OutputFormat,
): boolean =>
  shouldAddToAppleMusic(job.addToAppleMusic ?? settings.addToAppleMusic, platform, format)

// A track the renderer knows a DJ program or Music uses. An Update on a library copy is one
// by definition, and so is a copy out of the library: its source is never read again on disk
// nor removed after output.
const markedLibrary = (job: ProcessJob): boolean =>
  !!job.tagsInPlace || !!job.library || !!job.copyOutOfLibrary || keepsOwnFormat(job)

// `diskHold` is main's own reading of the libraries for a job the renderer did not mark (see
// libraryHoldOf). A library track has no destination: kept in its format it is updated where
// it is (held); converted to another it is written in its own folder and the old file retired,
// as Edit the original does, so every program follows it to the new file. A conversion the
// run sends to Apple Music lands where Music files it, as it always did, and the programs
// follow it there: written in the track's folder as well, the DJ had two copies. A file with
// no format of its own (.opus, .ogg…) converts as a loose one.
export function planDestination(
  job: ProcessJob,
  settings: Settings,
  diskHold: LibraryHold = false,
  platform: NodeJS.Platform = process.platform,
  // The file's folder is the output folder on disk, spelled otherwise (inOutputFolderOnDisk).
  inOutputFolder = false,
) {
  // job.format is always set by the renderer's job builder; this fallback only
  // guards the type, since settings.outputFormat may be 'source' and 'source' must
  // never reach the conversion pipeline.
  const format =
    job.format ??
    resolveJobFormat(settings.outputFormat, job.inputPath, 'aiff', settings.keepMp3Sources)
  // Another format means another file: the copy the programs hold would be re-encoded.
  if (job.tagsInPlace && !formatMatchesInput(format, job.inputPath))
    throw errorWithKey('libraryCopyAudioWouldChange', job.inputPath)
  const sameFormat = formatMatchesInput(format, job.inputPath)
  // A copy out of the library is written as a loose track's would be, and its source stays.
  const libraryTrack =
    !job.copyOutOfLibrary &&
    (markedLibrary(job) || diskHold !== false) &&
    hasFormatEquivalent(job.inputPath)
  const library = libraryTrack && (sameFormat || !sentToMusic(job, settings, platform, format))
  // A library track whose format change Music takes replaces its Music entry: one file, where
  // Music files it. Next to the original, Edit the original or Engine DJ in Settings would make
  // it a loose track again, and the DJ ended with a second file beside the first.
  const musicReplaces = libraryTrack && !library
  const held = library && sameFormat
  // Under "Never" nothing keeps the master once the conversion replaces it, and an MP3 cannot
  // give back what the lossless file had: the DJ has to have said yes to losing it.
  if (
    library &&
    !held &&
    format === 'mp3' &&
    IRREVERSIBLE_TO_MP3.test(job.inputPath) &&
    settings.backupPolicy === 'never' &&
    !job.lossyReplaceConfirmed
  )
    throw errorWithKey('lossyReplaceUnconfirmed', job.inputPath)
  // Update promises the copy keeps its audio, so no processing reaches it whatever the
  // job or the settings ask for.
  const processing: AudioProcessing = job.tagsInPlace
    ? {}
    : {
        normalize: job.normalize ?? settings.normalize,
        declick: job.declick ?? settings.declick,
        trim: job.trim,
      }
  // Every destination facet prefers the job's pin over the live setting (see the
  // ProcessJob comments): the editor's one-shot destination pick and the batch pin
  // both ride the job, so a Settings change can't redirect a conversion in flight.
  // A library track has no destination: it is updated where it is, and an entry Music already
  // has for it follows the rewrite (the rename-follow step below reads it again). One the
  // track knows by id may play Music's own copy in the Media folder, which no rewrite of this
  // file reaches, so that entry is still updated through Music (never added: addsToMusic).
  // A copy out of the library never goes to Music, where it would be a second entry of the
  // song, nor over its source: the menu offers neither.
  const addToAppleMusic =
    !job.copyOutOfLibrary &&
    (!library || !!job.tagsInPlace || !!job.musicPersistentId) &&
    (job.addToAppleMusic ?? settings.addToAppleMusic)
  const keepOutputCopy = job.keepOutputCopy ?? settings.keepOutputCopy
  // A library track is already where the DJ keeps it: adding it would import it into Engine
  // as a new entry. An Engine row already on the file follows it through the library sync.
  // A copy out of the library is the same song the collection already has, so like Music it
  // never gets an Engine row of its own.
  const addToEngineDj =
    !library && !musicReplaces && !job.copyOutOfLibrary && settings.addToEngineDj
  const overwriteOriginal = library
    ? !held
    : !musicReplaces &&
      !job.copyOutOfLibrary &&
      (job.overwriteOriginal ?? settings.overwriteOriginal)
  // A library track never gets a sibling: the programs are on one file and follow it.
  const besideOriginal =
    !library &&
    !musicReplaces &&
    (job.convertBesideOriginal ?? settings.convertBesideOriginal ?? false) &&
    !overwriteOriginal
  // A loose track from outside the output folder that is written there. One guard for the
  // copy and the source's removal, so a file the copy leaves where it is can never lose its
  // source: the folder is often the DJ's collection.
  const leavesForOutputFolder =
    !library &&
    !overwriteOriginal &&
    !besideOriginal &&
    !shouldAddToAppleMusic(addToAppleMusic, platform, format) &&
    !insideFolder(job.inputPath, settings.outputDir) &&
    !inOutputFolder
  // A loose track sent to the output folder goes there in its own format too. A file
  // already inside it is edited where it is: a copy would land on the file itself or beside
  // it as a duplicate.
  const copiesToFolder = leavesForOutputFolder && formatMatchesInput(format, job.inputPath)
  // Only a loose source that lands in the output folder: a library track is used by the
  // programs, and a file Music may point at must stay where it is. Only under the output folder
  // in Settings, where the checkbox is enabled: greyed out there, it must not act on a one-shot
  // pick in the editor or on a FLAC that Music refuses. A row marked as a library track with no
  // format of its own (.ogg, .opus) converts as a loose one, yet a program still lists its file.
  const retiresSource =
    settings.removeSourceAfterOutput &&
    settingsDestination(settings, platform === 'darwin') === 'folder' &&
    leavesForOutputFolder &&
    !musicReplaces &&
    !markedLibrary(job)
  // macOS writes file names decomposed (NFD): Finder does, and an SMB NAS hands them
  // back that way. The name built from the tags is composed (NFC), and on such a NAS
  // the two spellings are different files: the rename over the source failed with
  // EEXIST or -83, and a temp named in NFC could not be found again to rename or
  // delete. APFS treats both as one name, so this changes nothing on a local disk.
  //
  // A name the source already has is kept untouched only when the write lands in the
  // source's own folder, the disk known to hold it: the output folder can be the very
  // disk the plain spelling is for. The plain spelling setting still folds it, in place
  // too: what the DJ picks in Settings applies to every file. A file written in place is
  // renamed only when every program that uses it can follow (see libraryTrackName).
  // ALAC's exception to Edit the original (see editsInPlace) guards an .m4a that may hold AAC;
  // a library .m4a asked for ALAC is in its own format (held), so a library track converted
  // to ALAC goes in its own folder like any other format.
  const inPlaceWrite =
    !besideOriginal &&
    (library || editsInPlace(format, job.inputPath, overwriteOriginal, copiesToFolder))
  const tagsOnly =
    inPlaceWrite && tagsOnlyExport(formatMatchesInput(format, job.inputPath), processing)
  const currentName =
    besideOriginal || inPlaceWrite ? basename(job.inputPath, extname(job.inputPath)) : undefined
  const named = currentName === undefined ? job.outputName : fileNamePart(job.outputName)
  // Kept in the spelling it has on disk: the composed form of a decomposed name is another
  // file wherever the names are not normalized, beside the one the programs know.
  const requestedName =
    currentName !== undefined && named.normalize('NFC') === currentName.normalize('NFC')
      ? currentName
      : named
  const outputName = sanitizeOutputName(
    settings.asciiFileNames ? foldAccents(requestedName) : requestedName,
    currentName,
    basename(job.inputPath, extname(job.inputPath)),
  )
  return {
    addsToMusic: !library || !!job.tagsInPlace,
    replacesSource: !held && (library || musicReplaces || overwriteOriginal),
    format,
    processing,
    addToAppleMusic,
    keepOutputCopy,
    addToEngineDj,
    besideOriginal,
    overwriteOriginal,
    copiesToFolder,
    retiresSource,
    inPlaceWrite,
    tagsOnly,
    outputName,
    library,
  }
}

interface LibraryFollow {
  target: string
  at: number
}

// Long enough for a tags-only rewrite on a local disk, short enough that a program opened in
// between is unlikely; a slower write pays the second read.
const FOLLOW_STILL_HOLDS_MS = 5_000

// A file written in place is renamed in its own folder only when every program that uses it
// follows the new name. One that keeps playing the original made the rename leave two files: Serato
// where no move of its own follows; a program whose sync is off; and a synced one that is open, whose repoint
// waits for it to close while the original is kept and never retired after. Then only the tags
// are written, onto the file under the name it has. Music follows through the relink. A library
// that cannot be read counts as one that cannot follow. Asked only when the name would change:
// reading every library on each update cost seconds on a big collection. `heldBy` names the
// programs that kept it, empty for a library that could not be read. `followed` is the target
// every program was found able to follow and when, so a quick retire there needs no second read.
async function libraryTrackName(
  inputPath: string,
  name: string,
  targetFor: (name: string) => OutputTarget,
  deps: ProcessTrackDeps,
  seratoStays: boolean,
): Promise<{ name: string; heldBy?: DjProgram[]; followed?: LibraryFollow }> {
  const currentName = basename(inputPath, extname(inputPath))
  if (name.normalize('NFC') === currentName.normalize('NFC') || !deps.librariesKeepingOriginal)
    return { name }
  const target = targetFor(name).outputPath
  const keeping = await deps.librariesKeepingOriginal(inputPath, target, seratoStays).catch((e) => {
    log.warn('process:track could not read the libraries before renaming', inputPath, e)
    return undefined
  })
  if (keeping?.length === 0) return { name, followed: { target, at: Date.now() } }
  log.info(`rename: kept the name of ${inputPath}: ${keeping?.join(', ') ?? 'unreadable'}`)
  return { name: currentName, heldBy: keeping ?? [] }
}

// The renderer marks a track it knows a library uses, but a library tab never loaded leaves a
// loose-looking row. Before a loose file leaves its folder (copied to the output folder in its
// own format, or converted anywhere but its own folder, Music included, since the programs
// would follow it into Music's), main reads the libraries itself. Only then: anywhere else
// the answer changes nothing, and reading every collection on each conversion would cost
// seconds on a big one. For a copy in its own format, a library
// that can't be read may still play the file, so it counts as using it; Music is asked by the
// word the editor asks it with (library:holds), only ever yes here for a format Music refuses
// (FLAC) or off macOS, since a track sent to Music is not copied.
async function libraryHoldOf(
  job: ProcessJob,
  settings: Settings,
  deps: ProcessTrackDeps,
  inOutputFolder: boolean,
): Promise<{ hold: LibraryHold; doubted: boolean; copies?: true }> {
  const none = { hold: false as const, doubted: false }
  if (!deps.libraryHolds || markedLibrary(job)) return none
  // A file with no format of its own (.ogg, .opus) is never a library track here, so its source
  // was left where it was and nobody asked. Removed after output, a program that lists it, or a
  // library that cannot say, keeps it: the read at retire time skips a closed synced program.
  if (!hasFormatEquivalent(job.inputPath)) {
    if (!planDestination(job, settings, false, deps.platform, inOutputFolder).retiresSource)
      return none
    const hold = await deps
      .libraryHolds(job.inputPath, job.meta, false)
      .catch(() => 'unverified' as const)
    return { hold: false, doubted: hold !== false }
  }
  const loose = planDestination(job, settings, false, deps.platform, inOutputFolder)
  // Music holds no FLAC: asked about one anyway, a closed Music's doubt by title kept a FLAC
  // that should have been copied edited where it was.
  if (loose.copiesToFolder) {
    const askMusic = (job.addToAppleMusic ?? settings.addToAppleMusic) && loose.format !== 'flac'
    const hold = await deps
      .libraryHolds(job.inputPath, job.meta, askMusic)
      .catch(() => 'unverified' as const)
    return { hold, doubted: hold === 'unverified' }
  }
  const changesFormat = !formatMatchesInput(loose.format, job.inputPath)
  if (!changesFormat || loose.inPlaceWrite) return none
  // A format change leaves the download's original untouched in the output folder, so only a
  // DJ program that lists the file makes it a library track. Sent to Music it is read all the
  // same: the conversion repointed the program to Music's file, a Replace nobody picked.
  // Doubt proves nothing about a download (an unreadable library, a closed Music whose saved
  // library has a track of that name, normal when buying the FLAC of something owned as an
  // MP3), and Music is not asked.
  // The doubt is still reported: a source the setting removes after output no longer stays.
  // A listed one is converted as the copy the menu showed (Output folder or Next to the
  // original, under Convert): pressed before the renderer knew, it must not replace the file
  // the library plays.
  const hold = await deps
    .libraryHolds(job.inputPath, job.meta, false)
    .catch(() => 'unverified' as const)
  return hold === 'listed' ? { ...none, copies: true } : { ...none, doubted: hold === 'unverified' }
}

// The output folder reached through another spelling (a symlink, another mount) escapes
// insideFolder: with a name pattern that renames the file, the copy landed beside it as a
// second file in the folder it already lived in, and a format change removed the source from
// the folder it was converted into. Asked only for a loose write to that folder that copies or
// removes the source, by the folders' identity on disk, from the file's folder up.
async function inOutputFolderOnDisk(
  job: ProcessJob,
  settings: Settings,
  deps: ProcessTrackDeps,
): Promise<boolean> {
  if (markedLibrary(job)) return false
  const plan = planDestination(job, settings, false, deps.platform)
  if (!plan.copiesToFolder && !plan.retiresSource) return false
  // A format change lands in the output folder either way, and the answer only decides
  // whether its source goes: a folder that cannot be told apart counts as that folder, so
  // the source stays and the conversion still runs.
  const same = (dir: string) =>
    plan.copiesToFolder
      ? deps.isSameFile(dir, settings.outputDir)
      : deps.isSameFile(dir, settings.outputDir).catch(() => true)
  for (let dir = dirname(job.inputPath); ; dir = dirname(dir)) {
    if (await same(dir)) return true
    if (dirname(dir) === dir) return false
  }
}

interface MusicStepContext {
  job: ProcessJob
  deps: ProcessTrackDeps
  musicDeps: ProcessTrackDeps
  stage: (s: ProcessStage) => void
  format: ReturnType<typeof planDestination>['format']
  target: string
  inPlace: boolean
  outputIsInput: boolean
  musicOnly: boolean
  coverPath: string | undefined
  existingMusicEntry: { persistentId: string; label: string } | undefined
  handedOver: { tmpDir?: string } | undefined
  tmpDir: string | undefined
  retireAfterMusic: boolean
  addsToMusic: boolean
  appleMusicFailed: true | undefined
  entryMayPlaySource: boolean
  keptBeforeMusic: boolean
}

interface MusicStepResult {
  musicPersistentId: string | undefined
  oldMusicCopyKept: ProcessResult['oldMusicCopyKept']
  supersededPath: string | undefined
  musicLandedPath: string | undefined
  appleMusicFailed: true | undefined
  appleMusicErrorKey: ErrorKey | undefined
  musicNameLeftMarked: true | undefined
  musicReplaced: MusicExpect['replaced']
  landed: MediaCopy | undefined
  supersededIfKept: string | undefined
  entryMayPlaySource: boolean
  keptBeforeMusic: boolean
  musicOp: MusicOp | undefined
}

async function runMusicStep(ctx: MusicStepContext): Promise<MusicStepResult> {
  const {
    job,
    deps,
    musicDeps,
    stage,
    format,
    target,
    inPlace,
    outputIsInput,
    musicOnly,
    coverPath,
    existingMusicEntry,
    handedOver,
    tmpDir,
    retireAfterMusic,
  } = ctx
  let musicPersistentId: string | undefined
  let oldMusicCopyKept: ProcessResult['oldMusicCopyKept']
  let supersededPath: string | undefined
  let musicLandedPath: string | undefined
  let appleMusicFailed = ctx.appleMusicFailed
  let appleMusicErrorKey: ErrorKey | undefined
  let musicNameLeftMarked: true | undefined
  let musicReplaced: MusicExpect['replaced']
  let landed: MediaCopy | undefined
  let supersededIfKept: string | undefined
  let entryMayPlaySource = ctx.entryMayPlaySource
  let keptBeforeMusic = ctx.keptBeforeMusic
  let musicOp: MusicOp | undefined
  const musicStage = (op: MusicOp): void => {
    musicOp = op
    stage(MUSIC_STAGE[op])
  }
  log.info(
    `music step: input="${job.inputPath}" target="${target}" inPlace=${inPlace} outputIsInput=${outputIsInput} musicOnly=${musicOnly} pid=${job.musicPersistentId ?? '-'} replacesPath=${job.replacesPath ?? '-'} existingEntry=${existingMusicEntry?.persistentId ?? '-'}`,
  )
  try {
    // Replacing a DIFFERENT file, not re-converting our own earlier output. Updating an
    // entry only rewrites its tags — Music offers no way to repoint one at another file
    // — so the upgrade reported 14/09 left the library on the MP3 while claiming
    // success. The new file therefore has to be imported and the old entry retired.
    //
    // Add first and delete last: a failing add then destroys nothing. In between, the
    // old entry's normal playlists, play count and rating move to the new one (see
    // replaceAppleMusicCopy); its position inside each playlist does not.
    let verified = false
    if (job.replacesPath) {
      musicStage('replaced')
      const replaced = await replaceAppleMusicCopy(job, target, coverPath, musicDeps, handedOver)
      musicPersistentId = replaced.added
      oldMusicCopyKept = replaced.oldCopyKept
      musicNameLeftMarked = replaced.nameLeftMarked
      musicReplaced = replacedExpect(job.musicPersistentId, replaced)
      landed = replaced.landed
      verified = true
    } else if (existingMusicEntry && inPlace && outputIsInput) {
      musicStage('updated')
      const updated = await deps.updateInAppleMusic(
        existingMusicEntry.persistentId,
        job.meta,
        coverPath,
      )
      if (!updated) musicStage('added')
      musicPersistentId = updated ?? (await musicDeps.addToAppleMusic(target, job.meta, coverPath))
    } else if (existingMusicEntry && inPlace) {
      musicStage('replaced')
      const replaced = await replaceAppleMusicCopy(
        job,
        target,
        coverPath,
        musicDeps,
        handedOver,
        existingMusicEntry,
      )
      musicPersistentId = replaced.added
      oldMusicCopyKept = replaced.oldCopyKept
      musicNameLeftMarked = replaced.nameLeftMarked
      musicReplaced = replacedExpect(existingMusicEntry.persistentId, replaced)
      landed = replaced.landed
      verified = true
    } else {
      // An entry in another format than the output can't be retagged into it: Music
      // keeps playing the old file. Compared by format, not path, since the file
      // written (a temp, or the output Music copies from) is never the entry's own.
      // Retired under the name Music shows: the job's tags may be edited or matched.
      // Only an entry that is gone falls back to update ?? add; a read that fails is a
      // failed Apple Music step, never a silent re-tag of the old file.
      const entry = job.musicPersistentId
        ? await deps.appleMusicEntry(job.musicPersistentId)
        : undefined
      entryMayPlaySource =
        retireAfterMusic && entry?.path.normalize('NFC') === job.inputPath.normalize('NFC')
      if (entry?.path && !formatMatchesInput(format, entry.path)) {
        musicStage('replaced')
        const replaced = await replaceAppleMusicCopy(
          job,
          target,
          coverPath,
          musicDeps,
          handedOver,
          {
            persistentId: job.musicPersistentId,
            label: entry.label,
          },
        )
        musicPersistentId = replaced.added
        oldMusicCopyKept = replaced.oldCopyKept
        musicNameLeftMarked = replaced.nameLeftMarked
        musicReplaced = replacedExpect(job.musicPersistentId, replaced)
        landed = replaced.landed
        const isSource = entry.path.normalize('NFC') === job.inputPath.normalize('NFC')
        // The row was the file Music played, so it follows the entry to its new file.
        if (isSource && replaced.landed?.path) musicLandedPath = replaced.landed.path
        // Not offered when the in-place rename retires it below, or when Traktor's entry
        // is still on it.
        if (!replaced.oldCopyKept && replaced.landed?.traktorFollowed !== false) {
          if (isSource && inPlace) supersededIfKept = entry.path
          else supersededPath = entry.path
        } else
          log.info(
            `retire: kept ${entry.path}: ${
              replaced.oldCopyKept
                ? `Apple Music kept the old entry (${replaced.oldCopyKept})`
                : 'Traktor still plays it'
            }`,
          )
        verified = true
      } else {
        // Music rewrites the entry's file as it retags it, so a file this job did not
        // just write is copied first. The original a rename retires below is copied now,
        // as it was, and the retirement only removes it.
        if (ctx.addsToMusic || job.musicPersistentId)
          musicStage(job.musicPersistentId ? 'updated' : 'added')
        let preMusic: TrashEntry | null = null
        const retagged =
          job.musicPersistentId &&
          entry?.path &&
          entry.path.normalize('NFC') !== target.normalize('NFC')
            ? entry.path
            : undefined
        if (retagged)
          preMusic = entryMayPlaySource
            ? await keepBeforeMusicRewrite(job.inputPath, {
                outputPath: target,
                reencodes: true,
              })
            : await keepBeforeMusicRewrite(retagged)
        // The original the rename retires is left to the conversion's own repoint.
        const fromBytes =
          retagged && !entryMayPlaySource ? await deps.fileBytes?.(retagged) : undefined
        const updated = job.musicPersistentId
          ? await deps.updateInAppleMusic(job.musicPersistentId, job.meta, coverPath)
          : null
        if (updated && retagged && fromBytes !== undefined)
          deps.followLibrarySize?.(retagged, fromBytes)
        // Music never follows a rename: the entry stays on the name about to be retired.
        if (updated && entryMayPlaySource && job.musicPersistentId)
          await deps.relinkAppleMusicEntry(job.musicPersistentId, target)
        if (!updated && preMusic) {
          await discardBackup(preMusic).catch(() => undefined)
          preMusic = null
        }
        keptBeforeMusic = entryMayPlaySource && preMusic !== null
        // A track that is never added did nothing in Music when the update found no entry, so
        // the done line names no Music step.
        if (!updated && !ctx.addsToMusic) musicOp = undefined
        else if (!updated && job.musicPersistentId) musicStage('added')
        musicPersistentId =
          updated ??
          (ctx.addsToMusic
            ? await musicDeps.addToAppleMusic(target, job.meta, coverPath)
            : undefined)
      }
    }
    if (musicOnly && musicPersistentId && !verified)
      landed = await verifyMediaCopy(
        musicPersistentId,
        tmpDir,
        target,
        job,
        deps,
        'appleMusicNoMediaCopy',
      )
  } catch (e) {
    if (musicOnly) throw e
    log.warn('process:track Apple Music step failed after the file was written', target, e)
    if (splitNameLeftMarked(e instanceof Error ? e.message : '').left) musicNameLeftMarked = true
    musicPersistentId = undefined
    musicOp = undefined
    appleMusicFailed = true
    appleMusicErrorKey = errorKeyOf(e instanceof Error ? e.message : '') ?? undefined
  }
  return {
    musicPersistentId,
    oldMusicCopyKept,
    supersededPath,
    musicLandedPath,
    appleMusicFailed,
    appleMusicErrorKey,
    musicNameLeftMarked,
    musicReplaced,
    landed,
    supersededIfKept,
    entryMayPlaySource,
    keptBeforeMusic,
    musicOp,
  }
}

interface EngineDjStepContext {
  deps: ProcessTrackDeps
  settings: Settings
  job: ProcessJob
  stage: (s: ProcessStage) => void
  target: string
  coverPath: string | undefined
}

interface EngineDjStepResult {
  addedToEngineDj: true | undefined
  engineDjError: string | undefined
}

async function runEngineDjStep(ctx: EngineDjStepContext): Promise<EngineDjStepResult> {
  const { deps, settings, job, stage, target, coverPath } = ctx
  let addedToEngineDj: true | undefined
  let engineDjError: string | undefined
  stage('engineDj')
  // Engine renders artwork from its own database, never from the file's tags, so
  // the row needs the image handed over: the job's processed cover when there is
  // one, else the art embedded in the file just written (carried over from the
  // source). Extraction failing (an artless file) must not block the add.
  let extracted: PreparedCover | undefined
  if (!coverPath) {
    extracted = await deps
      .prepareProcessedCover(
        { coverFromFile: target },
        {
          maxSize: settings.coverMaxSize,
          square: settings.coverSquare,
          upscale: settings.coverUpscale,
        },
      )
      .catch(() => undefined)
  }
  try {
    await deps.addToEngineDj(
      target,
      job.meta,
      coverPath ?? extracted?.path,
      job.replacesPath ?? job.inputPath,
    )
    addedToEngineDj = true
  } catch (e) {
    log.warn('process:track Engine DJ step failed after the file was written', target, e)
    engineDjError = e instanceof Error ? e.message : String(e)
  } finally {
    if (extracted) await extracted.cleanup()
  }
  return { addedToEngineDj, engineDjError }
}

type LibrariesBefore = Awaited<ReturnType<NonNullable<ProcessTrackDeps['snapshotLibraries']>>>

interface VerifyPlacesContext {
  musicCheck: PlaceCheck | undefined
  followed: boolean
  before: LibrariesBefore
  playlists: NonNullable<VerifyEntry['playlists']>
  addedToEngineDj: true | undefined
  traktor: boolean
  settings: Settings
}

export function verifyPlaces(ctx: VerifyPlacesContext): Set<VerifyPlace> {
  const { musicCheck, followed, before, playlists, addedToEngineDj, traktor, settings } = ctx
  const places = new Set<VerifyPlace>(['file'])
  if (musicCheck) places.add('appleMusic')
  if (followed && (before.rekordbox || playlists.rekordbox)) places.add('rekordbox')
  if (followed && (before.engine || addedToEngineDj || playlists.engine)) places.add('engine')
  if (followed && traktor) places.add('traktor')
  if (followed && (before.virtualdj || playlists.virtualdj || settings.addToVirtualdj))
    places.add('virtualdj')
  return places
}

interface VerificationContext {
  job: ProcessJob
  settings: Settings
  before: LibrariesBefore
  addedToEngineDj: true | undefined
  musicOnly: boolean
  finalPath: string
  fileCheck: PlaceCheck
  musicCheck: PlaceCheck | undefined
  // An Update that kept the copy's samples: nothing the libraries check changed, and no
  // verification is registered for it.
  copyKeptAudio: boolean
}

interface VerificationPlan {
  playlists: NonNullable<VerifyEntry['playlists']>
  places: Set<VerifyPlace>
  heldOriginal: string | undefined
  verification: Verification
}

function planVerification(ctx: VerificationContext): VerificationPlan {
  const {
    job,
    settings,
    before,
    addedToEngineDj,
    musicOnly,
    finalPath,
    fileCheck,
    musicCheck,
    copyKeptAudio,
  } = ctx
  // Add to Traktor alone moves a replace's old entry onto the new file, so the old file
  // must wait on Traktor too: a refused move leaves that entry on it, and retiring it then
  // loses the track with its cues and playlists.
  const traktor =
    !!settings.traktorNmlPath &&
    (settings.syncTraktor || (settings.addToTraktor && !!job.replacesPath))
  const playlists: VerifyEntry['playlists'] = {}
  for (const program of WRITABLE_PROGRAMS) {
    const wanted = JOB_PLAYLISTS[program](job)?.wanted
    if (wanted?.length) playlists[program] = wanted
  }
  const engineListed =
    (before.engine && before.engine !== 'absent') || !!addedToEngineDj || !!playlists.engine
  // Music only with no location: the repoints still name the deleted temp, so what the
  // libraries hold cannot be judged against any file.
  const followed = !musicOnly || finalPath !== ''
  const library = (place: WritableProgram): PlaceCheck =>
    followed
      ? checking(place)
      : { place, state: 'unreadable', detail: { key: `${place}Unreadable` } }
  const rekordboxListed =
    (before.rekordbox && before.rekordbox !== 'absent') || !!playlists.rekordbox
  const virtualdjListed =
    (before.virtualdj && before.virtualdj !== 'absent') || !!playlists.virtualdj
  const places = verifyPlaces({
    musicCheck,
    followed,
    before,
    playlists,
    addedToEngineDj,
    traktor,
    settings,
  })
  // Named per conversion, not per track: a track converted again starts its own count.
  const checked = withChecks({ status: 'checking', checks: [] }, [
    fileCheck,
    ...(musicCheck ? [musicCheck] : []),
    ...(rekordboxListed ? [library('rekordbox')] : []),
    ...(engineListed ? [library('engine')] : []),
    ...(traktor ? [library('traktor')] : []),
    ...(virtualdjListed ? [library('virtualdj')] : []),
  ])
  const heldOriginal = claimHeldOriginal(finalPath)
  // An Update that kept the samples registers no verification below, so the library checks
  // never answer and the hold would stay pinned for good: the file's and Music's checks, read
  // here, settle it, and anything short of all clear leaves the original in Copias like any
  // other copy.
  const copyChecked =
    copyKeptAudio &&
    withChecks({ status: 'checking', checks: [] }, [fileCheck, ...(musicCheck ? [musicCheck] : [])])
      .status === 'ok'
  const originalHeld = settleHeldOriginal(
    heldOriginal,
    copyKeptAudio ? (copyChecked ? 'ok' : 'mismatch') : checked.status,
  )
  const verification = {
    ...checked,
    job: randomUUID(),
    seq: 0,
    ...(originalHeld ? { originalHeld } : {}),
  }
  return { playlists, places, heldOriginal, verification }
}

export async function runProcessTrack(
  received: ProcessJob,
  deps: ProcessTrackDeps,
): Promise<ProcessResult> {
  // A copy out of the library supersedes nothing and joins no playlist: the replaced file and
  // the playlists a library row carries are the library's own, and acting on them would move
  // the source's rows onto the copy or list the copy beside it. Its Music entry needs no such
  // care: a copy never reaches the Music step (planDestination) nor writes over its source.
  const asCopy = (j: ProcessJob): ProcessJob => ({
    ...j,
    copyOutOfLibrary: true,
    replacesPath: undefined,
    playlists: undefined,
  })
  let job: ProcessJob = received.copyOutOfLibrary ? asCopy(received) : received
  // Before any side effect: metadata that never came from the file (see ProcessJob.metaUnread)
  // would be written empty over whatever the file still carries.
  if (job.metaUnread)
    throw errorWithKey(
      deps.existsSync(job.inputPath) ? 'sourceTagsUnread' : 'fileMissing',
      job.inputPath,
    )
  const { settings } = deps
  const stage = (s: ProcessStage): void => deps.sendProgress(s)
  if (deps.isAllowed && !deps.isAllowed(job.inputPath)) throw errorWithKey('pathNotAllowed')
  // The libraries follow the file this conversion supersedes, the same one the repoint names.
  let libraryFrom = job.replacesPath ?? job.inputPath
  // A snapshot that failed is not a library without the track: each reads as unreadable.
  // A copy out of the library moves no row, so no library check follows it either.
  let before: Awaited<ReturnType<NonNullable<ProcessTrackDeps['snapshotLibraries']>>> =
    (job.copyOutOfLibrary
      ? undefined
      : await deps.snapshotLibraries?.(libraryFrom).catch((e) => {
          log.warn('process:track could not read the libraries before converting', e)
          return {
            rekordbox: 'unreadable' as const,
            engine: 'unreadable' as const,
            ...(settings.syncVirtualdj ? { virtualdj: 'unreadable' as const } : {}),
          }
        })) ?? {}

  let prepared: PreparedCover | undefined
  // Set only in "Apple Music only" mode (see below); cleaned up in finally so a failed
  // Apple Music add never leaves the temp conversion behind.
  let tmpDir: string | undefined
  // "Apple Music only" written straight into Music's Media folder: removed in finally,
  // along with the folders made for it, unless Music now holds it.
  let mediaTarget: string | undefined
  let mediaDirsFrom: string | undefined
  let mediaHeld = false
  let mediaAddTried = false
  // The path reserved via deps.reservePath, if any — released in finally regardless
  // of how the job ends.
  let reserved: string | undefined
  const touched = [job.inputPath, ...(job.replacesPath ? [job.replacesPath] : [])]
  const seratoBusy = () => touched.find((path) => deps.seratoWriting?.has(path))
  for (let busy = seratoBusy(); busy; busy = seratoBusy()) await deps.seratoWriting?.idle(busy)
  deps.beginJob(job.id, touched)
  try {
    if (deps.hasCoverSource(job)) {
      stage('cover')
      prepared = await deps.prepareProcessedCover(job, {
        maxSize: settings.coverMaxSize,
        square: settings.coverSquare,
        upscale: settings.coverUpscale,
      })
    }
    const coverPath = prepared?.path

    const inOutputFolder = await inOutputFolderOnDisk(job, settings, deps)
    const {
      hold: diskHold,
      doubted: holdDoubted,
      copies,
    } = await libraryHoldOf(job, settings, deps, inOutputFolder)
    // The rows read before belong to the library, which a copy never moves.
    if (copies) {
      job = asCopy(job)
      libraryFrom = job.inputPath
      before = {}
    }
    const {
      format,
      processing,
      addToAppleMusic,
      keepOutputCopy,
      addToEngineDj,
      besideOriginal,
      overwriteOriginal,
      copiesToFolder,
      retiresSource,
      replacesSource,
      tagsOnly,
      inPlaceWrite,
      outputName: plannedName,
      addsToMusic,
      library,
    } = planDestination(job, settings, diskHold, deps.platform, inOutputFolder)
    const targetFor = (name: string) =>
      resolveOutputTarget(
        job.inputPath,
        deps.platform === 'darwin' ? name.normalize('NFD') : name,
        format,
        settings.outputDir,
        overwriteOriginal,
        besideOriginal,
        copiesToFolder,
        library,
      )
    // Any write in place, not only a marked library track: a library tab never loaded leaves a
    // loose-looking row, and the programs that play the file are read only when the name changes.
    // Only in its own format: another format is a new file whatever its name, and the retire step
    // keeps the old one for a program that cannot follow.
    const {
      name: outputName,
      heldBy: nameHeldBy,
      followed,
    }: { name: string; heldBy?: DjProgram[]; followed?: LibraryFollow } = inPlaceWrite &&
    !job.tagsInPlace &&
    formatMatchesInput(format, job.inputPath)
      ? await libraryTrackName(job.inputPath, plannedName, targetFor, deps, !!job.replacesPath)
      : { name: plannedName }
    // A probe that fails counts as a video: the picture is what a wrong guess would lose.
    const losesVideo =
      (replacesSource || retiresSource) &&
      isMp4File(job.inputPath) &&
      !formatMatchesInput(format, job.inputPath) &&
      !!(await deps.hasMovingPicture?.(job.inputPath).catch(() => true))
    if (losesVideo && replacesSource) throw errorWithKey('videoReplaced', job.inputPath)
    stage(tagsOnly ? 'tags' : 'converting')
    const resolved = job.tagsInPlace
      ? { outputPath: job.inputPath, inPlace: true }
      : targetFor(outputName)
    const outputPath = resolved.outputPath
    // A folder reached through a symlink or another mount spelling escapes insideFolder: a copy
    // that lands on the file itself is that file edited where it is, not a collision to ask about.
    let inPlace =
      resolved.inPlace || (copiesToFolder && (await deps.isSameFile(job.inputPath, outputPath)))
    // "Apple Music only": the user wants the track in Apple Music and no copy left in
    // the output folder. Apple Music still imports a real path, so write the conversion
    // where Music files its own copies, or else to a private temp dir (never the output
    // folder — it can't collide with or clobber anything there), hand it over, then remove
    // the temp below.
    const musicOnly = isAppleMusicOnly(
      addToAppleMusic,
      keepOutputCopy,
      addToEngineDj,
      deps.platform,
      format,
      inPlace,
    )
    let target = outputPath
    // A Music that could not name the entry playing the original may still play it from
    // one or more entries, so the original is kept, as on the rename-follow path below.
    let musicEntryUnknown = false
    const existingMusicEntry =
      inPlace &&
      !job.musicPersistentId &&
      !job.replacesPath &&
      shouldAddToAppleMusic(addToAppleMusic, deps.platform, format)
        ? await deps.findAppleMusicEntry?.(job.inputPath, job.meta).catch(() => {
            musicEntryUnknown = true
            return undefined
          })
        : undefined
    // Awaited before the conflict check reads the disk and the sibling claims, as the
    // beside branch does: with the wait between that read and reservePath, two in-place
    // jobs of one run (Song.flac and Song.wav, both becoming Song.aiff) each read the name
    // as free, both wrote it, and the folder kept one recording of the two. The check for
    // Engine DJ being open is held here for the same reason.
    let engineDjQueued =
      addToEngineDj &&
      !!deps.isEngineDjRunning &&
      (await deps.isEngineDjRunning().catch(() => true))
    // The previous output only counts as this track's own while it is still the file this
    // track wrote: another track can have been written over that path since.
    const ownPrevious =
      job.previousOutputPath &&
      job.previousOutputIdentity &&
      (await deps.fileIdentity(job.previousOutputPath)) === job.previousOutputIdentity
        ? job.previousOutputPath
        : undefined
    let keepOverwritten = false
    const outputIsInput =
      !musicOnly &&
      !besideOriginal &&
      inPlace &&
      (job.tagsInPlace || (await deps.isSameFile(job.inputPath, outputPath)))
    // This job has claimed nothing yet, so a claim on its own file is a sibling of the run
    // converting onto it (Song.wav becoming Song.aiff while this rewrites Song.aiff). Both
    // would rename onto the file and the last one would erase the other's write. Stepping
    // aside to "Song (2)" would leave an Update's DJ programs split between two files, so it
    // fails before writing anything.
    if (outputIsInput && deps.isPathReserved(outputPath))
      throw errorWithKey('writtenByAnotherJob', outputPath)
    // Music reads no tags from a WAV at import, so its own copy of a temp file landed in
    // "Unknown Artist/Unknown Album" and tagging the entry never moved it (measured 30/10).
    // A file already inside the Media folder is added where it is, so the conversion goes
    // straight to Music's layout. Only into a folder that is there (an unmounted NAS would
    // grow a stray /Volumes folder) and onto a name nobody holds; otherwise the temp dir,
    // unique per job (via mkdtemp), which can't collide with another job and needs no
    // reservation.
    if (musicOnly) {
      const media = await deps.appleMusicMediaFolder?.().catch(() => undefined)
      const filed =
        media && deps.existsSync(media)
          ? join(
              media,
              'Music',
              musicFolder(job.meta.albumArtist?.trim() || job.meta.artist, 'Unknown Artist'),
              musicFolder(job.meta.album, 'Unknown Album'),
              basename(outputPath),
            )
          : undefined
      if (filed && !deps.existsSync(filed) && !deps.isPathReserved(filed)) {
        mediaTarget = filed
        target = filed
      } else {
        tmpDir = await deps.mkdtemp(join(tmpdir(), 'surco-'))
        target = join(tmpDir, basename(outputPath))
      }
    } else if (besideOriginal) {
      // The mode's whole contract is "never touch an existing file", so a collision is
      // resolved silently with the same "(n)" suffix keep-both uses — prompting would
      // defeat the promise, overwriting would break it. Two exceptions shape `taken`:
      // the track's own previous copy stays overwritable (a re-export must land back
      // on its "(2)" instead of piling up "(3)", "(4)"…), and the source file is never
      // a valid target — not even via a stale previousOutputPath pointing at it after
      // a mode switch from overwrite.
      const taken = (p: string): boolean =>
        deps.isPathReserved(p) || (p !== ownPrevious && deps.existsSync(p))
      if ((await deps.isSameFile(job.inputPath, outputPath)) || taken(outputPath)) {
        target = uniqueOutputPath(outputPath, (p) => p === job.inputPath || taken(p))
      }
    } else if (
      isOutputConflict(
        outputPath,
        ownPrevious,
        deps.existsSync(outputPath) || deps.isPathReserved(outputPath),
        outputIsInput,
        deps.isPathReserved(outputPath),
      )
    ) {
      const choice = await deps.confirmConflict(basename(outputPath), !deps.existsSync(outputPath))
      if (choice === 'skip') return { outputPath: '', inPlace, skipped: true }
      // Stepping aside to a "(n)" name means the conversion no longer lands on the
      // source's own path, so this stopped being an in-place export: leaving inPlace
      // set would have removeRenamedOriginal unlink a source the user asked to keep.
      // besideOriginal makes the same promise the same way (see resolveOutputTarget).
      if (choice === 'keepBoth') {
        target = uniqueOutputPath(outputPath, (p) => deps.existsSync(p) || deps.isPathReserved(p))
        inPlace = false
      }
      // "Overwrite" is a decision about the file the user can see in the destination
      // folder. A reservation is not that file: it is a path another job in this same
      // run claimed and has not written yet, so there is nothing there to replace.
      // Overwriting it would aim both jobs at one destination and the second rename
      // would land on the first — a track silently lost from a run that still counts
      // it converted. The same holds when the file IS on disk but a sibling job already
      // claimed it: that job overwrites it, and a second overwrite would land on the
      // first. Step aside the way keep-both does; the file the user meant to overwrite
      // (if any) is still overwritten by whichever job owns that path. Read after the
      // prompt, since a sibling may have claimed the path while this one waited on it.
      else if (
        choice === 'overwrite' &&
        (!deps.existsSync(outputPath) || deps.isPathReserved(outputPath))
      ) {
        target = uniqueOutputPath(outputPath, (p) => deps.existsSync(p) || deps.isPathReserved(p))
        inPlace = false
      } else if (choice === 'overwrite') keepOverwritten = true
    }
    // Read after the conflict step: a keep-both "(n)" copy keeps the source, so it is a
    // new file. A same-format write that lands in place is the source's audio rewritten,
    // under a new name too, and convertAudio must not move its Traktor cues by the DJ's
    // offset again (see cueShiftFor). A format change in place still gets it.
    const rewritesSource = inPlace && formatMatchesInput(format, job.inputPath)
    // Claimed for the rest of the job — including the convertAudio write, which is
    // exactly the window existsSync can't see yet (temp file + rename). Released in
    // finally so a thrown error still frees it for the next job or retry.
    if (!musicOnly || mediaTarget) {
      deps.reservePath(target)
      reserved = target
    }

    // Create the target's folder (and any subfolders the file-name template asks for)
    // before writing; recursive so it's a no-op when the directory already exists.
    const madeFrom = await deps.mkdir(dirname(target), { recursive: true })
    if (mediaTarget && typeof madeFrom === 'string') mediaDirsFrom = madeFrom
    let normalizeSkipped: boolean
    let declickedSamples: number | undefined
    let written: ConversionWritten
    let tmpPath: string | undefined
    // Music is asked by the titles the entry may carry, the file's own among them: read after a
    // rewrite under the same name, the file already has the new title while the entry still has
    // the old, and the entry was never found to reread.
    const followsInPlace =
      inPlace &&
      deps.platform === 'darwin' &&
      !shouldAddToAppleMusic(addToAppleMusic, deps.platform, format)
    const entryBeforeRewrite =
      followsInPlace && outputIsInput
        ? await deps.findAppleMusicEntry?.(job.inputPath, job.meta, false).catch((e) => {
            log.warn('process:track Music could not say whether it plays the original', e)
            return undefined
          })
        : undefined
    // Left out unless set: the call every other conversion makes stays exactly as it was.
    const keepAudio: true | undefined = job.tagsInPlace ? true : undefined
    const tailArgs: [keepAudio?: true, reviewAgainst?: string, copyOutOfLibrary?: true] =
      job.copyOutOfLibrary
        ? [keepAudio, job.reviewAgainst, true]
        : job.reviewAgainst
          ? [keepAudio, job.reviewAgainst]
          : keepAudio
            ? [keepAudio]
            : []
    try {
      ;({ normalizeSkipped, declickedSamples, written } = await deps.convertAudio(
        job.inputPath,
        target,
        format,
        job.meta,
        coverPath,
        processing.normalize,
        job.removeCover,
        (child) => deps.registerActiveConversion(job.id, (signal) => child.kill(signal)),
        (path) => {
          tmpPath = path
          deps.trackTmp(path)
        },
        processing.declick,
        processing.trim,
        job.clearExtras,
        job.foreignRemoved,
        job.replacesPath,
        keepOverwritten,
        rewritesSource,
        ...tailArgs,
      ))
    } catch (e) {
      // convertAudio deletes the temp on failure and says so when it couldn't: that is
      // the one case where the path must STAY listed, because the file is still on disk
      // and the manifest is the only thing that will ever lead a sweep back to it.
      // Untracking it here — which is what used to happen unconditionally — orphaned a
      // half-written file in the user's own folder, most likely on a network volume
      // where the delete is the operation that fails.
      if (tmpPath && !(e as { tmpSurvived?: boolean })?.tmpSurvived) deps.untrackTmp(tmpPath)
      tmpPath = undefined
      throw e
    } finally {
      deps.unregisterActiveConversion(job.id)
      // The success path: convertAudio renamed the temp into place, so nothing is left
      // to sweep and the manifest entry is stale.
      if (tmpPath) deps.untrackTmp(tmpPath)
    }
    await deps.noteWritten?.(target).catch(() => undefined)
    const outputIdentity = musicOnly ? undefined : await deps.fileIdentity(target)
    for (const program of REACH_PROGRAMS) {
      const choice = JOB_PLAYLISTS[program](job)
      if (choice) deps.attachPlaylists?.(target, program, choice)
    }
    // Told from the stars the editor loaded, not from the file's tag: a file with none (an
    // M4A always) shows Engine's own, and saving those back is no change to hand over.
    if (job.ratingLoaded !== undefined) {
      const saved = starsTagToEngineRating(job.meta.rating ?? '')
      if (saved !== starsTagToEngineRating(job.ratingLoaded)) {
        // Emptied stars wipe a FLAC's rating but leave the POPM of an MP3, AIFF or WAV as it
        // was unless the metadata was cleared (see setRating in tags.ts), the rule Traktor's
        // ranking follows too. Engine is told zero only when the file written carries none,
        // so the two never disagree.
        const kept =
          saved === 0 && !job.clearExtras
            ? await deps.fileRating?.(target).catch(() => undefined)
            : ''
        if (kept?.trim() === '') deps.attachEngineRating?.(target, saved)
      }
    }
    // The new file has landed by now, so failing to retire the old one (a Windows lock
    // on the unlink that ends a copy into the trash) must not fail the job: the user
    // keeps both files and is told so.
    let originalKept: true | undefined
    let keptBeforeMusic = false
    let originalHeldBy: DjProgram[] | undefined
    const retireOriginal = async (): Promise<void> => {
      // The read before the write still stands for this very target when only the tags were
      // written and moments ago: a second read cost a full pass over each library, Engine's
      // blocking main. After an encode or a long wait a program may have opened since, and
      // an open one cannot follow until it closes. Cues left behind keep Serato on the
      // original, so a carry that failed never lets that earlier read stand.
      const stillFollowed =
        followed?.target === target &&
        written.samplesKept &&
        !written.seratoCarryFailed &&
        Date.now() - followed.at < FOLLOW_STILL_HOLDS_MS
      if (!outputIsInput && deps.librariesKeepingOriginal && !stillFollowed) {
        const keeping = await deps
          .librariesKeepingOriginal(
            job.inputPath,
            target,
            !!written.seratoCarryFailed || !!job.replacesPath,
          )
          .catch((e) => {
            log.warn('process:track could not read a library before retiring', job.inputPath, e)
            originalKept = true
            return undefined
          })
        if (!keeping) return
        if (keeping.length > 0) {
          log.info(`retire: kept ${job.inputPath}: ${keeping.join(', ')} still play it`)
          originalHeldBy = keeping
          return
        }
      }
      await (keptBeforeMusic
        ? deps.removeRenamedOriginal(job.inputPath, target, true)
        : deps.removeRenamedOriginal(job.inputPath, target)
      ).catch((e) => {
        log.warn('process:track kept the original it could not retire', job.inputPath, e)
        originalKept = true
      })
    }
    // A Music entry that plays the original may be replaced below, and until then the original
    // is the file it plays: retired first, a replacement that failed or kept the old entry
    // left that entry playing a file that was gone. So it waits for the Music step, whether
    // the entry was found by its file or is the one the track already knew.
    const retireAfterMusic =
      inPlace &&
      !outputIsInput &&
      shouldAddToAppleMusic(addToAppleMusic, deps.platform, format) &&
      (!!existingMusicEntry || (!!job.musicPersistentId && !job.replacesPath))
    let renameFollowFailed = false
    let followedMusic: string | undefined
    if (followsInPlace) {
      const entry = outputIsInput
        ? entryBeforeRewrite
        : await deps.findAppleMusicEntry?.(job.inputPath, job.meta, 'ifHeld').catch((e) => {
            log.warn('process:track Music could not say whether it plays the original', e)
            renameFollowFailed = true
            return undefined
          })
      if (entry && !outputIsInput)
        await deps.relinkAppleMusicEntry(entry.persistentId, target).catch((e) => {
          log.warn('process:track Music could not follow the rename', job.inputPath, e)
          renameFollowFailed = true
        })
      if (entry && !renameFollowFailed) followedMusic = entry.persistentId
      if (entry && !renameFollowFailed)
        await deps.refreshAppleMusicEntry?.(entry.persistentId).catch((e) => {
          log.warn('process:track Music could not reread the rewritten file', target, e)
        })
    }
    if (renameFollowFailed || (musicEntryUnknown && !outputIsInput)) originalKept = true
    // The copy retagged where it is is the output itself: there is no original to retire.
    else if (inPlace && !retireAfterMusic && !job.tagsInPlace) await retireOriginal()
    // The file has landed and the original may be gone: a stats write that fails (a locked
    // or synced settings file) must not turn a finished conversion into a failed one.
    try {
      deps.recordConversion()
    } catch (e) {
      log.warn('process:track could not record the conversion stats', e)
    }

    // A track that already has a library copy (musicPersistentId from a previous
    // add) gets its metadata and artwork synced onto that copy instead of being
    // imported again — re-converting an edited track must never duplicate it in
    // Music. Only when the user deleted the copy from the library does the fresh
    // file get imported, which also re-establishes the persistent ID.
    let musicPersistentId: string | undefined
    let oldMusicCopyKept: ProcessResult['oldMusicCopyKept']
    let supersededPath: string | undefined
    let musicLandedPath: string | undefined
    let appleMusicFailed: true | undefined = renameFollowFailed || undefined
    let appleMusicErrorKey: ErrorKey | undefined
    let musicNameLeftMarked: true | undefined
    let musicReplaced: MusicExpect['replaced']
    // Where Music filed the "Apple Music only" copy: the temp it was written to is removed.
    let landed: MediaCopy | undefined
    // The source a replacement superseded in place: offered only if retiring it fails.
    let supersededIfKept: string | undefined
    // Until Music says where the track's own entry points, it may be playing the original.
    let entryMayPlaySource = retireAfterMusic
    // The file in the Media folder is Music's once an add answers with an entry of its own;
    // one that answers with the entry being replaced imported nothing (see replaceAppleMusicCopy).
    // The entries this job's own adds answered with: only one of them can be Music's import
    // of the file just written.
    const addedByJob = new Set<string>()
    const musicDeps: ProcessTrackDeps = {
      ...deps,
      addToAppleMusic: async (file, meta, cover) => {
        if (mediaTarget) mediaAddTried = true
        const pid = await deps.addToAppleMusic(file, meta, cover)
        addedByJob.add(pid)
        if (
          mediaTarget &&
          pid !== job.musicPersistentId &&
          pid !== existingMusicEntry?.persistentId
        )
          mediaHeld = true
        return pid
      },
    }
    let musicOp: MusicOp | undefined
    const handedOver = musicOnly ? { tmpDir } : undefined
    const musicStep = shouldAddToAppleMusic(addToAppleMusic, deps.platform, format)
    if (musicStep) {
      ;({
        musicPersistentId,
        oldMusicCopyKept,
        supersededPath,
        musicLandedPath,
        appleMusicFailed,
        appleMusicErrorKey,
        musicNameLeftMarked,
        musicReplaced,
        landed,
        supersededIfKept,
        entryMayPlaySource,
        keptBeforeMusic,
        musicOp,
      } = await runMusicStep({
        job,
        deps,
        musicDeps,
        stage,
        format,
        target,
        inPlace,
        outputIsInput,
        musicOnly,
        coverPath,
        existingMusicEntry,
        handedOver,
        tmpDir,
        retireAfterMusic,
        appleMusicFailed,
        entryMayPlaySource,
        keptBeforeMusic,
        addsToMusic,
      }))
    }

    if (retireAfterMusic) {
      if (entryMayPlaySource && (appleMusicFailed || oldMusicCopyKept)) originalKept = true
      else await retireOriginal()
    }
    if (supersededIfKept && originalKept) supersededPath = supersededIfKept

    // Adding to Engine DJ points a library row at the file just written; a failed
    // registration fails the job — never a silent "converted but not in the library".
    // Returned rather than thrown: the file has landed and the original may be retired,
    // and an IPC error carries only its message, so a throw left the row on a path that
    // no longer exists and a staged trim set to cut the already cut file again.
    let addedToEngineDj: true | undefined
    let engineDjError: string | undefined
    if (addToEngineDj && deps.engineHeld?.()) engineDjQueued = true
    if (addToEngineDj && !engineDjQueued) {
      ;({ addedToEngineDj, engineDjError } = await runEngineDjStep({
        deps,
        settings,
        job,
        stage,
        target,
        coverPath,
      }))
    }

    // Re-read inside the job, not after it: the batch slot bounds how many run at once, and
    // nothing (the trash offer, a new edit) can act on a track still being checked. The
    // libraries are only written when the batch is flushed, so they stay checking here.
    stage('verify')
    // A cancel now stops the reads, not the conversion already landed: the original may be
    // retired and the libraries already point at the new file, so the job still returns it,
    // with what could not be read left unreadable.
    const verifying = new AbortController()
    deps.registerActiveConversion(job.id, () => verifying.abort())
    let fileCheck: PlaceCheck
    let musicCheck: PlaceCheck | undefined
    let finalPath: string
    let musicExpect: MusicExpect | undefined
    let fileExpect: FileExpect
    try {
      // Where Music says the entry plays, read again now: a fresh add fills it late.
      const entryAt =
        musicStep && musicPersistentId && (!musicOnly || !landed?.path)
          ? await deps.appleMusicEntryLocation(musicPersistentId).catch(() => '')
          : ''
      finalPath = musicOnly ? landed?.path || entryAt : target
      // The repoints still name the temp, deleted by now: they follow the file Music plays.
      if (musicOnly && !landed?.path && entryAt)
        landed = {
          path: entryAt,
          traktorFollowed: deps.redirectRepoint?.(target, entryAt) !== false,
        }
      fileExpect = {
        path: finalPath,
        ext: written.plan.ext,
        codec: written.plan.codec,
        sampleRateHz: written.plan.sampleRateHz,
        bitDepth: written.plan.bitDepth,
        samplesKept: written.samplesKept,
        sourcePcm: written.sourcePcm,
        sourceDurationSec: written.sourceDurationSec,
        trimmedSec: written.trimmedSec,
        tags: job.meta,
        cover: coverPath ? 'written' : job.removeCover ? 'removed' : 'untouched',
        ...(written.proven ? { proven: written.proven } : {}),
      }
      musicExpect =
        musicStep && musicPersistentId
          ? {
              pid: musicPersistentId,
              file: musicOnly
                ? finalPath
                : await musicPlays(entryAt, target, addedByJob.has(musicPersistentId), deps),
              ext: written.plan.ext,
              meta: { title: job.meta.title, artist: job.meta.artist, album: job.meta.album },
              coverSet: coverPath !== undefined,
              ...(musicReplaced ? { replaced: musicReplaced } : {}),
            }
          : followedMusic
            ? {
                pid: followedMusic,
                file: target,
                ext: written.plan.ext,
                meta: { title: job.meta.title, artist: job.meta.artist, album: job.meta.album },
                coverSet: false,
              }
            : undefined
      ;[fileCheck, musicCheck] = await Promise.all([
        finalPath
          ? settled(deps.verifyFile(fileExpect, verifying.signal), 'file', 'fileUnreadable')
          : ({ place: 'file', state: 'mismatch', detail: { key: 'fileMissing' } } as const),
        musicExpect
          ? settled(
              deps.verifyMusic(musicExpect, verifying.signal),
              'appleMusic',
              'musicUnreadable',
            )
          : musicStep && appleMusicFailed
            ? ({
                place: 'appleMusic',
                state: 'unreadable',
                detail: { key: 'musicUnreadable' },
              } as const)
            : undefined,
      ])
    } finally {
      deps.unregisterActiveConversion(job.id)
    }
    // With the source removed the copy in the output folder is the only one, so it must have
    // read back right first and must not be the source itself under another spelling (a doubt
    // counts as the same file). Before planVerification, which claims the hold
    // removeRenamedOriginal leaves in Originals until the checks settle. A write in place
    // already went through retireOriginal.
    let sourceRetired: true | undefined
    if (retiresSource && !inPlace) {
      const kept = (reason: string) => log.info(`retire: kept ${job.inputPath}: ${reason}`)
      if (losesVideo) {
        kept('its video is not in the new file')
        originalKept = true
      } else if (fileCheck.state !== 'ok')
        kept(`the new file did not check out (${fileCheck.state})`)
      else if (
        (await deps.isSameFile(job.inputPath, target).catch(() => true)) ||
        !deps.looksLikeSameFile ||
        (await deps.looksLikeSameFile(job.inputPath, target).catch(() => true))
      )
        // Not said as an original left there: it may be the only file, under two paths.
        kept('it may be the output file')
      // The output folder reached through another mount of the share escapes the folder check
      // before the write (isSameFile tells the mounts apart), and a format change gives the
      // output another name: a namesake of the source there, alike in size and time, is the
      // source itself, already in the output folder.
      else if (
        await deps
          .looksLikeSameFile(job.inputPath, join(dirname(target), basename(job.inputPath)))
          .catch(() => true)
      ) {
        kept('it may already be in the output folder')
        originalKept = true
      }
      // librariesKeepingOriginal skips a closed synced program, so what was read before the
      // write (a doubt, or a program listing a file with no format of its own) is the only sign
      // one may still play the file.
      else if (holdDoubted) {
        kept('a library could not be read, or listed it, before the write')
        originalKept = true
      } else {
        const keeping = deps.librariesKeepingOriginal
          ? await deps
              .librariesKeepingOriginal(
                job.inputPath,
                target,
                !!written.seratoCarryFailed || !!job.replacesPath,
              )
              .catch((e) => {
                log.warn(
                  'process:track could not read a library before removing the source after output',
                  job.inputPath,
                  e,
                )
                return undefined
              })
          : undefined
        // Nothing before the write asked Music about a loose file it may hold, and the
        // libraries above do not include it: a source it plays stays, as on the in-place path.
        // A running Music is asked by the file, not by title: an untagged WAV Music named after
        // its file, or a track renamed in Music, was missed by title and its entry left broken.
        // A closed Music cannot answer by file without being opened, and opening it for every
        // batch is what 'ifHeld' exists to avoid, so it is asked as the in-place retire asks
        // it: opened only when its saved library has the title or the file is in its media
        // folder. Unlike the in-place path nothing else guards this removal, so a check that
        // is not wired, an entry found or a lookup that fails keeps the source.
        const musicUnreadable = (e: unknown) => {
          log.warn(
            'process:track Music could not say whether it plays the source after output',
            job.inputPath,
            e,
          )
          return 'unknown' as const
        }
        const askClosedMusic = () =>
          deps.findAppleMusicEntry
            ? deps
                .findAppleMusicEntry(job.inputPath, job.meta, 'ifHeld')
                .then((entry) => (entry ? ('plays' as const) : undefined), musicUnreadable)
            : ('unknown' as const)
        const musicHolds =
          keeping?.length === 0 && deps.platform === 'darwin'
            ? deps.musicPlaysFile
              ? await deps
                  .musicPlaysFile(job.inputPath)
                  .then(
                    (plays) =>
                      plays === 'closed'
                        ? askClosedMusic()
                        : plays
                          ? ('plays' as const)
                          : undefined,
                    musicUnreadable,
                  )
              : 'unknown'
            : undefined
        if (!keeping) {
          kept('a library could not be read')
          originalKept = true
        } else if (keeping.length > 0) {
          kept(`${keeping.join(', ')} still play it`)
          originalHeldBy = keeping
        } else if (musicHolds) {
          kept(
            musicHolds === 'plays' ? 'Apple Music still plays it' : 'Apple Music could not be read',
          )
          originalKept = true
        } else
          await deps.removeRenamedOriginal(job.inputPath, target, false, 'moved').then(
            // It resolves without a word when it cannot read the source, and the row must not
            // move to the output file while the source is still in its folder.
            () => {
              if (!deps.existsSync(job.inputPath)) sourceRetired = true
              else {
                kept('it is still in its folder')
                originalKept = true
              }
            },
            (e) => {
              log.warn(
                'process:track kept the source it could not remove after output',
                job.inputPath,
                e,
              )
              kept('it could not be removed')
              originalKept = true
            },
          )
      }
    }
    const copyKeptAudio = !!job.tagsInPlace && written.samplesKept
    const { playlists, places, heldOriginal, verification } = planVerification({
      job,
      settings,
      before,
      addedToEngineDj,
      musicOnly,
      finalPath,
      fileCheck,
      musicCheck,
      copyKeptAudio,
    })
    // A library copy Update rides the open row's id, yet the file checked is the copy: under
    // that id its entry would end the row's own checks and land on a row whose file was never
    // touched. Keyed by the copy instead, which no row's id names.
    if (!copyKeptAudio)
      deps.registerVerification?.({
        trackId: job.tagsInPlace ? finalPath : job.id,
        from: libraryFrom,
        source: job.inputPath,
        to: finalPath,
        samplesKept: written.samplesKept,
        originalKept: written.originalKept,
        places,
        file: fileExpect,
        music: musicExpect,
        rekordbox: before.rekordbox,
        engine: before.engine,
        virtualdj: before.virtualdj,
        engineStep: addedToEngineDj,
        ...(Object.keys(playlists).length > 0 ? { playlists } : {}),
        heldOriginal,
        verification,
      })

    // The copy this replacement superseded, so the renderer can offer to trash it: the
    // shell guard rejects any path it was never handed, and this one lives in the user's
    // library folder, which a convert has no other reason to authorise.
    if (job.replacesPath) deps.allowMedia(job.replacesPath)
    if (supersededPath) deps.allowMedia(supersededPath)
    if (musicLandedPath) deps.allowMedia(musicLandedPath)
    // The add succeeded (a failure would have thrown above), and the temp dir is
    // cleaned up in finally — tell the renderer there is no file to reveal, only an
    // Apple Music entry.
    if (musicOnly)
      return {
        outputPath: '',
        inPlace,
        addedToMusicOnly: true,
        musicPersistentId,
        musicOp,
        ...(tagsOnly && written.samplesKept ? { tagsOnly: true as const } : {}),
        normalizeSkipped,
        declickedSamples,
        oldMusicCopyKept,
        supersededPath,
        musicLandedPath,
        ...(job.replacesPath && finalPath ? { replacementLandedPath: finalPath } : {}),
        originalKept,
        originalHeldBy,
        nameHeldBy,
        musicNameLeftMarked,
        verification,
        ...(written.replaceShift ? { replaceShift: written.replaceShift } : {}),
        ...(written.seratoCarryFailed ? { seratoCarryFailed: true as const } : {}),
      }

    // The conversion wrote a real file the renderer may play next — directly, or
    // as the track's new source after an in-place rename — so let surco:// serve it.
    deps.allowMedia(target)
    return {
      outputPath: target,
      inPlace,
      musicPersistentId,
      musicOp,
      ...(tagsOnly && written.samplesKept ? { tagsOnly: true as const } : {}),
      normalizeSkipped,
      declickedSamples,
      addedToEngineDj,
      engineDjError,
      ...(engineDjQueued ? { engineDjQueued: true as const } : {}),
      outputIdentity,
      oldMusicCopyKept,
      supersededPath,
      appleMusicFailed,
      appleMusicErrorKey,
      originalKept,
      originalHeldBy,
      ...(sourceRetired ? { sourceRetired } : {}),
      nameHeldBy,
      musicNameLeftMarked,
      verification,
      ...(diskHold ? { keptInPlace: diskHold } : {}),
      ...(copies ? { libraryHeld: 'listed' as const } : {}),
      ...(written.replaceShift ? { replaceShift: written.replaceShift } : {}),
      ...(written.seratoCarryFailed ? { seratoCarryFailed: true as const } : {}),
    }
  } catch (e) {
    // The toast is all the user sees and it is gone once dismissed; the log is what a
    // report attaches ("Send feedback" reads its error lines), so the failure goes there.
    log.error('process:track failed', job.inputPath, e)
    throw e
  } finally {
    deps.endJob(job.id)
    if (prepared) await prepared.cleanup()
    if (tmpDir) await deps.rm(tmpDir, { recursive: true, force: true })
    if (mediaTarget && !mediaHeld)
      await removeUnheldMediaCopy(mediaTarget, mediaDirsFrom, mediaAddTried, job, deps)
    if (reserved) deps.releasePath(reserved)
  }
}
