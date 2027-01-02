import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { processesAudio } from '../../../shared/audioProcessing'
import {
  batchKeepMp3,
  formatMatchesInput,
  IRREVERSIBLE_TO_MP3,
  insideFolder,
  reencodesLossyInPlace,
  resolveJobFormat,
} from '../../../shared/format'
import { isLibraryTrack } from '../../../shared/trackOrigin'
import type {
  DeclickConfig,
  FormatSetting,
  MusicEntryRef,
  NormalizeConfig,
  OutputFormat,
  Settings,
  TrackMetadata,
  TrashHold,
  TrashOutcome,
  TrimRange,
} from '../../../shared/types'
import type { StaleLibraryCopy } from '../lib/appleMusicLibrary'
import { baseName } from '../lib/baseName'
import { eligibleForBatch, formatChosenFor, holdsLooseTrack, runDestination } from '../lib/batch'
import { copyReplaced } from '../lib/copyReplaced'
import { deriveTagPatches } from '../lib/deriveTags'
import {
  copyOutOfLibrary,
  type Destination,
  fromDestination,
  isLibraryRow,
  looseFacets,
  plannedWrite,
} from '../lib/destination'
import { losesLaterTrim, sourceTrashedPatch, trimOfCopy } from '../lib/export'
import { requiredFieldsOf } from '../lib/fields'
import { mp3QualityLabel } from '../lib/quality'
import { jobAudio } from '../lib/reapply'
import type { SupersededFile } from '../lib/selectionStatus'
import { type KeptFile, OLD_COPY_LEFT, withoutOutcomes, withoutStayed } from '../lib/trackOutcomes'
import type { TrackItem } from '../types'
import type { ConfirmModal } from './useOverlays'

export interface CleanupOffer {
  originalPath: string | null
  superseded: SupersededFile[]
  staleMusicCopy: StaleLibraryCopy | null
}

export function cleanupCount(offer: CleanupOffer): number {
  return (offer.originalPath ? 1 : 0) + offer.superseded.length + (offer.staleMusicCopy ? 1 : 0)
}

// Whether a track's own filters (normalize, trim, declick) will actually reach the
// job — resolved through the same normalizeFor/declickFor precedence the conversion
// itself uses (the track's own dial, then the batch pick, then the Settings default
// processTrack falls back to), so a job with no picks of its own is checked against the
// filter the main process will actually run. Then normalizeForJob/declickForJob's skip
// of a filter already baked into an in-place export, so a track that reads its own
// prior export doesn't trip the warning for work that already happened and won't run
// again. Sharing the resolvers is what keeps this prediction and the conversion from
// disagreeing: reading only the pick here let a track carrying its own normalization
// convert in place as a lossy re-encode without the warning that exists to catch it.
function hasActiveFilters(
  track: TrackItem,
  normalize: NormalizeConfig | undefined,
  declick: DeclickConfig | undefined,
  settings: Settings | null,
): boolean {
  return processesAudio(jobAudio(track, normalize, declick, settings))
}

// What the run picks for every track, as App hands it to processAll or processOne.
interface RunPick {
  format: FormatSetting | undefined
  destination: Destination | undefined
  normalize: NormalizeConfig | undefined
  declick: DeclickConfig | undefined
  keepMp3: boolean
  // The run holds a loose track, so a library track keeps its own format (keepsLibraryFormat).
  loose: boolean
}

// How one track of the run is written, resolved the way useTrackProcessing.runOne builds its
// job and main plans it, so a dialog asks about exactly the write that will happen.
export function trackRun(track: TrackItem, pick: RunPick, settings: Settings | null) {
  const setting = pick.format ?? settings?.outputFormat ?? 'aiff'
  const formatChosen = formatChosenFor(track, pick.format !== undefined, pick.loose)
  const format = resolveJobFormat(
    setting,
    track.inputPath,
    'aiff',
    pick.keepMp3,
    isLibraryTrack(track),
    formatChosen,
  )
  const stored = {
    addToAppleMusic: settings?.addToAppleMusic ?? false,
    overwriteOriginal: settings?.overwriteOriginal ?? false,
    convertBesideOriginal: settings?.convertBesideOriginal ?? false,
  }
  // A library track copied out is written with the copy's facets, as runOne sends them.
  const copy = copyOutOfLibrary(track, format, pick.destination)
  const facets = copy ? fromDestination(copy) : (looseFacets(pick.destination) ?? stored)
  const macOS = window.api.platform === 'darwin'
  const write = plannedWrite({
    track,
    format,
    picked: facets,
    settings: { ...stored, outputDir: settings?.outputDir ?? '' },
    macOS,
    destination: pick.destination,
  })
  // A loose file in its own format sent anywhere but its own place gets a new file: the
  // output folder's copy, or the one beside it.
  const copiesToFolder =
    !facets.overwriteOriginal &&
    (facets.convertBesideOriginal ||
      (!(facets.addToAppleMusic && macOS) && !insideFolder(track.inputPath, settings?.outputDir)))
  return { setting, formatChosen, format, write, copiesToFolder }
}

