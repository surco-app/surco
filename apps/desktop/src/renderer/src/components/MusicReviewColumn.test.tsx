// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { MusicReviewEntry } from '../../../shared/types'
import { installApi } from '../test/api'
import {
  MusicReviewColumn,
  MusicReviewDetailPane,
  MusicReviewProvider,
  MusicReviewToolbarAction,
} from './MusicReviewColumn'

const entry = (persistentId: string, durationSec: number): MusicReviewEntry => ({
  persistentId,
  title: 'Song',
  artist: 'Ann',
  albumArtist: '',
  album: '',
  genre: '',
  durationSec,
})

function setApi() {
  installApi({
    loadMusicReview: vi
      .fn<Api['loadMusicReview']>()
      .mockResolvedValue([entry('P', 200), entry('Q', 201)]),
    removeMusicDuplicate: vi.fn<Api['removeMusicDuplicate']>().mockResolvedValue({
      outcome: 'removed',
      playlists: 0,
      fileTrashed: true,
      pair: { from: '/m/Q.aiff', to: '/m/P.aiff', shared: false },
    }),
    appleMusicEntryLocation: vi
      .fn<Api['appleMusicEntryLocation']>()
      .mockImplementation(async (id) => `/m/${id}.aiff`),
    replaceDuplicatesInLibraries: vi
      .fn<Api['replaceDuplicatesInLibraries']>()
      .mockResolvedValue([
        { from: '/m/Q.aiff', fileTrashed: true, keptForLibrary: false, serato: 'repointed' },
      ]),
    libraryStatus: vi.fn<Api['libraryStatus']>().mockResolvedValue({
      rekordbox: { enabled: false, found: false },
      engine: { enabled: false, found: false },
      traktor: { enabled: false, found: false },
      serato: { enabled: true, found: true },
      virtualdj: { enabled: false, found: false },
    }),
    onMusicFixProgress: vi.fn<Api['onMusicFixProgress']>().mockReturnValue(() => {}),
    tagSyncPrograms: vi.fn<Api['tagSyncPrograms']>().mockResolvedValue([]),
  })
}

describe('MusicReviewProvider', () => {
  beforeEach(setApi)

  // The DJ tab open beside the review still listed the removed copy in its crate: a DJ
  // checking the result saw the duplicate there until the window lost and took back focus.
  it('reads the DJ tabs again once a removed copy moved onto the kept one in a library', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(['source-playlist', 'serato', 'Bodas'], ['/m/Q.aiff'])
    client.setQueryData(['source-tree', 'serato'], [])
    render(
      <QueryClientProvider client={client}>
        <MusicReviewProvider
          open
          applyingRef={{ current: false }}
          filter="duplicates"
          ignored={[]}
          saveIgnored={vi.fn()}
          onFilesChanged={vi.fn()}
        >
          <MusicReviewToolbarAction busy={false} />
          <MusicReviewColumn onClose={vi.fn()} busy={false} />
          <MusicReviewDetailPane
            sync={{
              rekordbox: false,
              traktor: false,
              engine: false,
              serato: true,
              virtualdj: false,
            }}
            onClose={vi.fn()}
            onOpenTrack={vi.fn()}
          />
        </MusicReviewProvider>
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByTestId('music-review-row'))
    fireEvent.click(await screen.findByTestId('music-review-stage'))
    fireEvent.click(await screen.findByTestId('music-review-apply'))
    fireEvent.click(await screen.findByTestId('music-review-confirm-apply'))

    await screen.findByTestId('music-review-continue')
    await waitFor(() => {
      expect(client.getQueryState(['source-playlist', 'serato', 'Bodas'])?.isInvalidated).toBe(true)
      expect(client.getQueryState(['source-tree', 'serato'])?.isInvalidated).toBe(true)
    })
  })

  // The list keeps its layers to itself: a dialog drawn inside it sat under the detail's
  // sticky titles, which showed through it. Out of the app's root it would leave the toasts
  // inert, and their Undo has to stay pressable.
  it('draws its dialogs outside the list and leaves the toasts live', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <div data-testid="app">
          <MusicReviewProvider
            open
            applyingRef={{ current: false }}
            filter="duplicates"
            ignored={[]}
            saveIgnored={vi.fn()}
            onFilesChanged={vi.fn()}
          >
            <MusicReviewToolbarAction busy={false} />
            <div data-testid="list">
              <MusicReviewColumn onClose={vi.fn()} busy={false} />
            </div>
            <MusicReviewDetailPane
              sync={{
                rekordbox: false,
                traktor: false,
                engine: false,
                serato: true,
                virtualdj: false,
              }}
              onClose={vi.fn()}
              onOpenTrack={vi.fn()}
            />
          </MusicReviewProvider>
          <div data-above-modals data-testid="toasts" />
        </div>
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByTestId('music-review-row'))
    fireEvent.click(await screen.findByTestId('music-review-stage'))
    fireEvent.click(await screen.findByTestId('music-review-apply'))

    const dialog = await screen.findByTestId('music-review-confirm')
    expect(screen.getByTestId('list').contains(dialog)).toBe(false)
    expect(screen.getByTestId('list').hasAttribute('inert')).toBe(true)
    expect(screen.getByTestId('toasts').closest('[inert]')).toBeNull()
  })
})
