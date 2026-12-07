// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TrackCover } from './TrackCover'

const readCover = vi.fn()

function draw(...paths: (string | null)[]) {
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      {paths.map((path, i) => {
        const testid = `cover-${i}`
        return <TrackCover key={testid} path={path} size={48} radius={6} testid={testid} />
      })}
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  readCover.mockReset()
  ;(window as unknown as { api: unknown }).api = { readCover }
})
afterEach(cleanup)

describe('TrackCover', () => {
  it("draws the file's cover once it is read", async () => {
    // The mix shows collection tracks by their artwork, so the thumbnail must replace the gap.
    readCover.mockResolvedValue({ thumbUrl: 'surco://cover/x' })
    draw('/m/a.wav')
    await waitFor(() =>
      expect(screen.getByTestId('cover-0')).toHaveAttribute('data-loaded', 'true'),
    )
    expect(screen.getByTestId('cover-0').querySelector('img')).toHaveAttribute(
      'src',
      'surco://cover/x',
    )
  })

  it('holds a neutral square the same size when the file has none or the read fails', async () => {
    // A card must not change size when the cover turns out to be missing.
    readCover.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('boom'))
    draw('/m/none.wav', '/m/bad.wav')
    await waitFor(() => expect(readCover).toHaveBeenCalledTimes(2))
    for (const id of ['cover-0', 'cover-1']) {
      expect(screen.getByTestId(id)).toHaveStyle({ width: '48px', height: '48px' })
      expect(screen.getByTestId(id)).not.toHaveAttribute('data-loaded')
      expect(screen.getByTestId(id).querySelector('img')).toBeNull()
    }
  })

  it('reads each file once however many times it is drawn', async () => {
    // Reading a cover decodes the file's tags; the same track in two places must not repeat it.
    readCover.mockResolvedValue({ thumbUrl: 'surco://cover/x' })
    draw('/m/a.wav', '/m/a.wav')
    await waitFor(() =>
      expect(screen.getByTestId('cover-1')).toHaveAttribute('data-loaded', 'true'),
    )
    expect(readCover).toHaveBeenCalledTimes(1)
  })

  it('asks nothing for a track with no file', async () => {
    // An empty deck B has no path; reading null would hit the disk for nothing.
    draw(null)
    expect(screen.getByTestId('cover-0')).toHaveStyle({ width: '48px', height: '48px' })
    expect(readCover).not.toHaveBeenCalled()
  })

  // A new cover is a new picture that fades in on its own, not the old one swapped under it,
  // even when the new cover is already read; the same cover drawn again stays put, so nothing
  // flashes.
  it('draws a changed cover as a new image and keeps the same cover as it was', async () => {
    readCover.mockImplementation(async (path: string) => ({ thumbUrl: `surco://cover${path}` }))
    const client = new QueryClient()
    const tree = (path: string) => (
      <QueryClientProvider client={client}>
        <TrackCover path={path} size={48} radius={6} testid="cover" />
      </QueryClientProvider>
    )
    const { rerender } = render(tree('/a'))
    await waitFor(() => expect(screen.getByTestId('cover')).toHaveAttribute('data-loaded', 'true'))
    const first = screen.getByTestId('cover').querySelector('img') as HTMLImageElement
    fireEvent.load(first)
    rerender(tree('/a'))
    expect(screen.getByTestId('cover').querySelector('img')).toBe(first)
    client.setQueryData(['mix-cover', '/b'], { thumbUrl: 'surco://cover/b' })
    rerender(tree('/b'))
    expect(screen.getByTestId('cover').querySelector('img')).toHaveAttribute(
      'src',
      'surco://cover/b',
    )
    expect(screen.getByTestId('cover').querySelector('img')).not.toBe(first)
  })

  // A cover the picture already showed comes back at once when its row is drawn again, as a long
  // list does on scrolling: fading it in from nothing every time read as a flash.
  it('draws a cover already shown at full opacity when it is mounted again', async () => {
    readCover.mockResolvedValue({ thumbUrl: 'surco://cover/again' })
    const client = new QueryClient()
    const tree = (
      <QueryClientProvider client={client}>
        <TrackCover path="/again" size={48} radius={6} testid="cover" />
      </QueryClientProvider>
    )
    const first = render(tree)
    await waitFor(() => expect(screen.getByTestId('cover')).toHaveAttribute('data-loaded', 'true'))
    const img = () => screen.getByTestId('cover').querySelector('img') as HTMLImageElement
    expect(img()).toHaveAttribute('data-shown', 'false')
    fireEvent.load(img())
    expect(img()).toHaveAttribute('data-shown', 'true')
    first.unmount()
    render(tree)
    expect(img()).toHaveAttribute('data-shown', 'true')
  })
})