// Whether converting this track would re-encode a lossy file over itself while an active
// filter forces planConversion off its stream-copy shortcut, the lossy generation loss BUG 2
// exists to catch. Only a rewrite of the original counts: a library track kept in its format,
// or a loose one by Edit the original or already in the output folder. A library track
// converted to another format writes a new file and retires the old one whole.
function risksLossyReencode(
  track: TrackItem,
  pick: RunPick,
  settings: Settings | null,
  lossyM4a = false,
): boolean {
  const run = trackRun(track, pick, settings)
  if (run.write.library && !formatMatchesInput(run.format, track.inputPath)) return false
  return reencodesLossyInPlace(
    run.setting,
    track.inputPath,
    !run.write.library && run.write.overwrites,
    hasActiveFilters(track, pick.normalize, pick.declick, settings),
    'aiff',
    pick.keepMp3,
    {
      fromLibrary: isLibraryTrack(track),
      formatChosen: run.formatChosen,
      lossyM4a,
      copiesToFolder: !run.write.library && run.copiesToFolder,
    },
  )
}

// Under "Never" nothing keeps the master once a library track's conversion replaces it with
// an MP3. Main refuses that job unless it carries the DJ's yes (lossyReplaceUnconfirmed).

function replacesWithMp3(track: TrackItem, pick: RunPick, settings: Settings | null): boolean {
  if (settings?.backupPolicy !== 'never' || !isLibraryRow(track)) return false
  const run = trackRun(track, pick, settings)
  const format: OutputFormat = run.format
  return run.write.library && format === 'mp3' && IRREVERSIBLE_TO_MP3.test(track.inputPath)
}

async function holdsLossyAudio(tracks: TrackItem[]): Promise<boolean> {
  for (const t of tracks) {
    const props = await window.api.properties(t.inputPath).catch(() => null)
    if (props && props.codec !== 'alac') return true
  }
  return false
}

function decideLossyReencode(
  risks: (t: TrackItem, lossyM4a: boolean) => boolean,
  targets: TrackItem[],
  decide: (lossyReencode: boolean) => void,
): void {
  if (targets.some((t) => risks(t, false))) {
    decide(true)
    return
  }
  const m4as = targets.filter((t) => risks(t, true))
  if (m4as.length === 0) {
    decide(false)
    return
  }
  void holdsLossyAudio(m4as).then(decide)
}

interface Params {
  settings: Settings | null
  removeTracks: (ids: string[], everywhere?: boolean) => void
  updateTrack: (id: string, patch: Partial<TrackItem>) => void
  deriveTracks: (patches: { id: string; meta: Partial<TrackMetadata> }[]) => void
  // The files the Trash did not take, and what there is still to say of them: nothing for one
  // its dialog already named.
  onTrashKept: (kept: KeptFile[], line: string) => void
  sayResult: (message: string, tone?: 'warn') => void
  onTrimDropped: (id: string) => void
  // The row follows a file that starts at this cut.
  onTrimBaked: (id: string, trim: TrimRange) => void
  refreshLength: (id: string, path: string) => void
  saveSettings: (patch: Partial<Settings>) => void
  processAll: (
    targets: TrackItem[],
    format?: FormatSetting,
    normalize?: NormalizeConfig,
    destination?: Destination,
    declick?: DeclickConfig,
    again?: boolean,
    lossyReplaceConfirmed?: boolean,
  ) => Promise<void>
  openConfirm: (confirm: ConfirmModal) => void
  // A trash/delete IPC failure surfaced to the user, since a silent failure would read
  // as success.
  reportTrashFailure: (path: string, name: string, missing?: boolean) => void
  // One that an earlier try may have left said as not moved.
  onFileGone: (path: string) => void
  offerTrashUndo: (kept: { track: TrackItem; backupId: string }[]) => void
  // Fired once the superseded Apple Music copy is gone (deleted, or already missing),
  // so App can refresh the library snapshot and confirm the outcome.
  onOldMusicCopyRemoved: () => void
  // Fired once a Music tab delete took at least one entry out of Music, so App refreshes the
  // library snapshot the rows' marks come from.
  onMusicEntriesRemoved: () => void
  // Same fail-loud contract as reportTrashFailure, for the Apple Music removal. The
  // flag distinguishes the delete script REFUSING because the live track no longer
  // matches the confirmed label (nothing was deleted; the snapshot needs a refresh)
  // from an ordinary failure.
  reportOldCopyRemoveFailure: (id: string, mismatch: boolean) => void
  // The full list.
  tracksRef: { current: TrackItem[] }
}

