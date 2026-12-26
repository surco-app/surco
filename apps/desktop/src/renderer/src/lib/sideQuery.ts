import { cleanQuery } from '../../../shared/searchClean'
import type { TrackItem } from '../types'
import { parseFileName } from './filename'

// Only at the end of a name: "Cara a cara" and "Face 2 Face" are titles.
const WHICH_SIDE = /(?:^|[\s\-–_([])(?:side|cara|face|lato|lado|seite)\s+[a-h\d]\s*[)\]]?\s*$/i

// What to look for to find the release a recorded side belongs to. No catalog lists a release
// by its side, and the name of a recording often ends in it.
export function sideQuery({ inputPath, meta }: Pick<TrackItem, 'inputPath' | 'meta'>): string {
  const named = parseFileName(inputPath)
  const artist = meta.artist || named.artist
  const title = meta.album || meta.title || named.title
  return cleanQuery(
    [artist, title]
      .map((part) => part.replace(WHICH_SIDE, ''))
      .filter(Boolean)
      .join(' '),
  )
}
