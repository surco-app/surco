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
  fileMs: 120_000,
  detector: GRID_DETECTOR,
}
const auditBefore = { windows: [{ ms: 6000, offsetMs: 105 }], total: 1, heardPerMinute: 15 }
const measureGridAudit = vi.hoisted(() => vi.fn())
const measureBeatGrid = vi.hoisted(() => vi.fn())
vi.mock('./ffmpeg', () => ({ measureGridAudit, measureBeatGrid }))
// Holds a read of the kept fit past its return, as a busy disk does, so an ask can be made to
// see the fit as it was before a hearing that ends meanwhile.
const slowRead = vi.hoisted(() => ({ until: null as Promise<void> | null }))
// Misses the next read of a kept fit, as one landing on the entry a hearing is saving over
// does: the save truncates the file before it writes it, and a miss is measured anew.
const tornRead = vi.hoisted(() => ({ next: false }))
vi.mock('./analysisCache', async (original) => {
  const real = await original<typeof import('./analysisCache')>()
  return {
    ...real,
    cachedAnalysis: async (...args: Parameters<typeof real.cachedAnalysis>) => {
      if (tornRead.next) {
        tornRead.next = false
        return args[2]()
      }
      const kept = await real.cachedAnalysis(...args)
      if (slowRead.until) await slowRead.until
      return kept
    },
  }
})

import { activity } from './activity'
import { BEAT_GRID_NAMESPACE, peekAnalysis, storeAnalysis } from './analysisCache'
import { analysisLimiter } from './analysisLimiter'
import { GRID_DETECTOR } from './beatGrid'
import { cachedBeatGrid, cachedGridAudit, stopHearing } from './beatGridCache'

