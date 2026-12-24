import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TrackMetadata } from '../shared/types'

const readMeta = vi.fn()
vi.mock('./ffmpeg', () => ({
  readMeta: (...args: unknown[]) => readMeta(...args),
}))

import { tagIndexDeps } from './tagIndexWiring'

const tags = (genre: string) => ({ genre }) as TrackMetadata

describe('tagIndexDeps', () => {
  beforeEach(() => readMeta.mockReset())

  // The tag read's cache answers by the date Surco remembered for the file. A genre changed in
  // Music while Surco was closed would be answered with the old read and kept under the file's
  // new stamp, so no later sweep would read the file again.
  it('reads the tags of the file as it is on disk now, not as its remembered date had them', async () => {
    const onDisk = { date: 2, genre: 'House' }
    let remembered = 1
    const cached: Record<number, string> = { 1: 'Techno' }
    readMeta.mockImplementation(async () => ({
      tags: tags(cached[remembered] ?? onDisk.genre),
    }))
    const deps = tagIndexDeps({
      fresh: async () => {
        remembered = onDisk.date
        return remembered
      },
    })
    expect(await deps.read('/m/a.aiff')).toEqual(tags('House'))
  })

  it('reads nothing of a file that failed to read or is gone', async () => {
    const deps = tagIndexDeps({ fresh: async () => 1 })
    readMeta.mockResolvedValueOnce({ tags: {}, failed: true })
    expect(await deps.read('/m/a.aiff')).toBeNull()
    readMeta.mockResolvedValueOnce({ tags: {}, failed: true, missing: true })
    expect(await deps.read('/m/a.aiff')).toBeNull()
  })
})