interface ConfirmFlows {
  askTrash: (targets: TrackItem[], options?: TrashOptions) => Promise<void>
  // The post-convert "clean up": the original, the files a replacement superseded and the
  // old Apple Music copy, offered together in one dialog that lists each. Async because the
  // wording depends on whether each file's volume keeps a Trash, which only the main
  // process can answer.
  askCleanUp: (track: TrackItem, offer: CleanupOffer) => Promise<void>
  askFillAll: (targets: TrackItem[]) => void
  askConvertAll: (
    targets: TrackItem[],
    format?: FormatSetting,
    normalize?: NormalizeConfig,
    destination?: Destination,
    declick?: DeclickConfig,
    again?: boolean,
    onStarted?: () => void,
  ) => void
  // The single-track counterpart of askConvertAll: it decides overwrite the same way,
  // then runs the conversion the caller wired (donate nudge, re-encode) rather than the
  // batch path — so one convert and a batch convert confirm the same irreversible write.
  // track/format/normalize/declick are the same lossy-in-place check askConvertAll runs
  // per target — passed here because a single convert has only one track to check.
  askConvertOne: (
    run: (lossyReplaceConfirmed?: boolean) => void,
    opts?: {
      destination?: Destination
      track?: TrackItem
      format?: FormatSetting
      normalize?: NormalizeConfig
      declick?: DeclickConfig
    },
  ) => void
}

const SILENCE_KEY = {
  overwrite: 'silenceInPlaceWarning',
  lossy: 'silenceLossyWarning',
} as const

// The destructive/overwriting actions that can confirm before firing: trash, clean up and
// in-place convert-all. Each builds its dialog copy and wires the onConfirm into the data
// layer; App only routes the resulting modal through useOverlays.
// The overwrite prompt says what happens to the original under the backup policy: kept
// as a backup, kept only when the audio changes, or gone for good. Main fills the policy
// in on load ('audioChanges' by default), so a missing one only means settings not loaded yet.
// A lossy re-encode always changes the audio, so every policy but 'never' keeps a backup.
function lossyReencodeMessageKey(settings: Settings | null): string {
  return settings?.backupPolicy === 'never'
    ? 'confirm.convertLossyReencodeMessage'
    : 'confirm.convertLossyReencodeMessageBackup'
}

function inPlaceMessageKey(settings: Settings | null): string {
  const policy = settings?.backupPolicy ?? 'audioChanges'
  if (policy === 'never') return 'confirm.convertInPlaceMessage'
  if (policy === 'audioChanges') return 'confirm.convertInPlaceMessageAudioBackup'
  return 'confirm.convertInPlaceMessageBackup'
}

const TRASH_COPY = {
  trash: {
    title: 'confirm.trashTitle',
    message: 'confirm.trashMessage',
    confirm: 'confirm.trashConfirm',
    cleanUp: 'confirm.cleanUpMessage',
  },
  win: {
    title: 'confirm.trashTitleWin',
    message: 'confirm.trashMessageWin',
    confirm: 'confirm.trashConfirmWin',
    cleanUp: 'confirm.cleanUpMessageWin',
  },
  backups: {
    title: 'confirm.trashTitleBackups',
    message: 'confirm.trashMessageBackups',
    confirm: 'confirm.trashConfirmBackups',
    cleanUp: 'confirm.cleanUpMessageBackups',
  },
  mixed: {
    title: 'confirm.trashTitleMixed',
    message: 'confirm.trashMessageMixed',
    confirm: 'confirm.trashConfirmMixed',
    cleanUp: 'confirm.cleanUpMessageMixed',
  },
  permanent: {
    title: 'confirm.trashTitlePermanent',
    message: 'confirm.trashMessagePermanent',
    confirm: 'confirm.trashConfirmPermanent',
    cleanUp: 'confirm.cleanUpMessagePermanent',
  },
  mixedPermanent: {
    title: 'confirm.trashTitleMixedPermanent',
    message: 'confirm.trashMessageMixedPermanent',
    confirm: 'confirm.trashConfirmMixedPermanent',
    cleanUp: 'confirm.cleanUpMessageMixedPermanent',
  },
}

const KEPT_REASONS = ['listed', 'music', 'unverified'] as const

const KEPT_KEY: Record<KeptFile['held'], string> = {
  listed: 'confirm.trashKeptListed',
  music: 'confirm.trashKeptMusic',
  unverified: 'confirm.trashKeptUnverified',
}

