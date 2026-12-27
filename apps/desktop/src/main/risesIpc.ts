import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ipcMain } from 'electron'
import { riseBars } from '../shared/rise'
import type { RiseRequest } from '../shared/types'
import { CUE_WAVE_WORDS_NAMESPACE, peekAnalysis } from './analysisCache'
import { colorWaveWords } from './anlz'
import { insideShare, rekordboxShareDir } from './rekordboxArtwork'
import { stampOf } from './rekordboxCollection'
import { rekordboxRawKey } from './rekordboxDb'
import { readRekordbox } from './worker'

// Where rekordbox keeps the analysis of a file asked without one. Kept while the collection is
// unchanged, so asking again for a list already seen costs no read on the collection thread,
// whose queue the DJ's playlist and cue reads wait in.
const found: { stamp: string; byPath: Map<string, string | null> } = {
  stamp: '',
  byPath: new Map(),
}

// The map is taken before the read: a newer ask that finds the collection changed meanwhile
// starts a new one, and this read's rows, of the old collection, must not land in it.
async function lookUpAnalyses(
  requests: RiseRequest[],
  sources: RiseSources,
): Promise<ReadonlyMap<string, string | null>> {
  if (!sources.share) return new Map()
  const stamp = sources.collectionStamp()
  if (stamp !== found.stamp) {
    found.stamp = stamp
    found.byPath = new Map()
  }
  const byPath = found.byPath
  const unknown = [
    ...new Set(
      requests
        .filter((r) => r.analysisPath === undefined && !byPath.has(r.path))
        .map((r) => r.path),
    ),
  ]
  if (unknown.length === 0) return byPath
  for (const [path, analysis] of await sources.analysesOf(unknown)) {
    byPath.set(path, analysis)
    if (byPath.size > ANALYSES_LIMIT) byPath.delete(byPath.keys().next().value as string)
  }
  return byPath
}

// Measuring one track takes well under a millisecond, but a long playlist adds up and a slow
// disk or collection read can stall any one of them: yielding by elapsed time keeps the main
// process answering however the time is spent.
const YIELD_AFTER_MS = 8

// About the rows of a few big playlists: past it the measures least recently used are dropped.
export const MEASURED_LIMIT = 4000
// A path is cheap to keep, so many lists fit; the bound only stops a long session growing it.
const ANALYSES_LIMIT = 20000

export interface RiseSources {
  share: string
  readExt: (file: string) => Promise<Buffer | null>
  extDate: (file: string) => Promise<number | null>
  // The analysis file rekordbox keeps for each audio file of requests that bring none, null for
  // a file it does not hold; a file missing from the answer is asked again next time.
  analysesOf: (paths: string[]) => Promise<Map<string, string | null>>
  // Changes whenever the collection does, so what it held is looked up again.
  collectionStamp: () => string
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
  analyses: ReadonlyMap<string, string | null>,
  sources: RiseSources,
): Promise<number | null> {
  // A deck track loaded from another playlist comes without its row's analysis file, and
  // Surco's own wave is rare for a track rekordbox analysed: rekordbox is asked by path.
  const file = request.analysisPath ?? analyses.get(request.path) ?? null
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
  const analyses = await lookUpAnalyses(requests, sources)
  const rose: Record<string, number> = {}
  let lastYield = performance.now()
  for (const request of requests) {
    if (performance.now() - lastYield >= YIELD_AFTER_MS) {
      await new Promise((resolve) => setImmediate(resolve))
      lastYield = performance.now()
    }
    const bars =
      (await riseFromRekordbox(request, analyses, sources)) ??
      (await riseFromSurco(request, sources))
    if (bars !== null) rose[request.analysisPath ?? request.path] = bars
  }
  return rose
}

// One read on the collection thread for the whole list. A file held by two rows is left to
// Surco's own wave, since which row's analysis is the file's own is not known. A collection that
// does not read answers nothing, so its files are asked again next time.
async function analysesInCollection(
  collection: string,
  share: string,
  files: string[],
): Promise<Map<string, string | null>> {
  try {
    const key = await rekordboxRawKey(collection)
    const paths = await readRekordbox(collection, key, 'analysisPathsOfFiles', {
      files,
      resolve: true,
    })
    return new Map(
      files.map((file, i) => {
        const analysis = paths[i]
        return [file, analysis ? resolve(share, `.${analysis}`) : null]
      }),
    )
  } catch {
    return new Map()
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
      analysesOf: (files) => analysesInCollection(path, share, files),
      collectionStamp: () => `${path}|${stampOf(path)}`,
      peekWords: (track) =>
        peekAnalysis<number[]>(CUE_WAVE_WORDS_NAMESPACE, track).catch(() => null),
      wordsDate: (track) => mtimeOf(track).catch(() => null),
    })
  })
}
