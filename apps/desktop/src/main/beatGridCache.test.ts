import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'surco-grid-audit-cache-'))
  return { app: { getPath: () => dir } }
})

const heardBefore = {
  bpm: 140,
  firstMs: 117,
  fine: Array.from({ length: 30 }, () => ({ ms: 0, firstMs: 117 })),
}
const fit = {
  bpm: 140,
  firstMs: 12,
  fine: Array.from({ length: 60 }, () => ({ ms: 0, firstMs: 12 })),
  detector: GRID_DETECTOR,
}
const run = { windows: [{ ms: 6000, offsetMs: 2 }], total: 1, minutes: 2, fit }
const measured = {
  windows: [{ ms: 6000, offsetMs: 2 }],
  total: 1,
  heardPerMinute: 30,
  detector: GRID_AUDIT_DETECTOR,
}
const auditBefore = { windows: [{ ms: 6000, offsetMs: 105 }], total: 1, heardPerMinute: 15 }
const measureGridAudit = vi.hoisted(() => vi.fn())
const measureBeatGrid = vi.hoisted(() => vi.fn())
vi.mock('./ffmpeg', () => ({ measureGridAudit, measureBeatGrid }))

import { activity } from './activity'
import { storeAnalysis } from './analysisCache'
import { GRID_AUDIT_DETECTOR, GRID_DETECTOR } from './beatGrid'
import { cachedBeatGrid, cachedGridAudit } from './beatGridCache'

function track(): string {
  const file = join(mkdtempSync(join(tmpdir(), 'surco-grid-audit-src-')), 'a.wav')
  writeFileSync(file, 'audio')
  return file
}

describe('cachedGridAudit', () => {
  // Adjusting a playlist decodes every track, and the activity panel showed none of it.
  it('shows the track in the activity panel while it is heard, and nothing for a reading already kept', async () => {
    const file = track()
    measureGridAudit.mockReset().mockResolvedValue(run)
    const events: string[] = []
    const stop = activity.subscribe((e) => events.push(`${e.phase} ${e.labelKey} ${e.groupLabel}`))
    await cachedGridAudit(file, [0, 500, 1000], 0)
    expect(events).toEqual(['start activity.probeGrid a.wav', 'done activity.probeGrid a.wav'])
    await cachedGridAudit(file, [0, 500, 1000], 0)
    stop()
    expect(events).toHaveLength(2)
  })

  it('reuses the fit already kept instead of fitting the beat again', async () => {
    const file = track()
    measureBeatGrid.mockReset().mockResolvedValue(fit)
    await cachedBeatGrid(file)
    measureGridAudit.mockReset().mockResolvedValue({ ...run, fit: null })
    expect(await cachedGridAudit(file, [0, 500, 1000], 0)).toEqual(measured)
    expect(measureGridAudit).toHaveBeenCalledWith(file, [0, 500, 1000], 0, false)
  })

  it('measures a grid once, so the filter does not decode the library again on the next look', async () => {
    const file = track()
    measureGridAudit.mockReset().mockResolvedValue(run)
    expect(await cachedGridAudit(file, [0, 500, 1000], 0)).toEqual(measured)
    expect(await cachedGridAudit(file, [0, 500, 1000], 0)).toEqual(measured)
    expect(measureGridAudit).toHaveBeenCalledTimes(1)
  })

  it('measures again when the grid changes, since the hits are read against its own beats', async () => {
    const file = track()
    measureGridAudit.mockReset().mockResolvedValue(run)
    await cachedGridAudit(file, [0, 500, 1000], 0)
    await cachedGridAudit(file, [10, 510, 1010], 0)
    expect(measureGridAudit).toHaveBeenCalledTimes(2)
  })

  it('keeps the fit heard in the same decode, so Auto finds it ready without reading the file twice', async () => {
    const file = track()
    measureGridAudit.mockReset().mockResolvedValue(run)
    measureBeatGrid.mockReset()
    await cachedGridAudit(file, [0, 500, 1000], 0)
    expect(await cachedBeatGrid(file)).toEqual(fit)
    expect(measureBeatGrid).not.toHaveBeenCalled()
  })
})

