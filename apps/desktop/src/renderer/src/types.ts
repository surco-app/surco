import type { DjProgram } from '../../shared/djProgram'
import type { TrackOrigin } from '../../shared/trackOrigin'
import type {
  AppliedRelease,
  BakedDials,
  DeclickConfig,
  ForeignTag,
  LibraryHold,
  MusicOp,
  MusicReviewField,
  NormalizeConfig,
  OutputFormat,
  PlaylistLibrary,
  ProcessStage,
  Release,
  ReleaseTrack,
  ReviewRawFields,
  ReviewWriteField,
  SearchProviderId,
  SearchResult,
  SilentEnds,
  SourcePreview,
  SpectrumVerdict,
  TrackMetadata,
  TrimRange,
} from '../../shared/types'
import type { Verification } from '../../shared/verification'
import type { TrackOutcome } from './lib/trackOutcomes'

// raw is the file's spelling, before the row's value the clean-up replaced, to what it staged.
export interface FieldCleanup {
  raw: string
  before: string
  to: string
  undone?: boolean
}

export type TrackStatus = 'idle' | 'processing' | 'done' | 'error'

// Metadata copied from one track's context menu, to stamp onto another — the tags
// plus the cover the source row was showing, so a paste dresses the target whole.
export interface CopiedTags {
  meta: TrackMetadata
  coverUrl?: string
  coverPath?: string
}

