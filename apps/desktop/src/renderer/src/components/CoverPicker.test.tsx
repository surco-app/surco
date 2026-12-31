// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { Release } from '../../../shared/types'
import i18n from '../i18n'
import type { TrackItem } from '../types'
import { CoverPicker } from './CoverPicker'

const api = {
  // The drag-prepare effect runs on mount whenever a cover is present.
  prepareCoverDrag: vi.fn<Api['prepareCoverDrag']>().mockResolvedValue(null),
  copyCoverImage: vi.fn<Api['copyCoverImage']>().mockResolvedValue(true),
  pasteCoverImage: vi.fn<Api['pasteCoverImage']>().mockResolvedValue(null),
  // A browser-dragged image is resolved in main; default to "no usable image found".
  resolveDraggedCover: vi.fn<Api['resolveDraggedCover']>().mockResolvedValue(null),
  // The paste affordance checks the clipboard on mount/focus; default to empty so the
  // button is absent unless a test opts in.
  hasClipboardImage: vi.fn<Api['hasClipboardImage']>().mockResolvedValue(false),
  onWindowFocus: vi.fn(() => () => {}),
  getPathForFile: vi.fn(),
  startCoverDrag: vi.fn(),
  exportCover: vi.fn(),
}

beforeEach(() => {
  ;(window as unknown as { api: unknown }).api = api
  vi.clearAllMocks()
})
afterEach(cleanup)

function item(over: Partial<TrackItem> = {}): TrackItem {
  return {
    inputPath: '/music/a.flac',
    fileName: 'a.flac',
    query: '',
    status: 'idle',
    listLabel: 'a.flac',
    meta: {} as TrackItem['meta'],
    ...over,
  } as TrackItem
}

function renderPicker(over: Partial<TrackItem> = {}) {
  const onChange = vi.fn()
  const onApplyCoverAll = vi.fn()
  render(
    <CoverPicker
      item={item(over)}
      isMulti={false}
      selectedTracks={undefined}
      release={null}
      coverDims={null}
      setCoverDims={vi.fn()}
      onChange={onChange}
      onApplyCoverAll={onApplyCoverAll}
    />,
  )
  return { onChange, onApplyCoverAll }
}