// A fit and an audit are kept for good, and the ones kept before the hit was chosen by the
// kick's click read a bass a sixteenth late as the beat. Measuring the whole library again is
// what DJs complain about, so a track is heard again only when its DJ asks about it.
describe('a track heard by an older detector', () => {
  const keptBefore = async (file: string) => {
    measureBeatGrid.mockReset().mockResolvedValue(heardBefore)
    await cachedBeatGrid(file, 'low')
    measureBeatGrid.mockReset().mockResolvedValue(fit)
  }

  it('is heard again when its editor or Auto asks for the fit, and the new fit is the one kept', async () => {
    const file = track()
    await keptBefore(file)
    expect(await cachedBeatGrid(file, 'high')).toEqual(fit)
    expect(await cachedBeatGrid(file, 'low')).toEqual(fit)
    expect(measureBeatGrid).toHaveBeenCalledTimes(1)
  })

  it('is left as it was for the sweep in the background, which would decode the whole library again', async () => {
    const file = track()
    await keptBefore(file)
    expect(await cachedBeatGrid(file, 'low')).toEqual(heardBefore)
    expect(measureBeatGrid).not.toHaveBeenCalled()
  })

  it('keeps the fit it had when the file cannot be heard now', async () => {
    const file = track()
    await keptBefore(file)
    measureBeatGrid.mockResolvedValue(null)
    expect(await cachedBeatGrid(file, 'high')).toEqual(heardBefore)
    expect(await cachedBeatGrid(file, 'low')).toEqual(heardBefore)
  })

  // A track on a volume that is not mounted: decoding throws, and before detectors were told
  // apart the fit kept was served without touching the disk.
  it('keeps the fit it had when hearing the file again fails', async () => {
    const file = track()
    await keptBefore(file)
    measureBeatGrid.mockRejectedValue(new Error('ENOENT'))
    expect(await cachedBeatGrid(file, 'high')).toEqual(heardBefore)
  })

  const auditKeptBefore = async (file: string) => {
    await keptBefore(file)
    const grid = createHash('sha1').update('0|0,500,1000').digest('hex')
    await storeAnalysis(`grid-audit-v1-${grid}`, file, auditBefore)
  }

  it('has its grid read again when its editor asks, with the fit heard in that same decode', async () => {
    const file = track()
    await auditKeptBefore(file)
    measureGridAudit.mockReset().mockResolvedValue(run)
    measureBeatGrid.mockReset()
    expect(await cachedGridAudit(file, [0, 500, 1000], 0, 'high')).toEqual(measured)
    expect(measureGridAudit).toHaveBeenCalledWith(file, [0, 500, 1000], 0, true)
    expect(await cachedGridAudit(file, [0, 500, 1000], 0, 'low')).toEqual(measured)
    expect(measureGridAudit).toHaveBeenCalledTimes(1)
    expect(await cachedBeatGrid(file, 'high')).toEqual(fit)
    expect(measureBeatGrid).not.toHaveBeenCalled()
  })

  it('keeps the reading of its grid for the filter in the background', async () => {
    const file = track()
    await auditKeptBefore(file)
    measureGridAudit.mockReset().mockResolvedValue(run)
    expect(await cachedGridAudit(file, [0, 500, 1000], 0, 'low')).toEqual(auditBefore)
    expect(measureGridAudit).not.toHaveBeenCalled()
  })

  // Since 3 only the audit of whole-millisecond beats is heard another way. Hearing again
  // every fit and every audit on the DJ's next look would decode a library for nothing.
  describe('with its fit and its audit kept by the detector before this one', () => {
    const keptAtTwo = async (file: string, beats: number[]) => {
      measureBeatGrid.mockReset().mockResolvedValue(fit)
      await cachedBeatGrid(file, 'low')
      const grid = createHash('sha1')
        .update(`0|${beats.join(',')}`)
        .digest('hex')
      const kept = { ...measured, windows: [], detector: GRID_DETECTOR }
      await storeAnalysis(`grid-audit-v1-${grid}`, file, kept)
      measureGridAudit.mockReset().mockResolvedValue(run)
      measureBeatGrid.mockReset()
      return kept
    }

    it('has a grid of whole milliseconds read again when its editor asks, on the fit it had', async () => {
      const file = track()
      await keptAtTwo(file, [0, 500, 1000])
      expect(await cachedGridAudit(file, [0, 500, 1000], 0, 'high')).toEqual(measured)
      expect(measureGridAudit).toHaveBeenCalledWith(file, [0, 500, 1000], 0, false)
      expect(await cachedBeatGrid(file, 'high')).toEqual(fit)
      expect(measureBeatGrid).not.toHaveBeenCalled()
    })

    it('keeps the reading of a grid with decimals, which is heard as it was', async () => {
      const file = track()
      const kept = await keptAtTwo(file, [0.4, 500.4, 1000.4])
      expect(await cachedGridAudit(file, [0.4, 500.4, 1000.4], 0, 'high')).toEqual(kept)
      expect(measureGridAudit).not.toHaveBeenCalled()
    })

    it('keeps the reading of whole milliseconds for the sweep in the background', async () => {
      const file = track()
      const kept = await keptAtTwo(file, [0, 500, 1000])
      expect(await cachedGridAudit(file, [0, 500, 1000], 0, 'low')).toEqual(kept)
      expect(measureGridAudit).not.toHaveBeenCalled()
    })
  })
})
