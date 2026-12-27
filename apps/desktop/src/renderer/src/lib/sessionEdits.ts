import { withLegacy } from '../../../shared/sessionLegacy'
import type { SessionBaked, SessionData, SessionEdit } from '../../../shared/types'
import type { TrackItem } from '../types'
import { trackSignature } from './dirty'
import { coverOfRelease } from './readMerge'
import { mergedOrigin } from './trackPrograms'

// The editable state worth surviving a crash: everything the user can change in the
// editor before converting, keyed by the source path (track ids are minted fresh
// every import). Display URLs that die with the renderer (blob:) or re-derive from
// the file itself (the embedded-art data: thumb) stay out — a blob-covered track
// keeps its coverPath and main mints a fresh preview at load.
//
// Only tracks whose state diverges from what some file already carries are included,
// plus those with a loudness or click-repair dial of their own (kept out of the disk
// signature so turning one never flips a converted track stale): a clean track restores
// identically from the file itself, and the map being empty is how the reopen offer
// knows expiring costs nothing (with staged edits it waits for an explicit answer
// instead).
export function sessionEdits(tracks: TrackItem[]): Record<string, SessionEdit> {
  return Object.fromEntries(
    tracks
      .filter((t) => hasStagedEdits(t) || t.normalize !== undefined || t.declick !== undefined)
      .map((t) => [t.inputPath, sessionEdit(t)]),
  )
}

// What the files carry, edited or not: a file already rewritten reopens as if just dropped, and
// the Settings loudness or repair would run on it again. Apart from the edits, which would bring
// back an unedited row's old tags over newer ones. A row with a cut goes too, for its length.
export function sessionBaked(tracks: TrackItem[]): Record<string, SessionBaked> {
  return Object.fromEntries(
    tracks
      .filter((t) => t.inputBaked || t.trim)
      .map((t) => [
        t.inputPath,
        { dials: t.inputBaked ?? {}, duration: t.lengthUnread ? undefined : t.duration },
      ]),
  )
}

// Whether the track's live state has diverged from what the file on disk carries —
// the edits a crash (or a removal) would cost. Exported because the same question
// decides whether discarding a row is worth confirming.
export function hasStagedEdits(track: TrackItem): boolean {
  return track.diskSignature !== undefined && trackSignature(track) !== track.diskSignature
}

// A cover picked from a file shows through the preview main sends once for all its tracks.
export function withCoverPreviews({ edits, coverPreviews }: SessionData): SessionData['edits'] {
  if (!coverPreviews) return edits
  return Object.fromEntries(
    Object.entries(edits).map(([path, edit]) => {
      const preview = edit.coverPath && !edit.coverUrl && coverPreviews[edit.coverPath]
      return [path, preview ? { ...edit, coverUrl: preview } : edit]
    }),
  )
}

function sessionEdit(track: TrackItem): SessionEdit {
  const edit: SessionEdit = { meta: track.meta }
  if (track.outputName) edit.outputName = track.outputName
  if (track.coverUrl?.startsWith('http')) edit.coverUrl = track.coverUrl
  if (track.coverPath) edit.coverPath = track.coverPath
  // What the track's library copy is, and that it came from a playlist. Both are read
  // back at reopen: without the first the convert button offers to ADD a track that is
  // already in the library (a second copy of the same song), and without the second the
  // conversion stops honouring the source's own format.
  if (track.musicPersistentId) edit.musicPersistentId = track.musicPersistentId
  if (track.fromAppleMusic) edit.fromAppleMusic = true
  Object.assign(edit, mergedOrigin({}, track))
  if (track.coverRemoved) edit.coverRemoved = true
  if (track.coverPicked) edit.coverPicked = true
  if (track.releasedUnread && coverOfRelease(track)) edit.releasedUnread = true
  if (track.copyFilled) edit.copyFilled = true
  if (track.copyPlaylistsFilled?.length) edit.copyPlaylistsFilled = track.copyPlaylistsFilled
  if (track.metaCleared) edit.metaCleared = true
  if (track.foreignRemoved?.length) edit.foreignRemoved = track.foreignRemoved
  if (track.matched) edit.matched = true
  if (track.autoMatched) edit.autoMatched = true
  if (track.handEdited) edit.handEdited = true
  if (track.matchConfidence !== undefined) edit.matchConfidence = track.matchConfidence
  if (track.matchProvider) edit.matchProvider = track.matchProvider
  if (track.appliedRelease) edit.appliedRelease = track.appliedRelease
  if (track.trim) edit.trim = track.trim
  if (track.normalize) edit.normalize = track.normalize
  if (track.declick) edit.declick = track.declick
  return withLegacy(edit)
}
