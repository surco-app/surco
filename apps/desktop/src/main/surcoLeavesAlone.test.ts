import { describe, expect, it, vi } from 'vitest'
import { type GridReviews, gridReviewKey, reviewedAudioOf } from '../shared/gridReview'
import { leftAloneAmong, surcoLeavesAlone } from './surcoLeavesAlone'

const FINE = { analysisMs: 389_170, fileMs: 389_302, format: 'lossless' as const }
const NONE: GridReviews = { entries: [], accepted: {} }
const reviewedOn = (read: { analysisMs: number; fileMs: number }): GridReviews => ({
  ...NONE,
  audioReviewed: { [gridReviewKey({ collection: '/c', contentId: '103' })]: reviewedAudioOf(read) },
})

// What Surco does by itself in main, with nobody watching, waits on the same tracks the page's
// batches wait on: an analysis of another audio, and one a few frames off its file that the DJ
// has not reviewed on this file and this analysis.
describe('surcoLeavesAlone', () => {
  it('leaves alone a track analysed on another audio', () => {
    expect(surcoLeavesAlone('103', { analysisMs: 389_170, fileMs: 411_340 }, NONE)).toBe(true)
  })

  it('leaves alone a track a few frames off its file until the DJ reviews it on this audio', () => {
    expect(surcoLeavesAlone('103', FINE, NONE)).toBe(true)
    expect(surcoLeavesAlone('103', FINE, reviewedOn(FINE))).toBe(false)
    expect(surcoLeavesAlone('103', FINE, reviewedOn({ ...FINE, fileMs: 389_342 }))).toBe(true)
    expect(surcoLeavesAlone('104', FINE, reviewedOn(FINE))).toBe(true)
  })

  it('works a track whose analysis spans its file, or whose format or length is not known', () => {
    expect(surcoLeavesAlone('103', { ...FINE, fileMs: 389_170 }, NONE)).toBe(false)
    expect(surcoLeavesAlone('103', { analysisMs: 389_170, fileMs: 389_302 }, NONE)).toBe(false)
    expect(surcoLeavesAlone('103', { analysisMs: 389_170, format: 'lossless' }, NONE)).toBe(false)
  })

  // An MP3's analysis runs up to about a tenth of a second past its file on the same audio.
  it('holds each track to its own format', () => {
    const past = { analysisMs: 389_402, fileMs: 389_302 }
    expect(surcoLeavesAlone('103', { ...past, format: 'lossless' }, NONE)).toBe(true)
    expect(surcoLeavesAlone('103', { ...past, format: 'mp3' }, NONE)).toBe(false)
  })
})

// Completing cues when rekordbox closes reads a crate's lengths in one go, format and all.
describe('leftAloneAmong', () => {
  it('tells the tracks of a crate Surco leaves alone from their lengths, read once', async () => {
    const lengthsOf = vi.fn(async (_ids: string[]) => ({
      '101': { analysisMs: 389_170, fileMs: 411_340 },
      '102': FINE,
      '103': { ...FINE, analysisMs: 389_300 },
    }))
    const left = await leftAloneAmong(['101', '102', '103', '104'], lengthsOf, () => NONE)
    expect([...left]).toEqual(['101', '102'])
    expect(lengthsOf).toHaveBeenCalledOnce()
  })
})