const laterSession = async (): Promise<typeof import('./beatGridCache')> => {
  vi.resetModules()
  return import('./beatGridCache')
}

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

  // The decode heard the whole file: its length tells the grid batch whether the program's
  // analysis is of this audio when the file's header could not, with no second decode.
  it('keeps the length of the file it decoded', async () => {
    const file = track()
    measureGridAudit.mockReset().mockResolvedValue({ ...run, minutes: 6.8556 })
    expect((await cachedGridAudit(file, [0, 500, 1000], 0))?.fileMs).toBe(411_336)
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

  // rekordbox's grid heard with its fractions and the same grid heard as Surco would write it
  // differ by under a millisecond: one reading must never stand for the other.
  it('keeps apart readings of beats that differ by less than a millisecond', async () => {
    const file = track()
    measureGridAudit.mockReset().mockResolvedValue(run)
    await cachedGridAudit(file, [100, 600, 1100], 0)
    await cachedGridAudit(file, [100.9, 600.9, 1100.9], 0)
    await cachedGridAudit(file, [100, 600, 1100], 0)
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

// The grid engine's data came after detector 4 without a new detector, as hearing the library
// again is what DJs complain about: a fit kept without it stays as it is.
describe('a fit kept before the grid engine had its data', () => {
  it('is served as it was kept, with nothing heard again', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    measureBeatGrid.mockReset().mockResolvedValue({ ...fit, engineData: { lays: 1 } })
    expect(await cachedBeatGrid(file, 'high')).toEqual(fit)
    expect(await cachedBeatGrid(file, 'low')).toEqual(fit)
    expect(await cachedBeatGrid(file)).not.toHaveProperty('engineData')
    expect(measureBeatGrid).not.toHaveBeenCalled()
  })

  it('keeps the engine data of a fit heard now', async () => {
    const file = track()
    measureBeatGrid.mockReset().mockResolvedValue({ ...fit, engineData: { lays: 1 } })
    await cachedBeatGrid(file, 'high')
    measureBeatGrid.mockReset()
    expect((await cachedBeatGrid(file, 'low'))?.engineData).toEqual({ lays: 1 })
    expect(measureBeatGrid).not.toHaveBeenCalled()
  })
})

// Only the engine asking, on a press of Cuadrar, hears a track again for its data: that one
// track, once, and the fit with the data takes the place of the one kept.
describe('a fit kept without its engine data, asked for it', () => {
  it('is heard again once and kept with it', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    const heard = { ...fit, engineData: { lays: 1 } }
    measureBeatGrid.mockReset().mockResolvedValue(heard)
    expect(await cachedBeatGrid(file, 'engine')).toEqual(heard)
    expect(await cachedBeatGrid(file, 'engine')).toEqual(heard)
    expect(await cachedBeatGrid(file, 'low')).toEqual(heard)
    expect(measureBeatGrid).toHaveBeenCalledTimes(1)
  })

  // Two editors on the same track, folded and in full screen, can both press while the track is
  // heard: the second waits for that same hearing rather than squaring without the data.
  it('is heard once for two asks at the same time, and both get the data', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    const heard = { ...fit, engineData: { lays: 1 } }
    let done: (value: typeof heard) => void = () => {}
    measureBeatGrid.mockReset().mockReturnValue(
      new Promise((resolve) => {
        done = resolve
      }),
    )
    const first = cachedBeatGrid(file, 'engine')
    await vi.waitFor(() => expect(measureBeatGrid).toHaveBeenCalledTimes(1))
    const second = cachedBeatGrid(file, 'engine')
    done(heard)
    expect(await first).toEqual(heard)
    expect(await second).toEqual(heard)
    expect(measureBeatGrid).toHaveBeenCalledTimes(1)
  })

  // Under load the second ask's read of the fit can land on the entry the hearing is saving and
  // miss: decoding the track again for it costs seconds over the network.
  it('is heard once when the second ask misses its read of the fit while the track is heard', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    const heard = { ...fit, engineData: { lays: 1 } }
    let done: (value: typeof heard) => void = () => {}
    measureBeatGrid.mockReset().mockReturnValue(
      new Promise((resolve) => {
        done = resolve
      }),
    )
    const first = cachedBeatGrid(file, 'engine')
    await vi.waitFor(() => expect(measureBeatGrid).toHaveBeenCalledTimes(1))
    tornRead.next = true
    const second = cachedBeatGrid(file, 'engine')
    done(heard)
    expect(await first).toEqual(heard)
    expect(await second).toEqual(heard)
    expect(measureBeatGrid).toHaveBeenCalledTimes(1)
  })

  // Under load the second ask can read the fit kept before the hearing stored the data and only
  // look for the hearing after it ended: it still gets the data, not the fit without it.
  it('gives the data to a second ask whose read ends after the hearing did', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    const heard = { ...fit, engineData: { lays: 1 } }
    let done: (value: typeof heard) => void = () => {}
    measureBeatGrid.mockReset().mockReturnValue(
      new Promise((resolve) => {
        done = resolve
      }),
    )
    const first = cachedBeatGrid(file, 'engine')
    await vi.waitFor(() => expect(measureBeatGrid).toHaveBeenCalledTimes(1))
    let release: () => void = () => {}
    slowRead.until = new Promise((resolve) => {
      release = resolve
    })
    const second = cachedBeatGrid(file, 'engine')
    await new Promise((resolve) => setTimeout(resolve, 50))
    slowRead.until = null
    done(heard)
    expect(await first).toEqual(heard)
    release()
    expect(await second).toEqual(heard)
    expect(measureBeatGrid).toHaveBeenCalledTimes(1)
  })

  // A fit with its engine data is large; once every ask was served the memory lets it go, and a
  // later ask gives what is kept on disk.
  it('holds no heard fit in memory once every ask was served', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    const heard = { ...fit, engineData: { lays: 1 } }
    measureBeatGrid.mockReset().mockResolvedValue(heard)
    expect(await cachedBeatGrid(file, 'engine')).toEqual(heard)
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    expect(await cachedBeatGrid(file, 'engine')).toEqual(fit)
    expect(measureBeatGrid).toHaveBeenCalledTimes(1)
  })

  it('is not heard again when the fit kept has its data already', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, { ...fit, engineData: { lays: 0 } })
    measureBeatGrid.mockReset().mockResolvedValue({ ...fit, engineData: { lays: 1 } })
    expect(await cachedBeatGrid(file, 'engine')).toEqual({ ...fit, engineData: { lays: 0 } })
    expect(measureBeatGrid).not.toHaveBeenCalled()
  })

  // The same detector on the same audio gives the same fit. One that differs in anything but the
  // engine data was kept by another build, and swapping it would change what the DJ already saw.
  it('keeps the fit it had, and does not ask again, when the one heard differs in more than the data', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    measureBeatGrid.mockReset().mockResolvedValue({ ...fit, firstMs: 13, engineData: { lays: 1 } })
    expect(await cachedBeatGrid(file, 'engine')).toEqual(fit)
    expect(await cachedBeatGrid(file, 'engine')).toEqual(fit)
    expect(await cachedBeatGrid(file, 'low')).toEqual(fit)
    expect(measureBeatGrid).toHaveBeenCalledTimes(1)
  })

  // The fit heard differs on every hearing of that file, so hearing it again on the first press of
  // each session would decode the whole track for nothing.
  it('is not heard again in a later session when the one heard differed in more than the data', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    measureBeatGrid.mockReset().mockResolvedValue({ ...fit, firstMs: 13, engineData: { lays: 1 } })
    await cachedBeatGrid(file, 'engine')
    const later = await laterSession()
    expect(await later.cachedBeatGrid(file, 'engine')).toEqual(fit)
    expect(await later.cachedBeatGrid(file, 'high')).toEqual(fit)
    expect(measureBeatGrid).toHaveBeenCalledTimes(1)
  })

  it('is heard again in a later session when the session before had nothing from the engine', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    measureBeatGrid.mockReset().mockResolvedValue({ ...fit, firstMs: 13 })
    await cachedBeatGrid(file, 'engine')
    expect(await peekAnalysis(BEAT_GRID_NAMESPACE, file)).toEqual(fit)
    const later = await laterSession()
    const heard = { ...fit, engineData: { lays: 1 } }
    measureBeatGrid.mockResolvedValue(heard)
    expect(await later.cachedBeatGrid(file, 'engine')).toEqual(heard)
    expect(measureBeatGrid).toHaveBeenCalledTimes(2)
  })

  it('keeps the fit it had, and does not ask again, when the file cannot be heard', async () => {
    for (const fails of [
      () => measureBeatGrid.mockResolvedValue(null),
      () => measureBeatGrid.mockRejectedValue(new Error('ENOENT')),
    ]) {
      const file = track()
      await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
      measureBeatGrid.mockReset()
      fails()
      expect(await cachedBeatGrid(file, 'engine')).toEqual(fit)
      expect(await cachedBeatGrid(file, 'engine')).toEqual(fit)
      expect(measureBeatGrid).toHaveBeenCalledTimes(1)
    }
  })

  // An engine with no opinion gives no data: there is nothing new to keep, and the fit the DJ
  // already saw stays the one kept.
  it('keeps nothing new when the fit heard comes without data', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    measureBeatGrid.mockReset().mockResolvedValue({ ...fit, firstMs: 13 })
    expect(await cachedBeatGrid(file, 'engine')).toEqual(fit)
    expect(await cachedBeatGrid(file, 'low')).toEqual(fit)
    expect(measureBeatGrid).toHaveBeenCalledTimes(1)
  })

  // The readings of the grid are kept apart from the fit, under the beats they read: the fit
  // kept anew leaves every one of them as it was, with nothing heard again for them.
  it('leaves the readings of its grid as they were', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    measureGridAudit.mockReset().mockResolvedValue({ ...run, fit: null })
    const before = await cachedGridAudit(file, [0, 500, 1000], 0)
    measureBeatGrid.mockReset().mockResolvedValue({ ...fit, engineData: { lays: 1 } })
    await cachedBeatGrid(file, 'engine')
    measureGridAudit.mockReset()
    expect(await cachedGridAudit(file, [0, 500, 1000], 0, 'high')).toEqual(before)
    expect(measureGridAudit).not.toHaveBeenCalled()
  })

  it('is heard again as any fit of an older detector is', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, heardBefore)
    const heard = { ...fit, engineData: { lays: 1 } }
    measureBeatGrid.mockReset().mockResolvedValue(heard)
    expect(await cachedBeatGrid(file, 'engine')).toEqual(heard)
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
    expect(await cachedGridAudit(file, [0, 500, 1000], 0, 'low')).toEqual({
      ...auditBefore,
      stale: true,
    })
    expect(measureGridAudit).not.toHaveBeenCalled()
  })

  // The list shows the old reading at once and asks for the new one behind everything else: a
  // reading told as current would never be heard again, and one not told at all leaves the
  // track measuring for minutes.
  it('tells the reading it keeps for the background as one to hear again, and a current one as current', async () => {
    const file = track()
    await auditKeptBefore(file)
    measureGridAudit.mockReset().mockResolvedValue(run)
    expect((await cachedGridAudit(file, [0, 500, 1000], 0, 'low'))?.stale).toBe(true)
    await cachedGridAudit(file, [0, 500, 1000], 0, 'renew')
    expect((await cachedGridAudit(file, [0, 500, 1000], 0, 'low'))?.stale).toBeUndefined()
  })

  // The re-measure the DJ agreed to once: the whole library, behind the player, the open track
  // and every analysis he asks for, and with the fit heard in that same decode.
  it('is heard again in the background when the sweep renews it, at low priority', async () => {
    const file = track()
    await auditKeptBefore(file)
    measureGridAudit.mockReset().mockResolvedValue(run)
    measureBeatGrid.mockReset()
    const lanes = vi.spyOn(analysisLimiter, 'run')
    expect(await cachedGridAudit(file, [0, 500, 1000], 0, 'renew')).toEqual(measured)
    expect(lanes).toHaveBeenCalledWith(expect.any(Function), 'renew')
    lanes.mockRestore()
    expect(measureGridAudit).toHaveBeenCalledWith(file, [0, 500, 1000], 0, true)
    expect(await cachedBeatGrid(file, 'high')).toEqual(fit)
    expect(measureBeatGrid).not.toHaveBeenCalled()
  })

  it('is not heard again when renewed once it is current', async () => {
    const file = track()
    measureGridAudit.mockReset().mockResolvedValue(run)
    await cachedGridAudit(file, [0, 500, 1000], 0, 'low')
    expect(await cachedGridAudit(file, [0, 500, 1000], 0, 'renew')).toEqual(measured)
    expect(measureGridAudit).toHaveBeenCalledTimes(1)
  })

  // A reading stamped with the current detector counts the beats heard per minute on a fit of
  // that detector too, or a later renewal would never come to hear the fit again.
  it('hears its fit again in the decode of a grid read for the first time', async () => {
    const file = track()
    await keptBefore(file)
    measureGridAudit.mockReset().mockResolvedValue(run)
    await cachedGridAudit(file, [3, 503, 1003], 0, 'low')
    expect(measureGridAudit).toHaveBeenCalledWith(file, [3, 503, 1003], 0, true)
    expect(await cachedBeatGrid(file, 'low')).toEqual(fit)
  })

  // The detector before the reading was made continuous and rekordbox's grid heard with its
  // fractions read some grids a whole step, or tens of ms, off what they read now.
  it('counts a reading of the detector before the continuous reading as one to hear again', async () => {
    const file = track()
    const grid = createHash('sha1').update('0|0,500,1000').digest('hex')
    await storeAnalysis(`grid-audit-v1-${grid}`, file, { ...auditBefore, detector: 2 })
    measureGridAudit.mockReset().mockResolvedValue(run)
    expect((await cachedGridAudit(file, [0, 500, 1000], 0, 'low'))?.stale).toBe(true)
  })
})

