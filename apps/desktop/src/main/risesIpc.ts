import { realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ipcMain } from 'electron'
import { riseBars } from '../shared/rise'
import type { RiseRequest } from '../shared/types'
import { CUE_WAVE_WORDS_NAMESPACE, peekAnalysis } from './analysisCache'
import { colorWaveWords } from './anlz'
import { insideShare, rekordboxShareDir } from './rekordboxArtwork'
import { isAmbiguous, rekordboxRawKey } from './rekordboxDb'
import { findRekordboxTrack, readRekordbox } from './worker'

// Measuring one track can take several ms; yielding by elapsed time keeps a long playlist from
// holding the main process, however slow each track is.
const YIELD_AFTER_MS = 8

export interface RiseSources {
  share: string
  readExt: (file: string) => Promise<Buffer | null>
  // The analysis file rekordbox keeps for an audio file, for a request that brings none.
  analysisOf: (path: string) => Promise<string | null>
  peekWords: (path: string) => Promise<number[] | null>
}

// Only measured results are kept: a track with no wave today may get one in Surco's cache later.
const measured = new Map<string, number>()

async function wordsFromRekordbox(
  request: RiseRequest,
  sources: RiseSources,
): Promise<ArrayLike<number> | null> {
  // A deck track loaded from another playlist comes without its row's analysis file, and
  // Surco's own wave is rare for a track rekordbox analysed: rekordbox is asked by path.
  const file =
    request.analysisPath ?? (sources.share ? await sources.analysisOf(request.path) : null)
  if (!file || !sources.share || !insideShare(sources.share, file)) return null
  const ext = await sources.readExt(file.replace(/\.DAT$/, '.EXT'))
  if (!ext) return null
  try {
    return colorWaveWords(ext)
  } catch {
    return null
  }
}

async function wordsOf(
  request: RiseRequest,
  sources: RiseSources,
): Promise<ArrayLike<number> | null> {
  return (await wordsFromRekordbox(request, sources)) ?? (await sources.peekWords(request.path))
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
    const key = request.analysisPath ?? request.path
    const memo = `${key}|${request.bpm}`
    const known = measured.get(memo)
    if (known !== undefined) {
      found[key] = known
      continue
    }
    const words = await wordsOf(request, sources)
    if (!words) continue
    const bars = riseBars(words, request.bpm)
    measured.set(memo, bars)
    found[key] = bars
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

export function registerRisesIpc(collection: () => string): void {
  ipcMain.handle('list:rises', (_e, requests: RiseRequest[]) => {
    const path = collection()
    const share = path ? rekordboxShareDir(path) : ''
    return rises(requests, {
      share,
      readExt: (file) => readFile(file).catch(() => null),
      analysisOf: (file) => analysisInCollection(path, share, file),
      peekWords: (track) =>
        peekAnalysis<number[]>(CUE_WAVE_WORDS_NAMESPACE, track).catch(() => null),
    })
  })
}