describe('CoverPicker copy/paste', () => {
  // The action bar renders one button per action; a duplicate export icon shipped once,
  // so this guards each action appears exactly once on a filled single-track cover.
  it('renders each cover action exactly once', () => {
    renderPicker({ coverUrl: 'http://img/cover.jpg' })
    expect(screen.getAllByTestId('cover-copy')).toHaveLength(1)
    expect(screen.getAllByTestId('cover-paste')).toHaveLength(1)
    expect(screen.getAllByTestId('cover-export')).toHaveLength(1)
    expect(screen.getAllByTestId('cover-remove')).toHaveLength(1)
  })

  // Copying writes the artwork to the system clipboard so it can be pasted onto
  // another track — the source is resolved the same way an export or drag-out is.
  it('copies the artwork to the clipboard from its source on the copy button', () => {
    renderPicker({ coverUrl: 'http://img/cover.jpg' })
    fireEvent.click(screen.getByTestId('cover-copy'))
    expect(api.copyCoverImage).toHaveBeenCalledWith({
      coverUrl: 'http://img/cover.jpg',
      coverPath: undefined,
    })
  })

  // Cmd/Ctrl+C is the gesture the user asked for; it must work without clicking the
  // cover (a click opens the lightbox), so it's gated on hovering the well instead.
  it('copies with Cmd+C while the cover is hovered', () => {
    renderPicker({ coverUrl: 'http://img/cover.jpg' })
    fireEvent.mouseEnter(screen.getByTestId('cover-dropzone'))
    fireEvent.keyDown(document, { key: 'c', metaKey: true })
    expect(api.copyCoverImage).toHaveBeenCalledWith({
      coverUrl: 'http://img/cover.jpg',
      coverPath: undefined,
    })
  })

  // A keyboard user never hovers, so the shortcut was mouse-only: with focus on the
  // cover itself (or its action bar) Cmd+C must lift the artwork just the same.
  it('copies with Cmd+C while keyboard focus is inside the cover well', () => {
    renderPicker({ coverUrl: 'http://img/cover.jpg' })
    screen.getByTestId('cover-zoom').focus()
    fireEvent.keyDown(document, { key: 'c', metaKey: true })
    expect(api.copyCoverImage).toHaveBeenCalledWith({
      coverUrl: 'http://img/cover.jpg',
      coverPath: undefined,
    })
  })

  it('pastes with Cmd+V while keyboard focus is on the empty well', async () => {
    api.pasteCoverImage.mockResolvedValue({
      coverUrl: 'data:image/png;base64,AAAA',
      coverPath: '/tmp/paste/cover.png',
    })
    const { onChange } = renderPicker()
    screen.getByTestId('cover-pick').focus()
    fireEvent.keyDown(document, { key: 'v', metaKey: true })
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({
        coverUrl: 'data:image/png;base64,AAAA',
        coverPath: '/tmp/paste/cover.png',
        coverRemoved: false,
      }),
    )
  })

  // Text selected elsewhere is what the user means to copy, even with the pointer resting
  // on the cover; taking ⌘C for the artwork would lose it.
  it('leaves Cmd+C to a text selection while the cover is hovered', () => {
    renderPicker({ coverUrl: 'http://img/cover.jpg' })
    const text = document.createElement('p')
    text.textContent = 'Your Love'
    document.body.append(text)
    const range = document.createRange()
    range.selectNodeContents(text)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    fireEvent.mouseEnter(screen.getByTestId('cover-dropzone'))
    const notPrevented = fireEvent.keyDown(document, { key: 'c', metaKey: true })
    window.getSelection()?.removeAllRanges()
    text.remove()
    expect(api.copyCoverImage).not.toHaveBeenCalled()
    expect(notPrevented).toBe(true)
  })

  // A selection is only something to copy: with text selected somewhere, ⌘V over the
  // cover still means pasting the artwork, as it does with nothing selected.
  it('pastes with Cmd+V over the hovered cover while text is selected elsewhere', async () => {
    api.pasteCoverImage.mockResolvedValue({
      coverUrl: 'data:image/png;base64,AAAA',
      coverPath: '/tmp/paste/cover.png',
    })
    const { onChange } = renderPicker({ coverUrl: 'http://img/cover.jpg' })
    const text = document.createElement('p')
    text.textContent = 'Your Love'
    document.body.append(text)
    const range = document.createRange()
    range.selectNodeContents(text)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    fireEvent.mouseEnter(screen.getByTestId('cover-dropzone'))
    fireEvent.keyDown(document, { key: 'v', metaKey: true })
    window.getSelection()?.removeAllRanges()
    text.remove()
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({
        coverUrl: 'data:image/png;base64,AAAA',
        coverPath: '/tmp/paste/cover.png',
        coverRemoved: false,
      }),
    )
  })

  // Gating on hover keeps the shortcut from hijacking a normal Cmd+C the user means
  // for selected text elsewhere in the app.
  it('ignores Cmd+C when the pointer is not over the cover', () => {
    renderPicker({ coverUrl: 'http://img/cover.jpg' })
    fireEvent.keyDown(document, { key: 'c', metaKey: true })
    expect(api.copyCoverImage).not.toHaveBeenCalled()
  })

  // Pasting reads the clipboard image and applies it as this track's artwork, the
  // other half of "copy here, paste there".
  it('pastes a clipboard image onto the track as its new artwork', async () => {
    api.pasteCoverImage.mockResolvedValue({
      coverUrl: 'data:image/png;base64,AAAA',
      coverPath: '/tmp/paste/cover.png',
    })
    const { onChange } = renderPicker({ coverUrl: 'http://img/cover.jpg' })
    fireEvent.mouseEnter(screen.getByTestId('cover-dropzone'))
    fireEvent.keyDown(document, { key: 'v', metaKey: true })
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({
        coverUrl: 'data:image/png;base64,AAAA',
        coverPath: '/tmp/paste/cover.png',
        coverRemoved: false,
      }),
    )
  })

  // An empty clipboard (nothing copied yet) leaves the track untouched rather than
  // clearing the artwork.
  it('leaves the artwork untouched when the clipboard holds no image', async () => {
    api.pasteCoverImage.mockResolvedValue(null)
    api.hasClipboardImage.mockResolvedValue(false)
    const { onChange } = renderPicker({ coverUrl: 'http://img/cover.jpg' })
    fireEvent.mouseEnter(screen.getByTestId('cover-dropzone'))
    fireEvent.keyDown(document, { key: 'v', metaKey: true })
    await Promise.resolve()
    expect(onChange).not.toHaveBeenCalled()
  })

  // The paste button only exists when there's an image to paste — the user's question:
  // "how do I paste it?" Discoverable button, not a hidden shortcut.
  it('shows a paste button when the clipboard holds an image and pastes onto the track', async () => {
    api.hasClipboardImage.mockResolvedValue(true)
    api.pasteCoverImage.mockResolvedValue({
      coverUrl: 'data:image/png;base64,BBBB',
      coverPath: '/tmp/paste/cover.png',
    })
    const { onChange } = renderPicker({ coverUrl: 'http://img/cover.jpg' })
    fireEvent.click(await screen.findByTestId('cover-paste'))
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({
        coverUrl: 'data:image/png;base64,BBBB',
        coverPath: '/tmp/paste/cover.png',
        coverRemoved: false,
      }),
    )
  })

  // With nothing on the clipboard the paste button stays in place but disabled, so the
  // bar never shifts as an icon pops in and out.
  it('disables the paste button when the clipboard has no image', async () => {
    api.hasClipboardImage.mockResolvedValue(false)
    renderPicker({ coverUrl: 'http://img/cover.jpg' })
    // Let the on-mount clipboard check settle before asserting it stayed disabled.
    await waitFor(() => expect(api.hasClipboardImage).toHaveBeenCalled())
    expect(screen.getByTestId('cover-paste')).toHaveAttribute('aria-disabled', 'true')
  })

  // A greyed button with no word on why reads as broken. Disabled for real, it also took no
  // hover, so its own tooltip could never say it either.
  it('says on hover that the clipboard holds no image', async () => {
    api.hasClipboardImage.mockResolvedValue(false)
    renderPicker({ coverUrl: 'http://img/cover.jpg' })
    await waitFor(() => expect(api.hasClipboardImage).toHaveBeenCalled())
    vi.useFakeTimers()
    try {
      const paste = screen.getByTestId('cover-paste')
      for (const type of ['pointerenter', 'pointermove']) {
        paste.dispatchEvent(new MouseEvent(type, { clientX: 10, clientY: 10, bubbles: true }))
      }
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByRole('tooltip')).toHaveTextContent('No image in the clipboard')
      fireEvent.click(paste)
      expect(api.pasteCoverImage).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  // A track with no artwork can still receive a paste — the button shows over the empty
  // drop well too, so copying from one track onto untagged ones works.
  it('offers the paste button on a coverless track', async () => {
    api.hasClipboardImage.mockResolvedValue(true)
    renderPicker({})
    expect(await screen.findByTestId('cover-paste')).toBeInTheDocument()
  })
})

// The action bar fades in on hover, but its buttons are Tab stops, "Remove" among them:
// a keyboard user landed on invisible buttons and could delete the artwork without ever
// seeing what they pressed. Focus inside the well has to reveal the bar as hover does.
describe('CoverPicker remove keeps focus', () => {
  // "Remove" lives in the bar of a cover that the click takes away, so the button
  // unmounts under the keyboard user's focus and drops them on the body. The empty well
  // that replaces it is the natural next step: pick or paste new artwork.
  it('moves focus to the empty well once the artwork is removed', () => {
    const onChange = vi.fn()
    const props = {
      isMulti: false,
      selectedTracks: undefined,
      release: null,
      coverDims: null,
      setCoverDims: vi.fn(),
      onChange,
    }
    const { rerender } = render(
      <CoverPicker item={item({ coverUrl: 'http://img/cover.jpg' })} {...props} />,
    )
    const remove = screen.getByTestId('cover-remove')
    remove.focus()
    fireEvent.click(remove)
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ coverRemoved: true }))
    rerender(<CoverPicker item={item({ coverRemoved: true })} {...props} />)
    expect(screen.getByTestId('cover-pick')).toHaveFocus()
  })
})