// rekordbox's stored grid is heard with the fractions of PQT2, a grid whose readings were all
// kept under its whole milliseconds: until the sweep hears it again, that reading is the one the
// list has, or more than half a rekordbox library would show as measuring for half an hour.
describe('a stored grid heard with fractions it was never read with', () => {
  const ASKED = [100, 600, 1100]
  const HEARD = [100.9, 600.9, 1100.9]
  const keptAsAsked = async (file: string) => {
    const grid = createHash('sha1')
      .update(`0|${ASKED.join(',')}`)
      .digest('hex')
    await storeAnalysis(`grid-audit-v1-${grid}`, file, auditBefore)
  }

  it('shows the sweep the reading of its whole milliseconds, to be heard again', async () => {
    const file = track()
    await keptAsAsked(file)
    measureGridAudit.mockReset().mockResolvedValue(run)
    expect(await cachedGridAudit(file, HEARD, 0, 'low', ASKED)).toEqual({
      ...auditBefore,
      stale: true,
    })
    expect(measureGridAudit).not.toHaveBeenCalled()
  })

  // What the reading says is a judgement Auto may save on: the whole milliseconds are another
  // grid than the one heard.
  it('is heard with its fractions when the editor or Auto asks', async () => {
    const file = track()
    await keptAsAsked(file)
    measureGridAudit.mockReset().mockResolvedValue(run)
    expect(await cachedGridAudit(file, HEARD, 0, 'high', ASKED)).toEqual(measured)
    expect(measureGridAudit).toHaveBeenCalledWith(file, HEARD, 0, expect.any(Boolean))
  })

  // A volume not mounted: the editor and the list kept showing this reading before the grid
  // was heard with its fractions, and a track with no reading leaves Rejilla mal.
  it('hands back the reading kept on whole milliseconds, as one to hear again, when the file cannot be heard', async () => {
    const file = track()
    await keptAsAsked(file)
    measureGridAudit.mockReset().mockResolvedValue(null)
    expect(await cachedGridAudit(file, HEARD, 0, 'high', ASKED)).toEqual({
      ...auditBefore,
      stale: true,
    })
    measureGridAudit.mockRejectedValue(new Error('ENOENT'))
    expect(await cachedGridAudit(file, HEARD, 0, 'high', ASKED)).toEqual({
      ...auditBefore,
      stale: true,
    })
    await expect(cachedGridAudit(track(), HEARD, 0, 'high', ASKED)).rejects.toThrow('ENOENT')
  })

  it('is heard with its fractions when the sweep renews it, and that reading is the one kept', async () => {
    const file = track()
    await keptAsAsked(file)
    measureGridAudit.mockReset().mockResolvedValue(run)
    expect(await cachedGridAudit(file, HEARD, 0, 'renew', ASKED)).toEqual(measured)
    expect(await cachedGridAudit(file, HEARD, 0, 'low', ASKED)).toEqual(measured)
    expect(measureGridAudit).toHaveBeenCalledTimes(1)
  })
})

