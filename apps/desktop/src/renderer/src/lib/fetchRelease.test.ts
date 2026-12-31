// @vitest-environment jsdom
import { onlineManager } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SearchResult } from '../../../shared/types'
import { fetchRelease, releaseQueryOptions } from './fetchRelease'
import { createQueryClient } from './queryClient'

function setApi(getRelease: ReturnType<typeof vi.fn>): void {
  ;(window as unknown as { api: unknown }).api = { getRelease }
}

afterEach(() => {
  vi.restoreAllMocks()
  onlineManager.setOnline(true)
})

const base = { provider: 'discogs', title: 'A Release' } as const

describe('fetchRelease', () => {
  // Bandcamp's parsed release id can differ from the row's autocomplete id, so a result
  // that carries a page URL must be re-fetched by that URL — using the id would load the
  // wrong (or no) release.
  it('addresses a result by its page URL when it has one', async () => {
    const getRelease = vi.fn().mockResolvedValue({ tracklist: [] })
    setApi(getRelease)
    const result = { ...base, id: 7, releaseUrl: 'https://x.bandcamp.com/album/y' } as SearchResult
    await fetchRelease(result, 'low')
    expect(getRelease).toHaveBeenCalledWith('https://x.bandcamp.com/album/y', 'discogs', 'low')
  })

  // Discogs results have no URL; they are id-addressable, so the id is the fallback.
  it('falls back to the id when there is no URL, carrying the priority through', async () => {
    const getRelease = vi.fn().mockResolvedValue({ tracklist: [] })
    setApi(getRelease)
    const result = { ...base, id: 42 } as SearchResult
    await fetchRelease(result, 'high')
    expect(getRelease).toHaveBeenCalledWith(42, 'discogs', 'high')
  })

  // Every search, by hand or automatic, loads here. Left closed, the songs under an index row
  // were missing from the tracklist and no file could match them.
  it('lists the tracks a release files under an index row', async () => {
    const tracks = [
      { position: '1', title: 'Allegro' },
      { position: '2', title: 'Adagio' },
    ]
    const tracklist = [{ position: '', title: 'Sonata', sub_tracks: tracks }]
    setApi(vi.fn().mockResolvedValue({ tracklist }))
    const release = await fetchRelease({ ...base, id: 42 } as SearchResult, 'high')
    expect(release.tracklist).toEqual(tracks)
  })
})

// A track opens the release it was matched to with one load, and nothing asks for it again:
// failing at once without a connection would leave it unopened when the network returns.
it('waits for the connection to load a release', async () => {
  const getRelease = vi.fn().mockResolvedValue({ id: 7, tracklist: [] })
  setApi(getRelease)
  const client = createQueryClient()
  client.mount()
  onlineManager.setOnline(false)

  const loading = client.fetchQuery(
    releaseQueryOptions({ provider: 'discogs', id: 7, title: '' }, 'high'),
  )
  await Promise.resolve()
  expect(getRelease).not.toHaveBeenCalled()
  onlineManager.setOnline(true)

  await expect(loading).resolves.toMatchObject({ id: 7 })
  client.unmount()
})
