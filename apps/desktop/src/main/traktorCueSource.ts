import { realpathSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import type { GridReviews } from '../shared/gridReview'
import { traktorKey } from '../shared/traktorContent'
import type { LiveCues } from '../shared/types'
import type { CueQueue, CueSource } from './cueSource'
import { CUE_WAVE_FINE_PER_SECOND } from './cueWaveFine'
import { shiftedWords } from './cueWords'
import { keyOf } from './rekordboxPlaylistsIpc'
import { type BeatGridOf, type GridAuditOf, sameClockAudit, sameClockFit } from './sameClockGrid'
import { traktorCueElements, traktorHasDjCues, traktorTrackCuesOf } from './traktorCues'
import { traktorDropInput } from './traktorDropInput'
import { findEntries } from './traktorNml'
import { traktorFileOf } from './traktorPlaylists'
import { traktorLeadOfFile } from './traktorTimeline'

export function traktorCueSource(
  traktor: {
    nml: () => string
    bootVolume: () => string
    queue: CueQueue
    applyQuietly: () => void
    words: (file: string, priority?: 'high' | 'low') => Promise<Uint16Array | null>
    fine?: (file: string) => Promise<Uint8Array | null>
    fileMs?: (file: string) => Promise<number | null>
    reviews?: () => GridReviews
  },
  collection: () => string,
  beatGrid: BeatGridOf,
  gridAudit: GridAuditOf,
): CueSource {
  let cached: {
    path: string
    mtimeMs: number
    size: number
    text: string
    blocks?: Map<string, string>
    bootVolume?: string
  } | null = null
  const collectionOf = async () => {
    const path = traktor.nml()
    if (!path) return null
    const { mtimeMs, size } = await stat(path)
    if (cached?.path === path && cached.mtimeMs === mtimeMs && cached.size === size) return cached
    cached = { path, mtimeMs, size, text: await readFile(path, 'utf8') }
    return cached
  }
  const nmlOf = async (): Promise<string> => (await collectionOf())?.text ?? ''
  const blockOf = async (contentId: string): Promise<string | null> => {
    const current = await collectionOf()
    const key = traktorKey(contentId)
    if (!current || key === null) return null
    if (!current.blocks) {
      const blocks = new Map<string, string>()
      for (const e of findEntries(current.text)) {
        const entryKey = `${e.volume}${e.dir}${e.file}`
        if (!blocks.has(entryKey)) blocks.set(entryKey, current.text.slice(e.start, e.end))
      }
      current.blocks = blocks
    }
    return current.blocks.get(key) ?? null
  }
  // Named once per collection read: every row of the list asks for its cues, and reading
  // /Volumes for each one took ~0.3 s of the main thread opening 20,000 tracks (04/12). It
  // rides on the collection only to share its lifetime: a startup disk renamed while Surco
  // runs is picked up once Traktor or Surco rewrites the collection. An empty answer (/Volumes unreadable for
  // a moment) is not kept, so the next row asks again.
  const bootVolume = (): string => {
    if (!cached) return traktor.bootVolume()
    if (!cached.bootVolume) cached.bootVolume = traktor.bootVolume()
    return cached.bootVolume
  }
  const fileOfBlock = (block: string | null) => (block ? traktorFileOf(block, bootVolume()) : null)
  const traktorFile = async (contentId: string) => fileOfBlock(await blockOf(contentId))
  const leadOf = async (file: string | null): Promise<number | null> =>
    file ? traktorLeadOfFile(file) : null
  const shiftedWordsOf = async (
    file: string,
    priority?: 'high' | 'low',
  ): Promise<Uint16Array | null> => {
    const words = await traktor.words(file, priority)
    const lead = await leadOf(file)
    return words && lead ? shiftedWords(words, lead) : words
  }
  return {
    trackCues: async (contentId) => {
      const block = await blockOf(contentId)
      if (!block) return null
      const read = traktorTrackCuesOf(block, contentId)
      return { ...read, clockLeadMs: await leadOf(fileOfBlock(block)) }
    },
    djCues: async (contentId) => {
      const block = await blockOf(contentId)
      return block ? traktorHasDjCues(traktorCueElements(block)) : false
    },
    liveCues: async (contentIds) => {
      const out: Record<string, LiveCues> = {}
      for (const contentId of contentIds) {
        const block = await blockOf(contentId)
        if (!block) continue
        const { cues, fingerprint } = traktorTrackCuesOf(block, contentId)
        out[contentId] = { cues, fingerprint }
      }
      return out
    },
    waveDetail: async (contentId) => {
      const file = await traktorFile(contentId)
      return file ? shiftedWordsOf(file) : null
    },
    fineWave: async (contentId) => {
      const file = await traktorFile(contentId)
      const levels = file && traktor.fine ? await traktor.fine(file) : null
      if (!file || !levels) return null
      return {
        levels,
        perSecond: CUE_WAVE_FINE_PER_SECOND,
        startMs: (await leadOf(file)) ?? 0,
      }
    },
    dropInput: async (contentId, priority) => {
      const path = collection()
      return traktorDropInput(contentId, {
        nml: await nmlOf(),
        bootVolume: traktor.bootVolume(),
        collection: path,
        key: path ? await keyOf(path) : undefined,
        realPath: (p) => realpathSync(p),
        words: (file) => shiftedWordsOf(file, priority),
        fileMs: traktor.fileMs,
        reviews: traktor.reviews,
      })
    },
    auditionLead: async (contentId) => (await leadOf(await traktorFile(contentId))) ?? 0,
    deckLead: async (contentId) => (await leadOf(await traktorFile(contentId))) ?? 0,
    surcoGrid: async () => null,
    gridFit: async (contentId, priority) => {
      const file = await traktorFile(contentId)
      return sameClockFit(file, beatGrid, priority, await leadOf(file))
    },
    gridAudit: async (contentId, beats, priority) => {
      const file = await traktorFile(contentId)
      return sameClockAudit(file, beats, gridAudit, priority, await leadOf(file))
    },
    queuedWanted: async () => [],
    queue: traktor.queue,
    applyQuietly: traktor.applyQuietly,
  }
}