// A quick review over audio on the network moved on faster than the tracks were heard: the
// tracks left behind kept their turns ahead of the one on screen, which waited 45 s.
describe('the hearings of a track the review left', () => {
  const waitingTurn = () =>
    vi
      .spyOn(analysisLimiter, 'run')
      .mockImplementation(
        (_task, _priority, signal) =>
          new Promise((_resolve, reject) =>
            signal?.addEventListener('abort', () => reject(signal.reason), { once: true }),
          ),
      )

  it('give up their turn, the fit and the reading of its grid', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'surco-grid-audit-src-')), 'Café.wav')
    writeFileSync(file, 'audio')
    const turn = waitingTurn()
    try {
      const reading = cachedGridAudit(file, [0, 500, 1000], 0)
      const fitting = cachedBeatGrid(file)
      await vi.waitFor(() => expect(turn).toHaveBeenCalledTimes(2))
      stopHearing(file.normalize('NFD'))
      await expect(reading).rejects.toThrow()
      await expect(fitting).rejects.toThrow()
    } finally {
      turn.mockRestore()
    }
  })

  // Counted as heard, the engine's hearing dropped by the review was never asked again that
  // session: the track squared without the engine's data until Surco was restarted.
  it('let the engine ask again for the data of a track whose hearing was dropped', async () => {
    const file = track()
    await storeAnalysis(BEAT_GRID_NAMESPACE, file, fit)
    const heard = { ...fit, engineData: { lays: 1 } }
    measureBeatGrid.mockReset().mockResolvedValue(heard)
    const turn = waitingTurn()
    try {
      const dropped = cachedBeatGrid(file, 'engine')
      await vi.waitFor(() => expect(turn).toHaveBeenCalledTimes(1))
      stopHearing(file)
      expect(await dropped).toEqual(fit)
    } finally {
      turn.mockRestore()
    }
    expect(await cachedBeatGrid(file, 'engine')).toEqual(heard)
  })

  it('leave the hearings of other tracks alone', async () => {
    const file = track()
    const turn = waitingTurn()
    try {
      void cachedGridAudit(file, [0, 500, 1000], 0).catch(() => {})
      await vi.waitFor(() => expect(turn).toHaveBeenCalledTimes(1))
      stopHearing(track())
      expect(turn.mock.calls[0][2]?.aborted).toBe(false)
      stopHearing(file)
    } finally {
      turn.mockRestore()
    }
  })
})
