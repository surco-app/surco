// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { HEAVY_PROBE_GC_MS } from '../lib/analysisQueries'
import { installApi } from '../test/api'
import { cueDropInputQuery, cueWaveDetailQuery, gridAuditQuery } from './useTrackCues'

describe('the wave the cue editor reads', () => {
  it('is let go a few minutes after the editor leaves the track, so a long session does not hold one for every track visited', () => {
    expect(cueWaveDetailQuery('103').gcTime).toBe(HEAVY_PROBE_GC_MS)
    expect(cueDropInputQuery('engine:4').gcTime).toBe(HEAVY_PROBE_GC_MS)
  })
})

// A volume not mounted answers with what an older detector left. Kept for the session, the
// editor would show that reading of before long after the volume is back.
describe('the grid reading the cue editor shows', () => {
  it('is asked again once it came from an older detector, and kept once it is heard now', async () => {
    const BEATS = [0, 500, 1000]
    const heard = { windows: [], total: 1, periodMs: 500, heardPerMinute: 30 }
    const gridAudit = vi
      .fn<Api['cues']['gridAudit']>()
      .mockResolvedValueOnce({ ...heard, stale: true })
      .mockResolvedValue(heard)
    installApi({ cues: { gridAudit } })
    const client = new QueryClient()
    await client.fetchQuery(gridAuditQuery('103', BEATS))
    expect(await client.fetchQuery(gridAuditQuery('103', BEATS))).toEqual(heard)
    await client.fetchQuery(gridAuditQuery('103', BEATS))
    expect(gridAudit).toHaveBeenCalledTimes(2)
  })

  it('is asked again after a hearing that gave nothing', async () => {
    const BEATS = [0, 500, 1000]
    const heard = { windows: [], total: 1, periodMs: 500, heardPerMinute: 30 }
    const gridAudit = vi
      .fn<Api['cues']['gridAudit']>()
      .mockResolvedValueOnce(null)
      .mockResolvedValue(heard)
    installApi({ cues: { gridAudit } })
    const client = new QueryClient()
    await client.fetchQuery(gridAuditQuery('103', BEATS))
    expect(await client.fetchQuery(gridAuditQuery('103', BEATS))).toEqual(heard)
  })
})
