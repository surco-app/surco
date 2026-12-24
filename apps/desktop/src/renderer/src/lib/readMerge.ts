import { LIBRARY_PROGRAMS } from '../../../shared/djProgram'
import type { TrackOrigin } from '../../../shared/trackOrigin'
import type { MetaTextKey, TrackMetadata } from '../../../shared/types'
import type { TrackItem } from '../types'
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
  'matched',
  'autoMatched',
  'matchConfidence',
  'matchProvider',
  'appliedRelease',
])

// The session's saved edit goes over the file, but not over what was done to the row while it
// was read: that is newer than both.
export function restoredUnder(
  imported: TrackItem,
  live: TrackItem,
  restored: Partial<TrackItem>,
): Partial<TrackItem> {
  return Object.fromEntries(
    Object.entries(restored).filter(([field]) => {
      const key = field as keyof TrackItem
      return !DJ_FIELDS.has(key) || live[key] === imported[key]
    }),
  )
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

// The cover the DJ picked or took off, which no read replaces. A pick the file already carries
// is the file's art, and follows it.
export function ownCover(live: TrackItem): Partial<TrackItem> {
  const { coverUrl, coverPath, coverRemoved, coverPicked, embeddedCover } = live
  if (!coverRemoved && !(coverPicked && coverUrl !== embeddedCover)) return {}
  return { coverUrl, coverPath, coverRemoved, coverPicked }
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
