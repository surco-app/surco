import { realpathSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ipcMain } from 'electron'
import { riseBars } from '../shared/rise'
import type { RiseRequest } from '../shared/types'
import { CUE_WAVE_WORDS_NAMESPACE, peekAnalysis } from './analysisCache'
import { colorWaveWords } from './anlz'
import { insideShare, rekordboxShareDir } from './rekordboxArtwork'
import { isAmbiguous, rekordboxRawKey } from './rekordboxDb'
import { findRekordboxTrack, readRekordbox } from './worker'

// Measuring one track takes well under a millisecond, but a long playlist adds up and a slow
// disk or collection read can stall any one of them: yielding by elapsed time keeps the main
// process answering however the time is spent.
const YIELD_AFTER_MS = 8

// About the rows of a few big playlists: past it the measures least recently used are dropped.
export const MEASURED_LIMIT = 4000

export interface RiseSources {
  share: string
  readExt: (file: string) => Promise<Buffer | null>
  extDate: (file: string) => Promise<number | null>
  // The analysis file rekordbox keeps for an audio file, for a request that brings none.
  analysisOf: (path: string) => Promise<string | null>
  peekWords: (path: string) => Promise<number[] | null>
  // The date Surco's cache keys the file's wave by.
  wordsDate: (path: string) => Promise<number | null>
}

// Keyed by the date of what was read, so a track rekordbox analyses again into the same file, or
// an audio file replaced in place, is measured again. Only measured results are kept: a track
// with no wave today may get one in Surco's cache later.
const measured = new Map<string, number>()

function remembered(memo: string): number | undefined {
  const known = measured.get(memo)
  if (known === undefined) return undefined
  measured.delete(memo)
  measured.set(memo, known)
  return known
}

function remember(memo: string, bars: number): void {
  measured.set(memo, bars)
  if (measured.size > MEASURED_LIMIT) measured.delete(measured.keys().next().value as string)
}

async function measure(
  memo: string,
  bpm: number,
  read: () => Promise<ArrayLike<number> | null>,
): Promise<number | null> {
  const known = remembered(memo)
  if (known !== undefined) return known
  const words = await read()
  if (!words) return null
  const bars = riseBars(words, bpm)
  remember(memo, bars)
  return bars
}

async function riseFromRekordbox(
  request: RiseRequest,
  sources: RiseSources,
): Promise<number | null> {
  // A deck track loaded from another playlist comes without its row's analysis file, and
  // Surco's own wave is rare for a track rekordbox analysed: rekordbox is asked by path.
  const file =
    request.analysisPath ?? (sources.share ? await sources.analysisOf(request.path) : null)
  if (!file || !sources.share || !insideShare(sources.share, file)) return null
  const ext = file.replace(/\.DAT$/, '.EXT')
  const date = await sources.extDate(ext)
  if (date === null) return null
  return measure(`${ext}|${date}|${request.bpm}`, request.bpm, async () => {
    const bytes = await sources.readExt(ext)
    if (!bytes) return null
    try {
      return colorWaveWords(bytes)
    } catch {
      return null
    }
  })
}

async function riseFromSurco(request: RiseRequest, sources: RiseSources): Promise<number | null> {
  const date = await sources.wordsDate(request.path)
  if (date === null) return null
  return measure(`${request.path}|${date}|${request.bpm}`, request.bpm, () =>
    sources.peekWords(request.path),
  )
}

export async function rises(
  requests: RiseRequest[],
  sources: RiseSources,
): Promise<Record<string, number>> {
  const found: Record<string, number> = {}
  let lastYield = performance.now()
  for (const request of requests) {
    if (performance.now() - lastYield >= YIELD_AFTER_MS) {
      await new Promise((resolve) => setImmediate(resolve))
      lastYield = performance.now()
    }
    const bars =
      (await riseFromRekordbox(request, sources)) ?? (await riseFromSurco(request, sources))
    if (bars !== null) found[request.analysisPath ?? request.path] = bars
  }
  return found
}

// Both reads run on the collection thread. A file held by two rows is left to Surco's own wave,
// since which row's analysis is the file's own is not known.
async function analysisInCollection(
  collection: string,
  share: string,
  file: string,
): Promise<string | null> {
  try {
    const key = await rekordboxRawKey(collection)
    const match = await findRekordboxTrack(collection, key, file, {
      realPath: (p) => realpathSync(p),
      quiet: true,
    })
    if (match === null || isAmbiguous(match)) return null
    const [row] = (await readRekordbox(collection, key, 'ownAnalysisPaths', [match.id])) ?? []
    return row?.analysisPath ? resolve(share, `.${row.analysisPath}`) : null
  } catch {
    return null
  }
}

export function registerRisesIpc(
  collection: () => string,
  mtimeOf: (path: string) => Promise<number>,
): void {
  ipcMain.handle('list:rises', (_e, requests: RiseRequest[]) => {
    const path = collection()
    const share = path ? rekordboxShareDir(path) : ''
    return rises(requests, {
      share,
      readExt: (file) => readFile(file).catch(() => null),
      extDate: (file) =>
        stat(file).then(
          (s) => s.mtimeMs,
          () => null,
        ),
      analysisOf: (file) => analysisInCollection(path, share, file),
      peekWords: (track) =>
        peekAnalysis<number[]>(CUE_WAVE_WORDS_NAMESPACE, track).catch(() => null),
      wordsDate: (track) => mtimeOf(track).catch(() => null),
    })
  })
}
