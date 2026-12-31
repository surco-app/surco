import type { TrackItem } from '../types'

// Why a row's file could not be read, as the DJ would put it right: find the file, get
// permission for it, or replace a damaged one. Undefined for a row that was read.
export function unreadFileKey(
  t: Pick<TrackItem, 'metaReadFailed' | 'metaFileMissing' | 'metaDenied'> | undefined,
): 'fileMissing' | 'fileDenied' | 'sourceTagsUnread' | undefined {
  if (t?.metaFileMissing) return 'fileMissing'
  if (t?.metaDenied) return 'fileDenied'
  return t?.metaReadFailed ? 'sourceTagsUnread' : undefined
}
