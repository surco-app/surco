import type { Release, ReleaseTrack } from '../../../shared/types'
import { formatTime, parseDuration } from './duration'

// Catalogs write 0:00 for a length nobody typed in.
export function knownLengths(tracks: ReleaseTrack[]): number[] {
  return tracks.map((track) => parseDuration(track.duration) ?? 0).filter((length) => length > 0)
}

export const sum = (lengths: number[]): number =>
  lengths.reduce((total, length) => total + length, 0)

// A1a, A1.a and A2.1 are parts of a groove. The number after the dot is one only behind a
// side letter: 1.1 and CD1.1 are the first track of a disc.
const LETTER_PART = /(\d)\.?[a-z]$/i
// 1A and 1B are the two sides of a numbered disc; the parts of its track 1 are 1a and 1b.
const DISC_SIDE = /^\d+[A-Z]$/
const NUMBER_PART = /((?:^|-)([a-z])\2?\d+)\.\d+$/i

// An index row's tracks take its place. A1a and A1b under one are parts of a single groove,
// with no silence to cut them apart.
function tracksOf(row: ReleaseTrack): ReleaseTrack[] {
  // A heading among them is not on the record.
  const inner = row.sub_tracks?.filter((track) => track.position)
  if (!inner?.length) return [row]
  const grooves = new Map<string, ReleaseTrack[]>()
  for (const track of inner) {
    const position = DISC_SIDE.test(track.position)
      ? track.position
      : track.position.replace(LETTER_PART, '$1').replace(NUMBER_PART, '$1')
    grooves.set(position, [...(grooves.get(position) ?? []), track])
  }
  return [...grooves].flatMap(([position, parts]): ReleaseTrack[] => {
    if (parts.every((part) => part.position === position)) {
      return parts.map((part) => ({
        ...part,
        artists: part.artists?.length ? part.artists : row.artists,
        extraartists: part.extraartists?.length ? part.extraartists : row.extraartists,
      }))
    }
    const lengths = knownLengths(parts)
    const summed = lengths.length === parts.length ? formatTime(sum(lengths)) : undefined
    // The row's length covers everything under it, so it is one groove's only when alone.
    const own = grooves.size === 1 && parseDuration(row.duration) ? row.duration : undefined
    return [{ ...row, position, duration: own ?? summed, sub_tracks: undefined }]
  })
}

// Discogs files a suite or a medley as a row without position that holds the real tracks. Read
// here, on every load, so a release already in the lookup cache opens like a fresh one.
export function openIndexRows(release: Release): Release {
  if (!release.tracklist.some((row) => row.sub_tracks)) return release
  return { ...release, tracklist: release.tracklist.flatMap(tracksOf) }
}