// Where the files really go, asked per file: the OS Trash, Surco's backups on a disk with
// none (a NAS, every Windows drive), or both. Under "Never" the backups keep nothing, so a
// file on a disk with no Trash is deleted for good instead.
function trashCopy(keeps: boolean[], isWin: boolean, settings: Settings | null) {
  if (keeps.every(Boolean)) return isWin ? TRASH_COPY.win : TRASH_COPY.trash
  if (settings?.backupPolicy === 'never')
    return keeps.some(Boolean) ? TRASH_COPY.mixedPermanent : TRASH_COPY.permanent
  return keeps.some(Boolean) ? TRASH_COPY.mixed : TRASH_COPY.backups
}

// What the click confirms for one file: a delete for good exactly when the dialog said so.
function confirmsPermanent(keepsTrash: boolean, settings: Settings | null): boolean {
  return !keepsTrash && settings?.backupPolicy === 'never'
}

// alwaysAsk opens the dialog even for files Undo brings back. musicTab says the call comes from
// the Apple Music tab, the only place where deleting a row means deleting its Music entry.
export interface TrashOptions {
  alwaysAsk?: boolean
  musicTab?: boolean
  // Runs once the rows have left, so ⌫ can move the selection on only after a confirmed delete.
  onRemoved?: () => void
}

// A row of the Music tab, named by its entry so main takes it out of Music and the DJ libraries
// along with the file. Only the tab decides: the same marks are stamped on any loaded row whose
// path Music plays (a loose file, a DJ library row), and there the Trash stays a Trash.
function musicEntryOf(track: TrackItem, musicTab: boolean): MusicEntryRef | undefined {
  return musicTab && track.fromAppleMusic && track.musicPersistentId
    ? { persistentId: track.musicPersistentId }
    : undefined
}

