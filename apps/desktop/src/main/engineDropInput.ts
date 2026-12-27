import { resolve } from 'node:path'
import log from 'electron-log/main'
import type { DropInput } from '../shared/autoCue'
import { engineTrackId } from '../shared/engineContent'
import type { GridReviews } from '../shared/gridReview'
import { fileFormatOf } from './analysisShiftMeasure'
import { readEngineTrackCues } from './engineCues'
import { withEngineLibrary } from './enginePlaylistsIpc'
import { rekordboxShareDir } from './rekordboxArtwork'
import { readCueWaveDetail, readTrackCues } from './rekordboxCues'
import { findTrackByPath, isAmbiguous } from './rekordboxDb'
import { withCollection } from './rekordboxPlaylistsIpc'
import { surcoLeavesAlone } from './surcoLeavesAlone'

export interface EngineDropSources {
  libraryDir: string
  collection: string
  key?: string
  realPath?: (path: string) => string
  words: (file: string) => Promise<Uint16Array | null>
  fileMs?: (file: string) => Promise<number | null>
  // What the DJ reviewed; without it a track a few frames off its file is taken as unreviewed.
  reviews?: () => GridReviews
}

// Borrowed only while rekordbox's analysis is of this file's audio: one of another audio would
// lay the DJ's hot cues on phrases this file does not have, and one a few frames off it, until
// the DJ reviews it, off the music by as much. Not known, it is borrowed as before.
export async function rekordboxInput(
  file: string,
  sources: Pick<EngineDropSources, 'collection' | 'key' | 'realPath' | 'fileMs' | 'reviews'>,
): Promise<DropInput | null> {
  let found: { input: DropInput; contentId: string; analysisMs?: number } | null
  try {
    found = withCollection(
      sources.collection,
      (db) => {
        const match = findTrackByPath(db, file, { realPath: sources.realPath, quiet: true })
        if (match === null || isAmbiguous(match)) return null
        const share = rekordboxShareDir(sources.collection)
        const read = readTrackCues(db, share, match.id, { wave: false })
        const words = read?.analysed ? readCueWaveDetail(db, share, match.id) : null
        return read && words
          ? {
              input: { grid: read.grid, phrases: read.phrases, words },
              contentId: match.id,
              analysisMs: read.analysisMs,
            }
          : null
      },
      null,
      sources.key,
    )
  } catch (err) {
    log.warn(`Auto marcar could not read the rekordbox collection: ${String(err)}`)
    return null
  }
  if (!found) return null
  const fileMs =
    found.analysisMs && sources.fileMs ? await sources.fileMs(file).catch(() => null) : null
  const lengths = { analysisMs: found.analysisMs, fileMs: fileMs ?? undefined }
  const format = await fileFormatOf(file, lengths)
  const reviews = sources.reviews?.() ?? { entries: [], accepted: {} }
  return surcoLeavesAlone(found.contentId, { ...lengths, format }, reviews) ? null : found.input
}

export async function engineDropInput(
  contentId: string,
  sources: EngineDropSources,
): Promise<DropInput | null> {
  const trackId = engineTrackId(contentId)
  if (trackId === null) return null
  const track = withEngineLibrary(
    sources.libraryDir,
    (db) => {
      const row = db.prepare('SELECT path FROM Track WHERE id = ?').get(trackId) as
        | { path: string | null }
        | undefined
      const read = readEngineTrackCues(db, contentId, { wave: false })
      return row?.path && read?.analysed
        ? { file: resolve(sources.libraryDir, row.path), grid: read.grid }
        : null
    },
    null,
  )
  if (!track) return null
  const fromRekordbox = await rekordboxInput(track.file, sources)
  if (fromRekordbox) return fromRekordbox
  const words = await sources.words(track.file)
  return words ? { grid: track.grid, phrases: [], words } : null
}