describe('CoverPicker resolution readout', () => {
  function renderWithDims(w: number, h: number): void {
    render(
      <CoverPicker
        item={item({ coverUrl: 'http://img/cover.jpg' })}
        isMulti={false}
        selectedTracks={undefined}
        release={null}
        coverDims={{ w, h }}
        setCoverDims={vi.fn()}
        onChange={vi.fn()}
      />,
    )
  }

  // The amber dot is the only sign the artwork is too small for a DJ library, and a color
  // alone reaches neither a screen reader nor someone who can't tell amber from green.
  it('names a low-resolution cover in words next to its size', () => {
    renderWithDims(255, 255)
    expect(within(screen.getByTestId('cover-resolution')).getByText('Low resolution')).toBeTruthy()
    // The triangle of every other warning, told apart from the round one without its colour.
    expect(screen.getByTestId('cover-quality-dot')).toHaveAttribute('data-shape', 'triangle')
  })

  // The size line arrives after the image loads; without its row reserved the stars
  // underneath jumped down when it appeared.
  it('keeps the size row in place before the size is known, without the dot', () => {
    render(
      <CoverPicker
        item={item({ coverUrl: 'http://img/cover.jpg' })}
        isMulti={false}
        selectedTracks={undefined}
        release={null}
        coverDims={null}
        setCoverDims={vi.fn()}
        onChange={vi.fn()}
      />,
    )
    const row = screen.getByTestId('cover-resolution')
    expect(within(row).queryByTestId('cover-quality-dot')).toBeNull()
    expect(row).toHaveTextContent('')
  })

  it('shows the dot and the size once they are measured', () => {
    renderWithDims(600, 600)
    const row = screen.getByTestId('cover-resolution')
    expect(within(row).getByTestId('cover-quality-dot')).toBeTruthy()
    expect(row).toHaveTextContent('600 × 600 px')
  })

  it('adds no warning to a cover that is large enough', () => {
    renderWithDims(600, 600)
    expect(within(screen.getByTestId('cover-resolution')).queryByText('Low resolution')).toBeNull()
  })
})

describe('CoverPicker while the tags are read', () => {
  // On a NAS the tag read takes seconds; inviting the user to add artwork before Surco
  // knows whether the file carries one reads as "this track has no cover".
  it('shows a placeholder instead of the add-artwork invitation until the tags are read', () => {
    renderPicker({ loadingMeta: true })
    expect(screen.getByTestId('cover-skeleton')).toBeInTheDocument()
    expect(screen.queryByTestId('cover-pick')).not.toBeInTheDocument()
    expect(screen.queryByText('Drag or click to add artwork')).not.toBeInTheDocument()
  })

  // A library row is read first without its artwork: for a second every track of the library
  // asked for a cover it had, and the cover then pushed its size line down.
  it('waits for the artwork of a row read without it, instead of asking for one', () => {
    renderPicker({ metaPartial: true })
    expect(screen.getByTestId('cover-skeleton')).toBeInTheDocument()
    expect(screen.queryByTestId('cover-pick')).not.toBeInTheDocument()
  })

  it('shows the artwork the library already gave while the file is still to be read', () => {
    renderPicker({ metaPartial: true, coverUrl: 'data:image/png;base64,AA' })
    expect(screen.queryByTestId('cover-skeleton')).not.toBeInTheDocument()
    expect(screen.getByTestId('cover-preview')).toBeInTheDocument()
  })

  it('stops waiting for a file that cannot be read, or whose cover was taken off', () => {
    renderPicker({ metaPartial: true, artUnreadable: true })
    expect(screen.getByTestId('cover-pick')).toBeInTheDocument()
    cleanup()
    renderPicker({ metaPartial: true, coverRemoved: true })
    expect(screen.getByTestId('cover-pick')).toBeInTheDocument()
  })

  it('invites the user to add artwork once the read finds none', () => {
    renderPicker({ loadingMeta: false })
    expect(screen.queryByTestId('cover-skeleton')).not.toBeInTheDocument()
    expect(screen.getByTestId('cover-pick')).toBeInTheDocument()
  })
})

