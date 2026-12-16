// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { GridAudit } from '../../../shared/gridAudit'
import { installApi } from '../test/api'
import { gridAuditOf, onGridHeard } from './gridAuditCheck'

const AUDIT: GridAudit = { windows: [], total: 0, periodMs: 500, heardPerMinute: 0 }

describe('gridAuditOf', () => {
  // On rekordbox's stored beats a reading as Surco would write them leaves out the fractions the
  // program keeps: handed to the list, it would stand for the stored grid it does not hear.
  it('asks main to hear a grid as Surco would write it, and tells the list nothing of it', async () => {
    const gridAudit = vi.fn<Api['cues']['gridAudit']>(async () => AUDIT)
    installApi({ cues: { gridAudit } })
    const told = vi.fn()
    const stop = onGridHeard(told)
    try {
      await gridAuditOf('1', [100, 600], 'high', true)
      expect(gridAudit).toHaveBeenLastCalledWith('1', [100, 600], 'high', true)
      expect(told).not.toHaveBeenCalled()
      await gridAuditOf('1', [100, 600], 'high')
      expect(gridAudit).toHaveBeenLastCalledWith('1', [100, 600], 'high')
      expect(told).toHaveBeenCalledWith('1', [100, 600], AUDIT)
    } finally {
      stop()
    }
  })
})