export function useConfirmFlows({
  settings,
  removeTracks,
  updateTrack,
  deriveTracks,
  onTrashKept,
  sayResult,
  onTrimDropped,
  onTrimBaked,
  refreshLength,
  saveSettings,
  processAll,
  openConfirm,
  reportTrashFailure,
  onFileGone,
  offerTrashUndo,
  onOldMusicCopyRemoved,
  onMusicEntriesRemoved,
  reportOldCopyRemoveFailure,
  tracksRef,
}: Params): ConfirmFlows {
  const { t: tr } = useTranslation()
  // Overwriting and re-encoding in place are choices the user makes once (in Settings or
  // the first prompt). Asked again before every single convert, the prompt stopped a run
  // through a crate at each track, so once confirmed it holds for the session. A batch
  // still asks: its count is what the user is weighing.
  const consented = useRef(new Set<'overwrite' | 'lossy'>())

  function consentTo(kind: 'overwrite' | 'lossy', dontAskAgain?: boolean): void {
    consented.current.add(kind)
    if (dontAskAgain) saveSettings({ [SILENCE_KEY[kind]]: true })
  }

  // Right-click "Move to Trash": send each original file to the OS
  // Trash/Recycle Bin and drop its row only once that succeeds, so a failure leaves that
  // row untouched. Copy switches on platform because the destination differs, and on
  // count so a multi-selection reads "N files" instead of naming just one. A disk with no
  // Trash (a NAS, every Windows drive) keeps the file in Surco's backups instead, and any
  // dialog shown says so: promising the Trash there is how a file was lost on 15/09.
  // For a dialog, the files main keeps because a DJ program or Apple Music uses them or a
  // library could not be read, one sentence per reason.
  function keptLine(kept: KeptFile[]): string {
    return KEPT_REASONS.map((held) => kept.filter((k) => k.held === held))
      .filter((group) => group.length > 0)
      .map((group) => tr(KEPT_KEY[group[0].held], { count: group.length, name: group[0].name }))
      .join(' ')
  }
  function reportKept(kept: KeptFile[], told: KeptFile[] = []): void {
    if (kept.length === 0) return
    const untold = kept.filter((k) => !told.includes(k))
    const [only] = untold
    // Several do not fit in the line with their reasons, which their rows and Activity have.
    const several = untold.length > 1 && tr('notices.filesKept', { count: untold.length })
    onTrashKept(
      kept,
      several || (only ? tr(`notices.fileKept.${only.held}`, { name: only.name }) : ''),
    )
  }

  // What main would keep, asked once for the whole selection (Apple Music included) so the
  // dialog counts only what goes. A look that fails keeps nothing back here: main still asks
  // each file's DJ libraries when it trashes it.
  async function trashHolds(paths: string[]): Promise<TrashHold[]> {
    return window.api.trashHolds(paths).catch(() => paths.map(() => false as const))
  }

  // The whole selection in one call, so main asks the libraries and Music once for all of it.
  // A call that fails as a whole fails every file: a silent failure here reads as "the file
  // is in the trash" when it isn't.
  async function trashAll(
    files: { path: string; permanentConfirmed: boolean; music?: MusicEntryRef }[],
  ): Promise<TrashOutcome[]> {
    return window.api
      .trashFiles(files)
      .catch(() => files.map((): TrashOutcome => ({ where: 'failed' })))
  }

  async function askTrash(
    selected: TrackItem[],
    { alwaysAsk = false, musicTab = false, onRemoved }: TrashOptions = {},
  ): Promise<void> {
    if (selected.length === 0) return
    // A Music tab row is not held back ahead: main takes its entry out of Music and the DJ
    // libraries before trashing it, and keeps the file only if one of them refuses.
    const loose = selected.filter((t) => !musicEntryOf(t, musicTab))
    const holds = loose.length > 0 ? await trashHolds(loose.map((t) => t.inputPath)) : []
    const keptAhead: KeptFile[] = loose.flatMap((t, i) => {
      const held = holds[i]
      return held ? [{ id: t.id, path: t.inputPath, name: t.fileName, held }] : []
    })
    const heldAhead = new Set(loose.filter((_, i) => holds[i]))
    const targets = selected.filter((t) => !heldAhead.has(t))
    if (targets.length === 0) {
      reportKept(keptAhead)
      return
    }
    const isWin = window.api.platform === 'win32'
    const count = targets.length
    const keeps = await Promise.all(targets.map((t) => window.api.keepsTrash(t.inputPath)))
    let asked = false
    const moveToTrash = (): void => {
      const held = [...keptAhead]
      const trashed = trashAll(
        targets.map((track, i) => {
          const music = musicEntryOf(track, musicTab)
          return {
            path: track.inputPath,
            permanentConfirmed: confirmsPermanent(keeps[i], settings),
            ...(music ? { music } : {}),
          }
        }),
      )
      // The rows leave together once every file has settled, so a cover the selection
      // shared is freed against the rows that remain (see App's onRemove).
      void trashed.then((results) => {
        let musicLeft = false
        const gone = targets.flatMap((track, i) => {
          const result = results[i]
          if (
            musicEntryOf(track, musicTab) &&
            ((result.where !== 'kept' && result.where !== 'failed') || result.musicGone)
          )
            musicLeft = true
          // A row whose entry already left Music goes even where its file stays: in the Music
          // tab it would stand for a track Music no longer has.
          if (result.where === 'kept') {
            held.push({
              id: track.id,
              path: track.inputPath,
              name: track.fileName,
              held: result.held,
            })
            return result.musicGone ? [{ track, backupId: undefined }] : []
          }
          if (result.where === 'failed') {
            reportTrashFailure(track.inputPath, track.listLabel, result.missing)
            return result.musicGone ? [{ track, backupId: undefined }] : []
          }
          onFileGone(track.inputPath)
          // Undo would bring a Music tab file back without its Music and DJ library entries.
          const undoable = result.where === 'surco' && !musicEntryOf(track, musicTab)
          return [{ track, backupId: undoable ? result.id : undefined }]
        })
        const kept = gone.flatMap(({ track, backupId }) =>
          backupId
            ? [{ track: tracksRef.current.find((t) => t.id === track.id) ?? track, backupId }]
            : [],
        )
        if (kept.length > 0) offerTrashUndo(kept)
        removeTracks(
          gone.map(({ track }) => track.id),
          true,
        )
        if (gone.length > 0) onRemoved?.()
        if (musicLeft) onMusicEntriesRemoved()
        // Last, or the Undo of what went would take its place in the line.
        reportKept(held, asked ? keptAhead : [])
      })
    }
    const recoverable = keeps.every(
      (keep) => keep || (settings !== null && settings.backupPolicy !== 'never'),
    )
    const deletesEntries = targets.some((t) => musicEntryOf(t, musicTab))
    if (!alwaysAsk && recoverable && !deletesEntries) {
      moveToTrash()
      return
    }
    // Neither the Trash nor Backups gives the Music and DJ entries back, so a call that takes
    // them promises no way back: the title names the tracks and the button says Delete.
    const copy = trashCopy(keeps, isWin, settings)
    if (deletesEntries) {
      asked = true
      // A file deleted for good is still named, as every dialog that confirms one must.
      const permanent = keeps.some((keep) => confirmsPermanent(keep, settings))
      openConfirm({
        title: tr('confirm.deleteTracksTitle', { count }),
        message: [
          permanent ? tr(copy.message, { count, name: targets[0].fileName }) : '',
          keptLine(keptAhead),
        ]
          .filter(Boolean)
          .join(' '),
        confirmLabel: tr('trackList.context.delete'),
        destructive: true,
        onConfirm: moveToTrash,
      })
      return
    }
    asked = true
    openConfirm({
      title: tr(copy.title, { count }),
      message: [tr(copy.message, { count, name: targets[0].fileName }), keptLine(keptAhead)]
        .filter(Boolean)
        .join(' '),
      confirmLabel: tr(copy.confirm),
      destructive: true,
      onConfirm: moveToTrash,
    })
  }

  async function followCopy(track: TrackItem): Promise<void> {
    const replaced = await copyReplaced(track)
    // Asking takes a stat, and a cut placed meanwhile has to be said to go.
    const now = tracksRef.current.find((t) => t.id === track.id) ?? track
    const patch = sourceTrashedPatch(now, replaced)
    updateTrack(track.id, patch)
    const cut = trimOfCopy(now)
    if (cut) onTrimBaked(track.id, cut)
    if (patch.inputPath) refreshLength(track.id, patch.inputPath)
    if (losesLaterTrim(now)) onTrimDropped(now.id)
  }

  // This offer is never automatic: three runs on 15/09 looked like a correct replacement and
  // were not, and an automatic delete in any of them would have destroyed the only copy.
  // The one exception lives apart (useRetireSuperseded): a file a format change superseded,
  // once its check is ok and no library or other row uses it. Everything else waits for
  // one confirmed dialog that names every file it moves, to the OS Trash rather than a hard
  // delete unless it says otherwise (see trashCopy). The old library copy goes first because its file can BE the listed original
  // (Music's "copy files to the Media folder" off): that removal already trashed it, and
  // a second trash would fail on a missing file. Each row is marked only once its own file
  // is gone, so a partial failure leaves the rest of the offer standing.
  async function askCleanUp(track: TrackItem, offer: CleanupOffer): Promise<void> {
    const { originalPath, superseded, staleMusicCopy } = offer
    const files = [...(originalPath ? [originalPath] : []), ...superseded.map((s) => s.path)]
    const count = cleanupCount(offer)
    const isWin = window.api.platform === 'win32'
    // A network volume may have no Trash, and the OS then deletes outright. Measured 15/09
    // on the user's NAS (smbfs, no .Trashes): a file was lost while the dialog promised it
    // was recoverable. Such a file goes to Surco's backups now, and the dialog says so.
    const keeps = await Promise.all(files.map((path) => window.api.keepsTrash(path)))
    const copy = trashCopy(keeps, isWin, settings)
    const items = [
      ...(originalPath ? [tr('confirm.cleanUpOriginal', { name: baseName(originalPath) })] : []),
      ...superseded.map(({ path }) => tr('confirm.cleanUpSuperseded', { name: baseName(path) })),
      ...(staleMusicCopy ? [tr('confirm.cleanUpMusicCopy', { copy: staleMusicCopy.label })] : []),
    ]
    const held: KeptFile[] = []
    const rowOf = new Map(superseded.map(({ path, trackId }) => [path, trackId]))
    const keep = (path: string, by: KeptFile['held']): void => {
      held.push({ id: rowOf.get(path) ?? track.id, path, name: baseName(path), held: by })
    }
    // Asked once the stale Music copy is gone: its entry may be the very one playing the
    // original, and asked before, Music still played it.
    const trashFiles = async (alreadyGone: string | undefined): Promise<void> => {
      const left = files.filter((path) => path !== alreadyGone)
      const holds = await trashHolds(left)
      const kept = new Set(left.filter((_, i) => holds[i]))
      left.forEach((path, i) => {
        const hold = holds[i]
        if (hold) keep(path, hold)
      })
      const going: { path: string; gone: () => void }[] = []
      if (originalPath && left.includes(originalPath) && !kept.has(originalPath))
        going.push({ path: originalPath, gone: () => void followCopy(track) })
      for (const { path, trackId } of superseded) {
        if (!left.includes(path) || kept.has(path)) continue
        going.push({
          path,
          gone: () => {
            const outcomes = tracksRef.current.find((t) => t.id === trackId)?.outcomes
            updateTrack(trackId, {
              supersededTrashed: true,
              ...(outcomes && { outcomes: withoutStayed(outcomes, path) }),
            })
          },
        })
      }
      const results =
        going.length === 0
          ? []
          : await trashAll(
              going.map(({ path }) => ({
                path,
                permanentConfirmed: confirmsPermanent(keeps[files.indexOf(path)], settings),
              })),
            )
      going.forEach(({ path, gone }, i) => {
        const result = results[i]
        if (result.where === 'kept') keep(path, result.held)
        else if (result.where === 'failed') reportTrashFailure(path, baseName(path), result.missing)
        else {
          onFileGone(path)
          gone()
        }
      })
      reportKept(held)
    }
    openConfirm({
      title: tr(copy.title, { count }),
      message: tr(copy.cleanUp, { count }),
      items,
      confirmLabel: tr(copy.confirm),
      destructive: true,
      onConfirm: () => {
        if (!staleMusicCopy) {
          void trashFiles(undefined)
          return
        }
        window.api.deleteAppleMusic(staleMusicCopy.persistentId, staleMusicCopy.label).then(
          (res) => {
            const now = tracksRef.current.find((t) => t.id === track.id)
            updateTrack(track.id, {
              outcomes: withoutOutcomes(now?.outcomes, Object.values(OLD_COPY_LEFT)),
            })
            if (res?.location) {
              for (const t of tracksRef.current) {
                if (t.inputPath === res.location) void followCopy(t)
              }
            }
            onOldMusicCopyRemoved()
            void trashFiles(res?.location)
          },
          // The sentinel travels as an error-message substring because Electron IPC
          // rejections carry only that.
          (e: unknown) => {
            reportOldCopyRemoveFailure(track.id, String(e).includes('applemusic-delete-mismatch'))
            void trashFiles(undefined)
          },
        )
      },
    })
  }

  // Fills the given tracks' tags from their own file names — the mouse-driven counterpart
  // of the editor's per-track "Fill from filename", for cleaning a whole import at once.
  function deriveFrom(targets: TrackItem[]): void {
    const patches = deriveTagPatches(targets)
    if (patches.length) deriveTracks(patches)
  }

  function askFillAll(targets: TrackItem[]): void {
    if (deriveTagPatches(targets).length === 0) {
      sayResult(tr('confirm.fillNone'), 'warn')
      return
    }
    deriveFrom(targets)
  }

  // Never remembered for the session nor silenced: with no backups it is the one write that
  // cannot be taken back, and main asks for the yes on every job.
  function replaceWithMp3Confirm(count: number, onConfirm: () => void): ConfirmModal {
    return {
      title: tr('confirm.convertInPlaceTitle'),
      message: tr('confirm.replaceWithMp3Message', {
        count,
        quality: mp3QualityLabel(settings?.mp3Quality ?? '320'),
      }),
      confirmLabel: tr('confirm.convertInPlaceConfirm'),
      destructive: true,
      onConfirm: () => onConfirm(),
    }
  }

  // Overwrite mode rewrites each source in place (the original is unlinked, not
  // trashed), so a batch run asks once before touching N files. The editor carries
  // the same warning per track. A library track converted in its own folder retires its
  // original to the backups, so it asks nothing unless "Never" keeps none and the new file
  // is an MP3 (replacesWithMp3).
  function askConvertAll(
    targets: TrackItem[],
    format?: FormatSetting,
    normalize?: NormalizeConfig,
    picked?: Destination,
    declick?: DeclickConfig,
    again = false,
    onStarted?: () => void,
  ): void {
    const loose = holdsLooseTrack(targets)
    const destination = runDestination(loose, picked)
    const pick: RunPick = {
      format,
      destination,
      normalize,
      declick,
      keepMp3: batchKeepMp3(
        format,
        settings?.outputFormat ?? 'aiff',
        settings?.keepMp3Sources ?? false,
      ),
      loose,
    }
    // The editor's one-shot destination pick decides whether this run rewrites
    // sources; only without one does the live setting. An override away from
    // overwrite needs no confirmation (the run only writes new files), and one
    // back onto it must still ask. A library track has no Edit the original, so only a loose
    // track of the run can be the one it rewrites.
    const overwriting =
      pick.loose && (destination ? destination === 'overwrite' : settings?.overwriteOriginal)
    const count = eligibleForBatch(
      targets,
      requiredFieldsOf(settings),
      settings?.customFields,
      again,
    ).length
    const replacing = targets.filter((t) => replacesWithMp3(t, pick, settings))
    if (replacing.length > 0) {
      openConfirm(replaceWithMp3Confirm(replacing.length, () => decideLossy(true)))
      return
    }
    decideLossy(false)

    // A lossy re-encode in place is checked even when overwriting is off: a track kept in
    // its own MP3 format and rewritten where it is is the one case where a non-overwrite
    // run still rewrites the original.
    function decideLossy(lossyReplaceConfirmed: boolean): void {
      decideLossyReencode(
        (t, lossyM4a) => risksLossyReencode(t, pick, settings, lossyM4a),
        targets,
        (lossyReencode) => confirmConvertAll(lossyReencode, lossyReplaceConfirmed),
      )
    }

    function confirmConvertAll(lossyReencode: boolean, lossyReplaceConfirmed: boolean): void {
      const run = (): void => {
        onStarted?.()
        if (lossyReplaceConfirmed)
          void processAll(targets, format, normalize, destination, declick, again, true)
        else void processAll(targets, format, normalize, destination, declick, again)
      }
      if (
        (!overwriting && !lossyReencode) ||
        settings?.[SILENCE_KEY[lossyReencode ? 'lossy' : 'overwrite']]
      ) {
        run()
        return
      }
      // The lossy-reencode wording explains the quality-loss reason and wins whenever it
      // applies, overwrite or not — a plain "originals are replaced" dialog would leave
      // out exactly the risk (a generational MP3 re-encode) the user needs to weigh.
      openConfirm(
        lossyReencode
          ? {
              title: tr('confirm.convertLossyReencodeTitle'),
              message: tr(lossyReencodeMessageKey(settings), { count }),
              confirmLabel: tr('confirm.convertLossyReencodeConfirm'),
              destructive: true,
              dontAskAgainLabel: tr('confirm.dontAskAgain'),
              onConfirm: (dontAskAgain) => {
                consentTo('lossy', dontAskAgain)
                run()
              },
            }
          : {
              title: tr('confirm.convertInPlaceTitle'),
              message: tr(inPlaceMessageKey(settings), { count }),
              confirmLabel: tr('confirm.convertInPlaceConfirm'),
              destructive: true,
              dontAskAgainLabel: tr('confirm.dontAskAgain'),
              onConfirm: (dontAskAgain) => {
                consentTo('overwrite', dontAskAgain)
                run()
              },
            },
      )
    }
  }

  // A single in-place convert unlinks its source just as a batch does, so it asks the
  // same question before firing. Reused by every entry point to single conversion (the
  // editor button and the process-current command) via the run callback, which carries
  // the donate nudge and re-encode the batch path doesn't. The yes to an MP3 replacing a
  // library track reaches the run as its argument, for the job to carry.
  function askConvertOne(
    run: (lossyReplaceConfirmed?: boolean) => void,
    opts: {
      destination?: Destination
      track?: TrackItem
      format?: FormatSetting
      normalize?: NormalizeConfig
      declick?: DeclickConfig
    } = {},
  ): void {
    const track = opts.track
    const pick: RunPick = {
      format: opts.format,
      destination: opts.destination,
      normalize: opts.normalize,
      declick: opts.declick,
      keepMp3: false,
      loose: false,
    }
    // A library track has no Edit the original, so that question is never its.
    const overwriting =
      !(track && isLibraryRow(track)) &&
      (opts.destination ? opts.destination === 'overwrite' : settings?.overwriteOriginal)
    if (!track) {
      confirmConvertOne(false, false)
      return
    }
    if (replacesWithMp3(track, pick, settings)) {
      openConfirm(replaceWithMp3Confirm(1, () => decideLossy(true)))
      return
    }
    decideLossy(false)

    function decideLossy(lossyReplaceConfirmed: boolean): void {
      decideLossyReencode(
        (t, lossyM4a) => risksLossyReencode(t, pick, settings, lossyM4a),
        [track as TrackItem],
        (lossyReencode) => confirmConvertOne(lossyReencode, lossyReplaceConfirmed),
      )
    }

    function confirmConvertOne(lossyReencode: boolean, lossyReplaceConfirmed: boolean): void {
      const go = (): void => run(lossyReplaceConfirmed || undefined)
      const kind = lossyReencode ? 'lossy' : 'overwrite'
      if (
        (!overwriting && !lossyReencode) ||
        consented.current.has(kind) ||
        settings?.[SILENCE_KEY[kind]]
      ) {
        go()
        return
      }
      const consent = (dontAskAgain?: boolean): void => {
        consentTo(kind, dontAskAgain)
        go()
      }
      openConfirm(
        lossyReencode
          ? {
              title: tr('confirm.convertLossyReencodeTitle'),
              message: tr(lossyReencodeMessageKey(settings), { count: 1 }),
              confirmLabel: tr('confirm.convertLossyReencodeConfirm'),
              destructive: true,
              dontAskAgainLabel: tr('confirm.dontAskAgain'),
              onConfirm: consent,
            }
          : {
              title: tr('confirm.convertInPlaceTitle'),
              message: tr(inPlaceMessageKey(settings), { count: 1 }),
              confirmLabel: tr('confirm.convertInPlaceConfirm'),
              destructive: true,
              dontAskAgainLabel: tr('confirm.dontAskAgain'),
              onConfirm: consent,
            },
      )
    }
  }

  return {
    askTrash,
    askCleanUp,
    askFillAll,
    askConvertAll,
    askConvertOne,
  }
}