describe('CoverPicker drag and counter', () => {
  const release = {
    id: 1,
    title: 'Album',
    images: [{ uri: 'http://a/1.jpg' }, { uri: 'http://a/2.jpg' }],
  } as unknown as React.ComponentProps<typeof CoverPicker>['release']

  function renderWithRelease(over: Partial<TrackItem> = {}) {
    const onChange = vi.fn()
    render(
      <CoverPicker
        item={item(over)}
        isMulti={false}
        selectedTracks={undefined}
        release={release}
        coverDims={null}
        setCoverDims={vi.fn()}
        onChange={onChange}
        onApplyCoverAll={vi.fn()}
      />,
    )
    return { onChange }
  }

  // An image dragged from a browser arrives as URLs with no File. Main resolves them to
  // the first real image — a CSP-safe data-URL preview plus a local path — which we apply
  // like a picked file. A raw remote URL would render as a broken thumbnail under the CSP.
  it('resolves an image dragged from a browser and applies it as the cover', async () => {
    api.resolveDraggedCover.mockResolvedValueOnce({
      coverUrl: 'data:image/jpeg;base64,AAAA',
      coverPath: '/tmp/cover.jpg',
    })
    const onChange = vi.fn()
    render(
      <CoverPicker
        item={item()}
        isMulti={false}
        selectedTracks={undefined}
        release={null}
        coverDims={null}
        setCoverDims={vi.fn()}
        onChange={onChange}
        onApplyCoverAll={vi.fn()}
      />,
    )
    fireEvent.drop(screen.getByTestId('cover-dropzone'), {
      dataTransfer: {
        files: [],
        getData: (t: string) => (t === 'text/uri-list' ? 'https://img.example/cover.jpg' : ''),
      },
    })
    await waitFor(() =>
      expect(api.resolveDraggedCover).toHaveBeenCalledWith(['https://img.example/cover.jpg']),
    )
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({
          coverUrl: 'data:image/jpeg;base64,AAAA',
          coverPath: '/tmp/cover.jpg',
          coverRemoved: false,
        }),
      ),
    )
  })

  // A browser image takes seconds to fetch. Moving to the next track meanwhile unmounts
  // this picker, and the late cover used to land on whatever track was selected by then.
  it('drops a dragged cover that resolves after the track was left', async () => {
    let resolve: (v: { coverUrl: string; coverPath: string }) => void = () => {}
    api.resolveDraggedCover.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r
      }),
    )
    const onChange = vi.fn()
    const { unmount } = render(
      <CoverPicker
        item={item()}
        isMulti={false}
        selectedTracks={undefined}
        release={null}
        coverDims={null}
        setCoverDims={vi.fn()}
        onChange={onChange}
        onApplyCoverAll={vi.fn()}
      />,
    )
    fireEvent.drop(screen.getByTestId('cover-dropzone'), {
      dataTransfer: {
        files: [],
        getData: (t: string) => (t === 'text/uri-list' ? 'https://img.example/cover.jpg' : ''),
      },
    })
    unmount()
    resolve({ coverUrl: 'data:image/jpeg;base64,AAAA', coverPath: '/tmp/cover.jpg' })
    await new Promise((r) => setTimeout(r, 0))
    expect(onChange).not.toHaveBeenCalled()
  })

  // A dead image takes seconds to give up. The one dropped after it is on the cover by then, and
  // «couldn't use that image» under it spoke of a cover that was fine.
  it('says nothing of a dragged image that fails once another was dropped', async () => {
    const answers: ((v: { coverUrl: string } | null) => void)[] = []
    api.resolveDraggedCover.mockImplementation(
      () =>
        new Promise((r) => {
          answers.push(r)
        }),
    )
    const onChange = vi.fn()
    const onDropFailed = vi.fn()
    render(
      <CoverPicker
        item={item()}
        isMulti={false}
        selectedTracks={undefined}
        release={null}
        coverDims={null}
        setCoverDims={vi.fn()}
        onChange={onChange}
        onApplyCoverAll={vi.fn()}
        onDropFailed={onDropFailed}
      />,
    )
    const drop = (url: string) =>
      fireEvent.drop(screen.getByTestId('cover-dropzone'), {
        dataTransfer: { files: [], getData: (t: string) => (t === 'text/uri-list' ? url : '') },
      })
    drop('https://img.example/dead.jpg')
    drop('https://img.example/slow.jpg')
    drop('https://img.example/good.jpg')
    answers[2]({ coverUrl: 'data:image/jpeg;base64,GOOD' })
    await waitFor(() => expect(onChange).toHaveBeenCalledOnce())
    answers[0](null)
    answers[1]({ coverUrl: 'data:image/jpeg;base64,OLD' })
    await new Promise((r) => setTimeout(r, 0))
    api.resolveDraggedCover.mockReset().mockResolvedValue(null)
    expect(onDropFailed).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledOnce()
  })

  // The handler's third shape, and the one no test reached: an inline `data:` image small
  // enough that main keeps it as a preview without writing a file, so coverPath comes back
  // undefined (api.ts declares it optional for exactly this). The preview must still be
  // applied — dropping it would leave the drop looking like it did nothing — and coverPath
  // must stay absent rather than arrive as an empty string, which downstream would read as
  // a real path to a file that was never written.
  it('applies a dragged image that resolved to a preview with no file on disk', async () => {
    api.resolveDraggedCover.mockResolvedValueOnce({ coverUrl: 'data:image/jpeg;base64,BBBB' })
    const onChange = vi.fn()
    render(
      <CoverPicker
        item={item()}
        isMulti={false}
        selectedTracks={undefined}
        release={null}
        coverDims={null}
        setCoverDims={vi.fn()}
        onChange={onChange}
        onApplyCoverAll={vi.fn()}
      />,
    )
    fireEvent.drop(screen.getByTestId('cover-dropzone'), {
      dataTransfer: {
        files: [],
        getData: (t: string) => (t === 'text/uri-list' ? 'https://img.example/inline.jpg' : ''),
      },
    })
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    const patch = onChange.mock.calls[0][0]
    expect(patch.coverUrl).toBe('data:image/jpeg;base64,BBBB')
    expect(patch.coverPath).toBeUndefined()
  })

  // A drag whose URLs resolve to no real image (a link to a page, not a picture) must
  // leave the artwork untouched rather than apply a broken cover or raise an error.
  it('leaves the artwork untouched when no dragged URL resolves to an image', async () => {
    api.resolveDraggedCover.mockResolvedValueOnce(null)
    const onChange = vi.fn()
    render(
      <CoverPicker
        item={item()}
        isMulti={false}
        selectedTracks={undefined}
        release={null}
        coverDims={null}
        setCoverDims={vi.fn()}
        onChange={onChange}
        onApplyCoverAll={vi.fn()}
      />,
    )
    fireEvent.drop(screen.getByTestId('cover-dropzone'), {
      dataTransfer: {
        files: [],
        getData: (t: string) => (t === 'text/uri-list' ? 'https://a-page.example/article' : ''),
      },
    })
    await waitFor(() => expect(api.resolveDraggedCover).toHaveBeenCalled())
    expect(onChange).not.toHaveBeenCalled()
  })

  // A browser-dragged URL ffmpeg can't decode makes the drag-out prepare reject. That
  // failure is best-effort — drag-out just stays unavailable — so it must be swallowed,
  // never escape as an unhandled rejection that the app surfaces as a red error toast.
  it('swallows a failed drag-out prepare instead of letting it surface', async () => {
    api.prepareCoverDrag.mockRejectedValueOnce(new Error('ffmpeg: No JPEG data found in image'))
    renderWithRelease({ coverUrl: 'https://img.example/broken.jpg' })
    await waitFor(() => expect(api.prepareCoverDrag).toHaveBeenCalled())
    // Let the rejected prepare promise settle; without a .catch this is an unhandled
    // rejection, which Vitest fails the run on.
    await act(async () => {})
    fireEvent.dragStart(screen.getByTestId('cover-preview'))
    expect(api.startCoverDrag).not.toHaveBeenCalled()
  })

  // After deleting the cover the choices remain (so the arrows can step back into them),
  // but nothing is selected: the counter must read "0/2", never a stray "–/2".
  it('shows 0/N in the counter when no cover is selected', () => {
    renderWithRelease({ coverUrl: undefined })
    expect(screen.getByTestId('cover-image-count')).toHaveTextContent('0/2')
  })

  // Until the tags are read Surco doesn't know whether the file has its own art, so an
  // arrow pressed then would swap in a release image over a cover the user never saw.
  it('hides the arrows while the track tags are still being read', () => {
    renderWithRelease({ coverUrl: undefined, loadingMeta: true })
    expect(screen.queryByTestId('cover-image-picker')).not.toBeInTheDocument()
  })

  // A file with no art and a release with a single image: the arrows are the only way
  // to bring that image in, so they must show even with just one choice.
  it('offers the arrows for a single release image when the track has no artwork', () => {
    const one = {
      id: 3,
      title: 'Album',
      images: [{ uri: 'http://a/1.jpg' }],
    } as unknown as React.ComponentProps<typeof CoverPicker>['release']
    const onChange = vi.fn()
    render(
      <CoverPicker
        item={item({ coverUrl: undefined })}
        isMulti={false}
        selectedTracks={undefined}
        release={one}
        coverDims={null}
        setCoverDims={vi.fn()}
        onChange={onChange}
        onApplyCoverAll={vi.fn()}
      />,
    )
    expect(screen.getByTestId('cover-image-count')).toHaveTextContent('0/1')
    fireEvent.click(screen.getByTestId('cover-next'))
    expect(onChange).toHaveBeenLastCalledWith(
      { coverUrl: 'http://a/1.jpg', coverPath: undefined, coverRemoved: false },
      { group: expect.any(String) },
    )
  })

  // "2/4" read aloud is "two slash four", which says nothing about what is being counted
  // between the previous and next image buttons; the counter needs its words.
  it('reads the counter as the image position among the choices', () => {
    renderWithRelease({ coverUrl: 'http://a/2.jpg' })
    expect(within(screen.getByTestId('cover-image-picker')).getByText('Image 2 of 2')).toBeTruthy()
  })

  // A dropped image is none of the choices, so the stepper counts it as none of them.
  it('reads the counter as none picked when the cover is none of the choices', () => {
    renderWithRelease({ coverUrl: 'blob:dropped' })
    expect(
      within(screen.getByTestId('cover-image-picker')).getByText('None of the 2 images picked'),
    ).toBeTruthy()
  })

  // Discogs often returns the same image under several entries (a primary plus secondaries
  // that point at the same resource). Pushing each entry as its own choice left the stepper
  // cycling through identical-looking slots, so the user clicked next and the cover didn't
  // change. The choices are deduped by uri, so each distinct cover is one slot.
  it('does not repeat a release image that appears more than once', () => {
    const dupRelease = {
      id: 2,
      title: 'Album',
      images: [{ uri: 'http://a/1.jpg' }, { uri: 'http://a/1.jpg' }, { uri: 'http://a/2.jpg' }],
    } as unknown as React.ComponentProps<typeof CoverPicker>['release']
    render(
      <CoverPicker
        item={item({ coverUrl: undefined })}
        isMulti={false}
        selectedTracks={undefined}
        release={dupRelease}
        coverDims={null}
        setCoverDims={vi.fn()}
        onChange={vi.fn()}
        onApplyCoverAll={vi.fn()}
      />,
    )
    // Three image entries, two distinct covers — the duplicate collapses to one slot.
    expect(screen.getByTestId('cover-image-count')).toHaveTextContent('0/2')
  })

  // The metadata read fills embeddedCover asynchronously; clicking a row right after
  // import mounts the picker before it lands. The original's slot must still appear once
  // the read delivers it — captured only at mount, a one-image release left a single
  // choice and no arrows, so the user couldn't step between their art and the release's.
  it('adds the original slot when the embedded cover arrives after mount', () => {
    const oneImageRelease = {
      id: 3,
      title: 'Album',
      images: [{ uri: 'http://a/1.jpg' }],
    } as unknown as React.ComponentProps<typeof CoverPicker>['release']
    const props = {
      isMulti: false,
      selectedTracks: undefined,
      release: oneImageRelease,
      coverDims: null,
      setCoverDims: vi.fn(),
      onChange: vi.fn(),
      onApplyCoverAll: vi.fn(),
    }
    const { rerender } = render(<CoverPicker item={item({ loadingMeta: true })} {...props} />)
    expect(screen.queryByTestId('cover-image-picker')).not.toBeInTheDocument()
    rerender(
      <CoverPicker
        item={item({ coverUrl: 'blob:original', embeddedCover: 'blob:original' })}
        {...props}
      />,
    )
    expect(screen.getByTestId('cover-image-count')).toHaveTextContent('1/2')
  })

  // The workflow the user relies on after applying a release: it keeps the file's own
  // cover rather than forcing the release art over it, and the arrows step from that
  // cover into the release's images — forward and back — so the release art is always one
  // step away. This guards against a regression where the release images stop being
  // reachable from a track that already carries a cover.
  it('steps from the kept file cover into the release images with the arrows', () => {
    const { onChange } = renderWithRelease({
      coverUrl: 'http://file/original.jpg',
      embeddedCover: 'http://file/original.jpg',
    })
    // The file's own cover sits at index 0, the two release images after it.
    expect(screen.getByTestId('cover-image-count')).toHaveTextContent('1/3')
    fireEvent.click(screen.getByTestId('cover-next'))
    expect(onChange).toHaveBeenLastCalledWith(
      {
        coverUrl: 'http://a/1.jpg',
        coverPath: undefined,
        coverRemoved: false,
      },
      { group: expect.any(String) },
    )
    // Stepping back from the original wraps to the last release image, so both directions
    // reach the release art.
    fireEvent.click(screen.getByTestId('cover-prev'))
    expect(onChange).toHaveBeenLastCalledWith(
      {
        coverUrl: 'http://a/2.jpg',
        coverPath: undefined,
        coverRemoved: false,
      },
      { group: expect.any(String) },
    )
  })
})

