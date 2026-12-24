import { LIBRARY_PROGRAMS } from '../../../shared/djProgram'
import type { TrackOrigin } from '../../../shared/trackOrigin'
import type { MetaTextKey, TrackMetadata } from '../../../shared/types'
import type { TrackItem } from '../types'
import { isLowResCover } from './quality'
import { mergedOrigin } from './trackPrograms'

// A slow metadata read (cloud/network folder) can resolve after the user has already
// typed into the freshly dropped row. The read fills the form, but any field whose live
// value differs from the import-time parse was touched by the user meanwhile — and the
// user's value wins over the file's.
export function mergeReadMeta(
  imported: TrackMetadata,
  live: TrackMetadata,
  read: TrackMetadata,
): TrackMetadata {
  const merged: TrackMetadata = { ...read }
  for (const key of Object.keys(live) as MetaTextKey[]) {
    if (live[key] !== imported[key]) copyField(merged, live, key)
  }
  return merged
}

function copyField<K extends MetaTextKey>(into: TrackMetadata, from: TrackMetadata, key: K): void {
  into[key] = from[key]
}

const DJ_FIELDS: ReadonlySet<string> = new Set<keyof TrackItem>([
  'outputName',
  'trim',
  'normalize',
  'declick',
  'metaCleared',
  'foreignRemoved',
  'handEdited',
])

const MATCH_FIELDS: ReadonlySet<string> = new Set<keyof TrackItem>([
  'matched',
  'autoMatched',
  'matchConfidence',
  'matchProvider',
  'appliedRelease',
])

// The session's saved edit goes over the file, but not over what was done to the row while it
// was read: that is newer than both. A match made or cleared meanwhile takes the place of the
// whole saved one, hand edits included: field by field, the two mixed. A confidence alone is no
// match: the sweep writes it with the ones it leaves for the DJ to review, which go when the
// saved row was matched or typed on, as the sweep leaves such a row alone once loaded.
export function restoredUnder(
  imported: TrackItem,
  live: TrackItem,
  restored: Partial<TrackItem>,
): Partial<TrackItem> {
  const touched = (field: string): boolean =>
    live[field as keyof TrackItem] !== imported[field as keyof TrackItem]
  const rematched =
    touched('metaCleared') ||
    [...MATCH_FIELDS].some((field) => field !== 'matchConfidence' && touched(field))
  const under: Partial<TrackItem> = Object.fromEntries(
    Object.entries(restored).filter(([field]) => {
      if (rematched && (field === 'handEdited' || MATCH_FIELDS.has(field))) return false
      return !DJ_FIELDS.has(field) || !touched(field)
    }),
  )
  const settled = restored.matched || restored.autoMatched || restored.handEdited
  if (rematched || !settled) return under
  const { matchConfidence } = restored
  return { ...under, matchReview: false, reviewMatch: undefined, matchConfidence }
}

// The same for the playlists, except the ones Surco lent from another version of the track.
export function originUnder(imported: TrackItem, live: TrackItem, saved: TrackOrigin): TrackOrigin {
  const picked = LIBRARY_PROGRAMS.filter(
    (program) =>
      live.playlists?.[program] !== imported.playlists?.[program] &&
      !live.copyPlaylistsFilled?.includes(program),
  )
  return mergedOrigin(mergedOrigin(live, saved), {
    playlists: Object.fromEntries(picked.map((program) => [program, live.playlists?.[program]])),
  })
}

// Whether the cover the row shows is the one its release brought.
export function coverOfRelease({ coverUrl, coverPath, appliedRelease }: TrackItem): boolean {
  const wrote = appliedRelease?.cover?.wrote
  return !!wrote && coverUrl === wrote.url && coverPath === wrote.path
}

// The art of a file with no picture is Apple Music's, which comes from a file of its own.
type FileArt = Pick<TrackItem, 'embeddedCover' | 'embeddedCoverDims' | 'coverPath'>

// Whether the file's art goes back over the cover a release brought: the editor leaves the art
// of a row already read where it is, except a small one when Settings replaces those (see
// selectTrack).
export function artOverRelease(art: FileArt, live: TrackItem, replaceLowRes: boolean): boolean {
  if (!coverOfRelease(live)) return false
  const { embeddedCover, embeddedCoverDims: dims } = art
  return !!embeddedCover && !(replaceLowRes && !!dims && isLowResCover(dims.w, dims.h))
}

// The cover the DJ picked or took off, which no read replaces. A pick the file already carries
// is the file's art, and follows it. So does the one of a release clicked before the file was
// read, which looked to have no art; the row remembers it while the art stays unknown, and the
// saved session too. Over any other cover saved last session the release's stands: that one was
// not the file's.
export function coverOver(
  art: FileArt,
  live: TrackItem,
  read: { known: boolean; restored: Partial<TrackItem>; replaceLowRes: boolean },
): Partial<TrackItem> {
  const { restored } = read
  const ownCover = live.coverRemoved || (live.coverPicked && live.coverUrl !== live.embeddedCover)
  const row = restored.releasedUnread && !ownCover ? { ...live, ...restored } : live
  const { coverUrl, coverPath, coverRemoved, coverPicked, embeddedCover } = row
  const savedCover =
    !restored.releasedUnread && !!(restored.coverUrl || restored.coverPath || restored.coverRemoved)
  const releasedUnread = !coverRemoved && (row.releasedUnread || (!!row.loadingMeta && !savedCover))
  if (releasedUnread && artOverRelease(art, row, read.replaceLowRes))
    return {
      coverUrl: art.embeddedCover,
      coverPath: art.coverPath,
      coverPicked: undefined,
      releasedUnread: undefined,
    }
  if (!coverRemoved && !(coverPicked && coverUrl !== embeddedCover)) return {}
  return {
    coverUrl,
    coverPath,
    coverRemoved,
    coverPicked,
    releasedUnread: (releasedUnread && !read.known) || undefined,
  }
}

// "Clear all" on a row whose file was still unread empties what the file turns out to hold,
// which the clear could not name.
export function clearedUnread(
  live: TrackItem,
  foreignTags: TrackItem['foreignTags'] = [],
): Partial<TrackItem> {
  if (!live.loadingMeta || !live.metaCleared) return {}
  return { meta: live.meta, foreignRemoved: foreignTags.map((tag) => tag.name) }
}
