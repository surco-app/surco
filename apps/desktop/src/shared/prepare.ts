import type { DjProgram } from './djProgram'

export const PREPARE_ID = 'surco:prepare'

export interface PreparedTrack {
  contentId?: string
  path: string
}

// at: where it stood before being taken out, so that Undo can put it back there
export interface PlacedTrack extends PreparedTrack {
  at: number
}

export type PreparedLists = Partial<Record<DjProgram, PreparedTrack[]>>

export function isPreparedTrack(v: unknown): v is PreparedTrack {
  if (typeof v !== 'object' || v === null) return false
  const { contentId, path } = v as Record<string, unknown>
  return (
    typeof path === 'string' &&
    path !== '' &&
    (contentId === undefined || typeof contentId === 'string')
  )
}

const stem = (path: string): string =>
  path
    .slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
    .replace(/\.[^.]*$/, '')
    .normalize('NFC')

export function samePrepared(a: PreparedTrack, b: PreparedTrack): boolean {
  if (a.path.normalize('NFC') === b.path.normalize('NFC')) return true
  // A program's id can be a row number, which in another library names another track: it
  // only counts while the file also keeps its name.
  return !!a.contentId && a.contentId === b.contentId && stem(a.path) === stem(b.path)
}

// samePrepared as a lookup: comparing a whole collection pair by pair froze the main process.
function indexOf(tracks: readonly PreparedTrack[]) {
  const paths = new Set<string>()
  const ids = new Set<string>()
  const idKey = ({ contentId, path }: PreparedTrack): string => `${contentId}\0${stem(path)}`
  const add = (track: PreparedTrack): void => {
    paths.add(track.path.normalize('NFC'))
    if (track.contentId) ids.add(idKey(track))
  }
  tracks.forEach(add)
  return {
    add,
    has: (track: PreparedTrack): boolean =>
      paths.has(track.path.normalize('NFC')) || (!!track.contentId && ids.has(idKey(track))),
  }
}

export function withPrepared(
  list: readonly PreparedTrack[],
  tracks: readonly PreparedTrack[],
): { list: PreparedTrack[]; added: PreparedTrack[] } {
  const next = [...list]
  const added: PreparedTrack[] = []
  const held = indexOf(list)
  for (const track of tracks) {
    if (held.has(track)) continue
    held.add(track)
    next.push(track)
    added.push(track)
  }
  return { list: next, added }
}

export function withoutPrepared(
  list: readonly PreparedTrack[],
  tracks: readonly PreparedTrack[],
): { list: PreparedTrack[]; removed: PlacedTrack[] } {
  const kept: PreparedTrack[] = []
  const removed: PlacedTrack[] = []
  const gone = indexOf(tracks)
  list.forEach((held, at) => {
    if (gone.has(held)) removed.push({ ...held, at })
    else kept.push(held)
  })
  return { list: kept, removed }
}

export function withRestored(
  list: readonly PreparedTrack[],
  placed: readonly PlacedTrack[],
): PreparedTrack[] {
  const next = [...list]
  const held = indexOf(list)
  for (const { at, ...track } of [...placed].sort((a, b) => a.at - b.at)) {
    if (held.has(track)) continue
    held.add(track)
    next.splice(Math.min(at, next.length), 0, track)
  }
  return next
}