describe('CoverPicker multi-select', () => {
  const release = {
    id: 1,
    title: 'Album',
    images: [{ uri: 'http://a/1.jpg' }, { uri: 'http://a/2.jpg' }],
  } as unknown as React.ComponentProps<typeof CoverPicker>['release']

  function renderMulti(tracks: TrackItem[]) {
    const onChange = vi.fn()
    const onApplyCoverAll = vi.fn()
    const onRemoveCoverAll = vi.fn()
    const props = {
      isMulti: true,
      release,
      coverDims: null,
      setCoverDims: vi.fn(),
      onChange,
      onApplyCoverAll,
      onRemoveCoverAll,
    }
    const { rerender } = render(
      <CoverPicker item={tracks[0]} selectedTracks={tracks} {...props} />,
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
        ),
      },
    )
    const reselect = (next: TrackItem[]) =>
      rerender(<CoverPicker item={next[0]} selectedTracks={next} {...props} />)
    return { onChange, onApplyCoverAll, onRemoveCoverAll, reselect }
  }

  // One track or many, the same controls: a selection that shares one cover can copy and
  // export it like a single track, and removing it needs no confirmation since ⌘Z brings
  // it back on every track.
  it('copies, exports and removes a cover the whole selection shares', () => {
    const confirm = vi.spyOn(window, 'confirm')
    const { onRemoveCoverAll } = renderMulti([
      item({ coverUrl: 'http://shared/x.jpg' }),
      item({ inputPath: '/music/b.flac', coverUrl: 'http://shared/x.jpg' }),
    ])
    expect(screen.getByTestId('cover-copy')).toBeInTheDocument()
    expect(screen.getByTestId('cover-export')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cover-remove'))
    expect(onRemoveCoverAll).toHaveBeenCalledTimes(1)
    expect(confirm).not.toHaveBeenCalled()
    confirm.mockRestore()
  })

  it('copies the cover the whole selection shares, by button and by Cmd+C', () => {
    renderMulti([
      item({ coverUrl: 'http://shared/x.jpg' }),
      item({ inputPath: '/music/b.flac', coverUrl: 'http://shared/x.jpg' }),
    ])
    fireEvent.click(screen.getByTestId('cover-copy'))
    fireEvent.mouseEnter(screen.getByTestId('cover-dropzone'))
    fireEvent.keyDown(document, { key: 'c', metaKey: true })
    expect(api.copyCoverImage).toHaveBeenCalledTimes(2)
    expect(api.copyCoverImage).toHaveBeenLastCalledWith({
      coverUrl: 'http://shared/x.jpg',
      coverPath: undefined,
    })
  })

  // A Remove with nothing behind it would look like it worked and leave every cover.
  it('offers no remove when there is nothing to remove the covers with', () => {
    const tracks = [
      item({ coverUrl: 'http://shared/x.jpg' }),
      item({ inputPath: '/music/b.flac', coverUrl: 'http://shared/x.jpg' }),
    ]
    render(
      <CoverPicker
        item={tracks[0]}
        isMulti
        selectedTracks={tracks}
        release={release}
        coverDims={null}
        setCoverDims={vi.fn()}
        onChange={vi.fn()}
        onApplyCoverAll={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('cover-remove')).toBeNull()
  })

  // Different covers have no single picture to copy or save, but they can all go at once.
  it('offers only remove when the selected tracks carry different covers', () => {
    renderMulti([
      item({ coverUrl: 'blob:one' }),
      item({ inputPath: '/music/b.flac', coverUrl: 'blob:two' }),
    ])
    expect(screen.getByTestId('cover-remove')).toBeInTheDocument()
    expect(screen.queryByTestId('cover-copy')).toBeNull()
    expect(screen.queryByTestId('cover-export')).toBeNull()
  })

  it('offers no remove when no selected track has a cover', () => {
    renderMulti([item(), item({ inputPath: '/music/b.flac' })])
    expect(screen.queryByTestId('cover-remove')).toBeNull()
  })

  // Removing different covers leaves the well already empty, so the pick button was there
  // all along; the keyboard user still lands on it instead of on the body.
  it('moves focus to the pick button when different covers are removed', () => {
    const tracks = [
      item({ coverUrl: 'blob:one' }),
      item({ inputPath: '/music/b.flac', coverUrl: 'blob:two' }),
    ]
    const { reselect } = renderMulti(tracks)
    screen.getByTestId('cover-remove').focus()
    fireEvent.click(screen.getByTestId('cover-remove'))
    reselect(tracks.map((t) => ({ ...t, coverUrl: undefined })))
    expect(screen.getByTestId('cover-pick')).toHaveFocus()
  })

  // Browsing a release's images is one choice, not one per image: a run of arrow presses
  // on the same selection has to come back with a single ⌘Z.
  it('stamps a run of arrow presses as one undo step', () => {
    const { onApplyCoverAll } = renderMulti([
      item({ coverUrl: 'blob:shared' }),
      item({ inputPath: '/music/b.flac', coverUrl: 'blob:shared' }),
    ])
    fireEvent.click(screen.getByTestId('cover-next'))
    fireEvent.click(screen.getByTestId('cover-next'))
    const [first, second] = onApplyCoverAll.mock.calls.map((c) => c[2])
    expect(first).toEqual({ group: expect.any(String) })
    expect(second).toEqual(first)
  })

  // Leaving the cover and coming back is a new choice the user may want to undo alone.
  it('starts a new undo step once focus leaves the cover', () => {
    const { onApplyCoverAll } = renderMulti([
      item({ coverUrl: 'blob:shared' }),
      item({ inputPath: '/music/b.flac', coverUrl: 'blob:shared' }),
    ])
    const next = screen.getByTestId('cover-next')
    next.focus()
    fireEvent.click(next)
    const outside = document.createElement('button')
    document.body.append(outside)
    outside.focus()
    next.focus()
    fireEvent.click(next)
    outside.remove()
    const [first, second] = onApplyCoverAll.mock.calls.map((c) => c[2])
    expect(second.group).not.toBe(first.group)
  })

  // The big viewer is the same browsing, only larger: moving between its arrows must not
  // split the run into one undo step per press.
  it('keeps one undo step while stepping in the big viewer', () => {
    const { onApplyCoverAll } = renderMulti([
      item({ coverUrl: 'http://shared/x.jpg' }),
      item({ inputPath: '/music/b.flac', coverUrl: 'http://shared/x.jpg' }),
    ])
    fireEvent.click(screen.getByTestId('cover-zoom'))
    const next = screen.getByTestId('cover-lightbox-next')
    const prev = screen.getByTestId('cover-lightbox-prev')
    next.focus()
    fireEvent.click(next)
    prev.focus()
    fireEvent.click(prev)
    const [first, second] = onApplyCoverAll.mock.calls.map((c) => c[2])
    expect(first).toEqual({ group: expect.any(String) })
    expect(second).toEqual(first)
  })

  // The same group over another selection would fold those tracks into the old step, so
  // one ⌘Z would undo two selections' worth of covers.
  it('starts a new undo step when the selection changes', () => {
    const tracks = [
      item({ coverUrl: 'blob:shared' }),
      item({ inputPath: '/music/b.flac', coverUrl: 'blob:shared' }),
    ]
    const { onApplyCoverAll, reselect } = renderMulti(tracks)
    fireEvent.click(screen.getByTestId('cover-next'))
    reselect([...tracks, item({ inputPath: '/music/c.flac', coverUrl: 'blob:shared' })])
    fireEvent.click(screen.getByTestId('cover-next'))
    const [first, second] = onApplyCoverAll.mock.calls.map((c) => c[2])
    expect(second.group).not.toBe(first.group)
  })

  it('steps through the release images and stamps the pick on every selected track', () => {
    const { onChange, onApplyCoverAll } = renderMulti([
      item({ coverUrl: 'blob:one', embeddedCover: 'blob:one' }),
      item({ inputPath: '/music/b.flac', coverUrl: 'blob:two', embeddedCover: 'blob:two' }),
    ])
    expect(screen.getByTestId('cover-image-count')).toHaveTextContent('0/2')
    fireEvent.click(screen.getByTestId('cover-next'))
    expect(onApplyCoverAll).toHaveBeenLastCalledWith('http://a/1.jpg', undefined, {
      group: expect.any(String),
    })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('offers the shared cover as the first choice so one release image is still a step away', () => {
    const shared = [
      item({ coverUrl: 'http://shared/x.jpg' }),
      item({ inputPath: '/music/b.flac', coverUrl: 'http://shared/x.jpg' }),
    ]
    const oneImage = {
      id: 5,
      title: 'Album',
      images: [{ uri: 'http://a/1.jpg' }],
    } as unknown as React.ComponentProps<typeof CoverPicker>['release']
    const onApplyCoverAll = vi.fn()
    const props = {
      isMulti: true,
      release: oneImage,
      coverDims: null,
      setCoverDims: vi.fn(),
      onChange: vi.fn(),
      onApplyCoverAll,
    }
    const { rerender } = render(<CoverPicker item={shared[0]} selectedTracks={shared} {...props} />)
    expect(screen.getByTestId('cover-image-count')).toHaveTextContent('1/2')
    fireEvent.click(screen.getByTestId('cover-next'))
    expect(onApplyCoverAll).toHaveBeenLastCalledWith('http://a/1.jpg', undefined, {
      group: expect.any(String),
    })
    const stamped = shared.map((t) => ({ ...t, coverUrl: 'http://a/1.jpg' }))
    rerender(<CoverPicker item={stamped[0]} selectedTracks={stamped} {...props} />)
    expect(screen.getByTestId('cover-image-count')).toHaveTextContent('2/2')
    fireEvent.click(screen.getByTestId('cover-prev'))
    expect(onApplyCoverAll).toHaveBeenLastCalledWith('http://shared/x.jpg', undefined, {
      group: expect.any(String),
    })
  })

  it('counts from the cover the selection already shares', () => {
    const { onApplyCoverAll } = renderMulti([
      item({ coverUrl: 'http://a/1.jpg' }),
      item({ inputPath: '/music/b.flac', coverUrl: 'http://a/1.jpg' }),
    ])
    expect(screen.getByTestId('cover-image-count')).toHaveTextContent('1/2')
    fireEvent.click(screen.getByTestId('cover-next'))
    expect(onApplyCoverAll).toHaveBeenLastCalledWith('http://a/2.jpg', undefined, {
      group: expect.any(String),
    })
  })

  // With tracks that carry different artwork the well shows the same empty box as a
  // selection with none at all, so "add artwork" hid that picking one replaces every
  // track's own cover. The difference has to be said, not left to an empty picture.
  it('says the selected tracks have different artwork when they disagree', () => {
    renderMulti([
      item({ coverUrl: 'blob:one' }),
      item({ inputPath: '/music/b.flac', coverUrl: 'blob:two' }),
    ])
    expect(screen.getByTestId('cover-pick')).toHaveAccessibleDescription(
      i18n.t('editor.coversDistinct', { count: 2 }),
    )
  })

  it('says nothing extra when none of the selected tracks has artwork', () => {
    renderMulti([item(), item({ inputPath: '/music/b.flac' })])
    expect(screen.getByTestId('cover-pick')).not.toHaveAccessibleDescription()
  })
})

describe('CoverPicker multi-select with different artwork', () => {
  function renderMulti(covers: (string | undefined)[]) {
    const tracks = covers.map((coverUrl, i) => item({ inputPath: `/music/${i}.flac`, coverUrl }))
    render(
      <CoverPicker
        item={tracks[0]}
        isMulti
        selectedTracks={tracks}
        release={null}
        coverDims={null}
        setCoverDims={vi.fn()}
        onChange={vi.fn()}
        onApplyCoverAll={vi.fn()}
      />,
    )
  }

  // Tracks whose covers differ showed the same empty "add artwork" well as tracks with
  // none, so a selection full of artwork read as bare and a drop looked like filling gaps
  // rather than replacing every cover. The well now shows the covers it would replace.
  it('shows the distinct covers it would replace, and says how many there are', () => {
    renderMulti(['http://img/a.jpg', 'http://img/b.jpg', 'http://img/a.jpg', 'http://img/c.jpg'])
    const stack = screen.getByTestId('cover-stack')
    expect(stack.querySelectorAll('img')).toHaveLength(3)
    expect(screen.getByTestId('cover-pick')).toHaveTextContent(
      i18n.t('editor.coversDistinct', { count: 3 }),
    )
  })

  it('caps the stack at three covers however many differ', () => {
    renderMulti(['http://img/a.jpg', 'http://img/b.jpg', 'http://img/c.jpg', 'http://img/d.jpg'])
    expect(screen.getByTestId('cover-stack').querySelectorAll('img')).toHaveLength(3)
    expect(screen.getByTestId('cover-pick')).toHaveTextContent(
      i18n.t('editor.coversDistinct', { count: 4 }),
    )
  })

  // One cover shared by some tracks and missing on the rest is not "different covers":
  // the count of tracks that carry it is what tells the user what a drop would touch.
  it('counts the tracks that carry artwork when only some do', () => {
    renderMulti(['http://img/a.jpg', undefined, 'http://img/a.jpg'])
    expect(screen.getByTestId('cover-pick')).toHaveTextContent(
      i18n.t('editor.coversSome', { count: 2, total: 3 }),
    )
  })

  it('keeps the plain empty well when no track has artwork', () => {
    renderMulti([undefined, undefined])
    expect(screen.queryByTestId('cover-stack')).toBeNull()
  })
})

describe('CoverPicker with its stepper beside the cover', () => {
  const release = {
    images: [{ uri: 'http://img/1.jpg' }, { uri: 'http://img/2.jpg' }],
  } as unknown as Release
  const show = (over: Partial<TrackItem>) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CoverPicker
          item={item(over)}
          isMulti={false}
          selectedTracks={undefined}
          release={release}
          coverDims={null}
          setCoverDims={vi.fn()}
          onChange={vi.fn()}
        />
      </QueryClientProvider>,
    )

  // Over the artwork they hid a good part of a small cover, with the room over the title empty.
  it('keeps the stepper and the size off the artwork', () => {
    show({ coverUrl: 'http://img/1.jpg' })
    const well = screen.getByTestId('cover-zoom').parentElement as HTMLElement
    const tools = screen.getByTestId('cover-tools')
    expect(well).not.toContainElement(tools)
    expect(tools).toContainElement(screen.getByTestId('cover-image-picker'))
    expect(tools).toContainElement(screen.getByTestId('cover-resolution'))
    expect(tools).toHaveClass('@[17rem]:left-full')
  })

  // The title shows its buttons at the end of the same line, and in a narrow form the size
  // reached them, drawn on top and taking their clicks.
  it('gives the size up to the title buttons in a narrow form', () => {
    show({ coverUrl: 'http://img/1.jpg' })
    const size = screen.getByTestId('cover-resolution')
    expect(size.className).toMatch(
      /@max-\[24rem\]:in-\[.*\[data-heading=title\]:is\(:hover,:focus-within\).*\]:opacity-0/,
    )
    // The strip itself spans the size, so it is the one that has to let the pointer through.
    expect(screen.getByTestId('cover-tools')).toHaveClass('@[17rem]:pointer-events-none')
    expect(screen.getByTestId('cover-image-picker')).toHaveClass('@[17rem]:pointer-events-auto')
  })

  // Inside of them its clicks would land on the form behind.
  it('keeps the big artwork out of the tools beside the cover', () => {
    show({ coverUrl: 'http://img/1.jpg' })
    fireEvent.click(screen.getByTestId('cover-zoom'))
    const dialog = screen.getByTestId('cover-lightbox')
    expect(screen.getByTestId('cover-tools')).not.toContainElement(dialog)
    expect(dialog.parentElement?.parentElement).toBe(screen.getByTestId('cover-dropzone'))
  })

  // With the stepper beside it the empty well has the same room as any other, so it says what
  // can be done with it.
  it('draws the text in the small empty well with images to step through', () => {
    show({})
    const well = screen.getByTestId('cover-pick')
    expect(well.querySelector('svg')).toHaveClass('@[17rem]:hidden')
    expect(well.querySelector('span')).not.toHaveClass('@[17rem]:hidden')
    fireEvent.dragOver(screen.getByTestId('cover-dropzone'))
    expect(well.querySelector('span')).toHaveTextContent('Drop')
  })

  // What the drag swaps lay under the pointer, so the swap itself read as leaving the well and
  // undid it, over and over.
  it('keeps the drop text while the image moves inside the cover', () => {
    show({})
    const zone = screen.getByTestId('cover-dropzone')
    const well = screen.getByTestId('cover-pick')
    for (const content of well.children) expect(content).toHaveClass('pointer-events-none')
    const invited = () => well.getAttribute('aria-label')
    const rest = invited()
    fireEvent.dragOver(well)
    const over = invited()
    expect(over).not.toBe(rest)
    // jsdom has no DragEvent, and fireEvent leaves out where the pointer goes.
    const leaveTo = (relatedTarget: Element) =>
      new MouseEvent('dragleave', { bubbles: true, relatedTarget })
    fireEvent(well, leaveTo(screen.getByTestId('cover-next')))
    expect(invited()).toBe(over)
    fireEvent(zone, leaveTo(document.body))
    expect(invited()).toBe(rest)
  })

  it('draws the text alone in the small empty well with nothing to step through', () => {
    renderPicker()
    const well = screen.getByTestId('cover-pick')
    expect(well.querySelector('svg')).toHaveClass('@[17rem]:hidden', 'compact:@[26rem]:hidden')
    expect(well.querySelector('span')).not.toHaveClass('@[17rem]:hidden')
  })
})
