import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TrackMetadata } from '../shared/types'

const readMeta = vi.fn()
const readMetaLight = vi.fn()
vi.mock('./ffmpeg', () => ({
  readMeta: (...args: unknown[]) => readMeta(...args),
  readMetaLight: (...args: unknown[]) => readMetaLight(...args),
}))

import { tagIndexDeps } from './tagIndexWiring'

const tags = (genre: string) => ({ genre }) as TrackMetadata

describe('tagIndexDeps', () => {
  beforeEach(() => {
    readMeta.mockReset()
    readMetaLight.mockReset()
  })

  // The import read also extracts each cover and keeps it in the analysis cache: for a whole
  // collection, a second process per track and gigabytes that push the DJ's own reads out.
  it('reads the tags without the cover the import read extracts and caches', async () => {
    readMeta.mockResolvedValue({ tags: tags('Techno'), cover: 'data:image/jpeg;base64,AAAA' })
    readMetaLight.mockResolvedValue({ tags: tags('Techno'), cover: null, partial: true })
    const deps = tagIndexDeps({ current: async () => 1 })
    expect(await deps.read('/m/a.aiff')).toEqual(tags('Techno'))
    expect(readMeta).not.toHaveBeenCalled()
  })

  // The tag read's cache answers by the date Surco remembered for the file. A genre changed in
  // Music while Surco was closed would be answered with the old read and kept under the file's
  // new stamp, so no later sweep would read the file again.
  it('reads the tags of the file as it is on disk now, not as its remembered date had them', async () => {
    const onDisk = { date: 2, genre: 'House' }
    let remembered = 1
    const cached: Record<number, string> = { 1: 'Techno' }
    readMetaLight.mockImplementation(async () => ({
      tags: tags(cached[remembered] ?? onDisk.genre),
    }))
    const deps = tagIndexDeps({
      current: async () => {
        remembered = onDisk.date
        return remembered
      },
    })
    expect(await deps.read('/m/a.aiff')).toEqual(tags('House'))
  })

  it('reads nothing of a file that failed to read or is gone', async () => {
    const deps = tagIndexDeps({ current: async () => 1 })
    readMetaLight.mockResolvedValueOnce({ tags: {}, failed: true })
    expect(await deps.read('/m/a.aiff')).toBeNull()
    readMetaLight.mockResolvedValueOnce({ tags: {}, failed: true, missing: true })
    expect(await deps.read('/m/a.aiff')).toBeNull()
  })
})