export interface TrackItem extends TrackOrigin {
  id: string
  inputPath: string
  fileName: string
  query: string
  // The query is one the user typed and committed in the search box, not the one the app
  // built from the tags or file name: a typed search that names another song searches
  // without the file's tags (see searchHintsFor).
  queryTyped?: boolean
  meta: TrackMetadata
  // The name shown in the track list. Frozen to the title (or file name) the file
  // had when it was imported and never changed afterward, so the list stays a stable
  // reference — editing metadata in the form on the right never renames the row.
  listLabel: string
  // True from the moment the file lands until its tags, duration and cover are read.
  // The row renders straight away (parsed from the file name) with a placeholder for
  // these fields, so a slow cloud/network drop shows progress instead of an empty list.
  loadingMeta?: boolean
  // Set when the metadata read failed outright (corrupt file, dropped mount): the row
  // shows only its file-name parse, and the warning mark tells that apart from a file
  // that genuinely carries no tags. Cleared by rebuilding the row (start over).
  metaReadFailed?: boolean
  // The failed read found no file at the path: moved or deleted since the row was listed.
  metaFileMissing?: boolean
  // The system refused the failed read: the file is there, and nothing says it is damaged.
  metaDenied?: boolean
  metaPartial?: boolean
  // The full read that brings a partial row its artwork failed: the editor stops waiting for it.
  artUnreadable?: boolean
  // Set when the quality sweep could not measure this file (ffmpeg refused it, the
  // mount went away mid-run). The sweep used to report only how many failed, which
  // named none of them: with six hundred rows, "12 could not be analyzed" left the
  // user no way to find or retry those twelve. Cleared by a later successful pass.
  analyzeFailed?: boolean
  // Total length in seconds, probed when the file is added. Undefined when the
  // probe failed or has not run yet, so the row simply omits the time.
  duration?: number
  // MetaRead.durationWithTags of the same read.
  durationWithTags?: number
  // The row moved to another file and `duration` was worked out from the one it had: shown, but
  // compared with nothing and not saved until the file is read.
  lengthUnread?: true
  sourcePreview?: SourcePreview
  // The program that reading is of: a track several programs list shows the last one opened.
  previewOf?: DjProgram
  inFiles?: boolean
  coverUrl?: string
  coverPath?: string
  // The artwork embedded in the file itself, captured once when the file is added
  // and never overwritten by a release match. The cover picker offers it as a
  // choice distinct from the release's images; a file with no embedded art has
  // none, so it contributes no slot. Undefined when the file carries no cover.
  embeddedCover?: string
  // Original pixel size of the file's embedded art, probed at import. The stored
  // embeddedCover/coverUrl is a display thumbnail, so the real size travels
  // separately for the low-res checks and the editor's size pill.
  embeddedCoverDims?: { w: number; h: number }
  // Set when the user clears the artwork, so the conversion strips the embedded
  // cover instead of preserving it. Cleared again the moment a new cover is set.
  coverRemoved?: boolean
  // Set when the DJ chooses the artwork by hand (the picker, a drop, a paste, a release they
  // picked), so a library copy found later never puts its own picture over that choice.
  coverPicked?: boolean
  // A cover staged before anything told what art the file carries: if a release brought it, the
  // file's own goes back over it once read.
  releasedUnread?: boolean
  // Set when the user clears ALL metadata, so the conversion also wipes the rating
  // that a normal convert preserves-on-empty (the cover rides coverRemoved above).
  // Cleared the moment any field is edited again, so a retag doesn't keep wiping.
  metaCleared?: boolean
  // Los tags de terceros que el fichero lleva y la app no gestiona, leídos al importar.
  // El inspector de metadatos avanzados los muestra. Solo lectura en fase 1.
  foreignTags?: ForeignTag[]
  // Los nombres de tags foráneos que el usuario ha marcado para borrar en el inspector.
  // Se aplican al exportar (siempre, haya o no clearExtras). Vacío = no se borra ninguno.
  foreignRemoved?: string[]
  // The spectrogram/cutoff verdict, not stored on the canonical track but merged in
  // from the React Query cache at the App boundary so the quality triage and the list
  // can read each track's verdict. Undefined until its analysis lands in the cache.
  spectrum?: SpectrumVerdict
  // The retouch facts the attention filters read, merged from the shared waveform
  // cache exactly like `spectrum`: silence = the detection suggests a cut this track
  // hasn't staged; clipping = the decoder's true-clipping flags fired. Undefined
  // until some consumer (player, editor strip, analyze sweep) decodes the wave.
  audioIssues?: { silence: boolean; clipping: boolean }
  // How long the silence behind that fact lasts at each end, gone with it once a cut is staged.
  silentEnds?: SilentEnds
  lufs?: number
  // True while this track's spectrum analysis is in flight (hover prefetch, editor
  // open or the toolbar sweep), merged in from the React Query fetch status like
  // spectrum above, so the row can show a placeholder instead of an empty slot.
  analyzing?: boolean
  // Set when a Discogs match was applied automatically (auto-match on import or the
  // toolbar sweep) rather than by the user clicking a suggestion, so the row can flag
  // it and the list can filter for the auto-filled tracks to spot-check them.
  autoMatched?: boolean
  // A release has been applied to this track — by hand (from any provider) or by the
  // sweep — so the auto-match sweep won't re-probe and overwrite it. Discogs picks are
  // also guarded by meta.discogsReleaseId; this covers providers that write no such id
  // (Bandcamp). Cleared when the track's metadata is cleared.
  matched?: boolean
  // The user changed this track's tags themselves (a field, a bulk edit, a paste, a Tag
  // button), so no auto-match may overwrite them: the sweep, the toolbar button and the
  // editor's self-applying match all skip it. Only a deliberate pick still applies a
  // release, and a clear lifts it so the retyped track goes back to the sweep.
  handEdited?: boolean
  // A plausible but unconfirmed auto-match the sweep found ('review' tier): its metadata is
  // NOT applied — the row is flagged so the user can confirm it in the editor — and the sweep
  // won't re-probe it. Cleared when the track's metadata is cleared so a retag re-probes.
  matchReview?: boolean
  // The release/track behind a 'review' suggestion, kept so the user can accept it in one
  // action (a shortcut or a click) without the editor re-probing Discogs. Set alongside
  // matchReview; cleared when the suggestion is accepted or the metadata is cleared.
  reviewMatch?: { release: Release; track: ReleaseTrack; result: SearchResult }
  // The confidence (0–1) of the auto-match applied (autoMatched) or suggested (matchReview),
  // so the row can surface how strong the match was. Undefined for hand-picked matches.
  matchConfidence?: number
  // Which catalog the applied release came from (sweep, accepted review or a manual
  // apply), so the list can filter matches by source. Cleared with `matched` when the
  // metadata is cleared.
  matchProvider?: SearchProviderId
  // What the last applied release wrote over the track's own values, so the next release
  // applied takes back what nobody touched since (see buildReleaseMeta).
  appliedRelease?: AppliedRelease
  // Whether another loaded row shares this track's folded artist+title — the same song
  // as two files. Merged in at the App boundary (like spectrum/inLibrary) from a
  // whole-list scan, so the duplicates filter is a plain per-track predicate.
  duplicate?: boolean
  // Whether this track's tags were found in the destination's library (Apple Music or
  // Engine DJ, whichever the conversion destination points at), merged in at the App
  // boundary from the session library snapshot (like spectrum) so the list can filter
  // "already owned" vs "missing". Undefined until the snapshot loads, with no library
  // destination, or before any candidate is filled — those rows sit in neither bucket.
  inLibrary?: boolean
  // A persisted "owned" verdict the raw tags alone couldn't reach: the editor and the
  // auto-match sweep both re-check the library against the confident Discogs match's
  // canonical title/artist, and when that matches they pin it here. The list merge ORs
  // this into inLibrary so the filter agrees with the editor's badge — otherwise a
  // file whose messy filename doesn't key-match the library would keep reading not-owned
  // in the list even after the editor flipped it to owned. Set once, never cleared back
  // to false (a clear-meta drops it so a retag re-resolves).
  inLibraryResolved?: boolean
  outputName?: string
  // The silence trim staged in the editor (the seconds the user confirmed on the
  // waveform). On the track — not an editor dial — so it rides trackSignature:
  // editing it flips a done track stale and gets it saved into session.json.
  trim?: TrimRange
  // The normalization dialled for THIS track. Absent means the track has never been
  // touched and the editor seeds it from the Settings default, so configuring loudness
  // globally still governs freshly imported tracks.
  normalize?: NormalizeConfig
  // The click repair dialled for THIS track, same contract as normalize above: a dusty
  // rip keeps the level it was given instead of being re-seeded from the global default
  // every time the editor remounts on the way back to it.
  declick?: DeclickConfig
  status: TrackStatus
  stage?: ProcessStage
  // The format this track is being / was last converted to, captured when the
  // run starts so the progress label reflects the user's pick rather than the
  // Settings default.
  format?: OutputFormat
  outputPath?: string
  // The identity of the file this track wrote at outputPath (ProcessResult.outputIdentity).
  outputIdentity?: string
  movedFrom?: string[]
  // Snapshot of the editor (via trackSignature) taken when the track last
  // finished, so later edits flip it "stale" and bring back the convert button.
  processedSignature?: string
  // The normalization the last export actually applied, so dialing a different
  // target afterwards flips the track "stale" exactly like a metadata edit —
  // re-normalizing must not require touching a tag to earn the Update button.
  processedNormalize?: NormalizeConfig
  // The click repair the last export actually applied, same staleness contract
  // as processedNormalize.
  processedDeclick?: DeclickConfig
  // What the file at inputPath already carries, set when the row starts reading a file an
  // export wrote. processedNormalize and processedDeclick describe the last output instead,
  // which may be a copy elsewhere.
  inputBaked?: BakedDials
  // The same for the file at outputPath, which the row reads once its original is gone.
  outputBaked?: BakedDials
  // The loudness asked of this file that could not be measured, so no batch tries it again.
  normalizeUnmeasured?: NormalizeConfig
  // Snapshot (via trackSignature) of the state some file already carries: stamped
  // from the pure file read when the import lands and re-stamped when a conversion
  // writes the tags out. The live state diverging from it means the user has staged
  // work that exists nowhere on disk — exactly what the session store must persist
  // and what makes the reopen offer refuse to expire on its own.
  diskSignature?: string
  // The whole release date the file carries (MetaRead.fileDate), re-stamped when a conversion
  // writes the year out, so the Year box follows the full release date setting when it changes.
  fileDate?: string
  // The review fields as the file spells them where that differs from the trimmed read,
  // valid only while diskSignature still equals `signature` (the read it came from).
  reviewRaw?: { signature: string; fields: ReviewRawFields }
  notInFile?: { signature: string; fields: ReviewWriteField[] }
  fillSignature?: string
  // What the load-time clean-up staged per field, so the row, the counter and the editor can
  // show it and undo it. Dropped once an export writes the values out.
  cleaned?: Partial<Record<MusicReviewField, FieldCleanup>>
  error?: string
  errorDetail?: string
  skipReason?: string
  // Tracks a manual "add to Apple Music" run, independent of status so the track
  // stays 'done' while it adds. 'error' carries the reason in musicError.
  musicStatus?: 'adding' | 'added' | 'error'
  musicError?: string
  // What the last Music step did to the library, so the done line names it.
  musicOp?: MusicOp
  // The last export rewrote only the tags, so the done line does not call it a conversion.
  exportedTagsOnly?: boolean
  // The persistent ID of this track's Apple Music library copy, returned by the
  // add. Later syncs update (and reveals select) that exact copy — without it a
  // re-add after editing would duplicate the song in the library.
  musicPersistentId?: string
  // Loaded from an Apple Music playlist rather than dropped as a loose file. It marks a
  // track that belongs to a collection the user has already organised, so Surco respects
  // what is there: the format stays the source's unless the user picks another by hand
  // (see resolveJobFormat), the same way the file's own tags win over what Music holds.
  // Distinct from musicPersistentId, which a track also earns by being ADDED to Music.
  fromAppleMusic?: boolean
  // Music already filled the gaps the file left, once, when the editor first showed the
  // track (see useAppleMusicFill). An empty field after that is the DJ's own choice.
  appleMusicFilled?: boolean
  copyFilled?: boolean
  // The programs whose copy, another version of the track, already staged its playlists
  // here (see useVersionCopyPlaylists). An empty field after that is the DJ's own choice.
  copyPlaylistsFilled?: PlaylistLibrary[]
  // The file on disk that a replacement supersedes, resolved from the library copy this
  // track would replace. Stamped alongside musicPersistentId just before the convert runs:
  // rekordbox indexes that path, and the file being converted may live anywhere.
  replacesPath?: string
  // The name Music showed for that copy, which retiring it is verified against.
  replacesLabel?: string
  // Set once a conversion carried that replacement out. replacesPath stays, as the file the
  // replacement superseded, but the next job must not send it: Music already holds the new
  // copy, and replacing again from a retired file no library indexes left a third copy.
  replaceDone?: true
  // Set when a conversion registered this track in the Engine DJ library — the Engine
  // counterpart of musicPersistentId's "Surco itself added it, owned by definition",
  // so the row reads in-library before the Engine snapshot refreshes.
  engineDjAdded?: boolean
  // Set once the user trashes the source file after a real conversion, so the clean-up
  // offer stops listing it — the converted output and this row stay.
  originalTrashed?: boolean
  // Set once the user trashes the copy this conversion SUPERSEDED (replacesPath), so the
  // offer retires rather than asking twice about a file that is already gone. Distinct
  // from originalTrashed: that one is the track's own source, this one is the old library
  // copy the replacement retired.
  supersededTrashed?: boolean
  // Set when the automatic retirement left that copy in place, because a DJ library still
  // uses it or it could not be moved: the manual offer then takes over.
  supersededKept?: boolean
  verification?: Verification
  // The file a conversion to another format superseded when it replaced the track's Apple
  // Music entry. Kept apart from replacesPath, which the next job sends: a later re-sync
  // must not replace the entry again from a file no library indexes any more.
  supersededPath?: string
  // Whether main read on disk that a program or Music uses this file (library:holds), asked for
  // rows with no provenance of their own. Undefined until main answers.
  held?: LibraryHold
  // The last conversion was not marked as a library one, yet main found a library using the
  // file, so it was updated where it is ('listed', or 'unverified' when a library could not be
  // read). Cleared by the next one. Converted to another format it is a copy, kept nowhere.
  keptInPlace?: 'listed' | 'unverified'
  // The name the last export asked for when a program that cannot follow a rename kept the
  // file under its own. While the pattern still gives it, the row counts it as the name it has,
  // or every press would rewrite the file and read each library for the same refusal.
  nameHeld?: string
  // Set when a replacement had to keep the old Apple Music entry, which still plays the
  // superseded file. Cleared by the next export.
  oldMusicCopyKept?: 'mismatch' | 'error' | 'carry'
  // What there is to tell of the last conversion and of its files since. The next one clears it,
  // and it is not saved with the session: it speaks of this one.
  outcomes?: TrackOutcome[]
}
