import { readFile } from 'node:fs/promises'
import { ipcMain } from 'electron'
import { riseBars } from '../shared/rise'
import type { RiseRequest } from '../shared/types'
import { CUE_WAVE_WORDS_NAMESPACE, peekAnalysis } from './analysisCache'
import { colorWaveWords } from './anlz'
import { insideShare, rekordboxShareDir } from './rekordboxArtwork'

// Measuring one track can take several ms; yielding by elapsed time keeps a long playlist from
// holding the main process, however slow each track is.
const YIELD_AFTER_MS = 8

export interface RiseSources {
  share: string
  readExt: (file: string) => Promise<Buffer | null>
  peekWords: (path: string) => Promise<number[] | null>
}

// Only measured results are kept: a track with no wave today may get one in Surco's cache later.
const measured = new Map<string, number>()

async function wordsFromRekordbox(
  request: RiseRequest,
  sources: RiseSources,
): Promise<ArrayLike<number> | null> {
  const file = request.analysisPath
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

export function registerRisesIpc(collection: () => string): void {
  ipcMain.handle('list:rises', (_e, requests: RiseRequest[]) => {
    const path = collection()
    return rises(requests, {
      share: path ? rekordboxShareDir(path) : '',
      readExt: (file) => readFile(file).catch(() => null),
      peekWords: (track) =>
        peekAnalysis<number[]>(CUE_WAVE_WORDS_NAMESPACE, track).catch(() => null),
    })
  })
}
