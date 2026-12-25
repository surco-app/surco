// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import type { TrackItem } from '../types'
import { ExportModal } from './ExportModal'

const exported = {
  rekordbox: vi.fn().mockResolvedValue('/out/rekordbox.xml'),
  traktor: vi.fn().mockResolvedValue('/out/collection.nml'),
  serato: vi.fn().mockResolvedValue('/out/Surco.crate'),
}
const api = {
  dj: {
    exportCollection: vi.fn((p: keyof typeof exported, payload: unknown) => exported[p](payload)),
  },
  exportM3u: vi.fn().mockResolvedValue('/out/surco.m3u8'),
}

beforeEach(() => {
  Object.assign(window, { api })
  vi.clearAllMocks()
  void i18n.changeLanguage('en')
})
afterEach(cleanup)

const track = (): TrackItem =>
  ({
    id: 'a',
    inputPath: '/music/a.wav',
    fileName: 'a.wav',
    query: '',
    status: 'idle',
    meta: {
      title: 'A',
      artist: 'B',
      album: '',
      albumArtist: '',
      year: '',
      genre: '',
      grouping: '',
      comment: '',
      trackNumber: '',
      discNumber: '',
      bpm: '',
      key: '',
      publisher: '',
      catalogNumber: '',
      remixArtist: '',
    },
  }) as TrackItem

describe('ExportModal', () => {
  it('exposes an accessible name on the dialog', () => {
    render(<ExportModal tracks={[track()]} onClose={vi.fn()} />)
    expect(screen.getByRole('dialog')).toHaveAccessibleName()
  })

  // At the smallest window the last program ran out through the bottom of the dialog. The list
  // scrolls and Cancel stays in sight below it.
  it('scrolls its programs inside the dialog and keeps Cancel out of the scroll', () => {
    render(<ExportModal tracks={[track()]} onClose={vi.fn()} />)
    const list = screen.getByTestId('export-targets')
    expect(list).toHaveClass('min-h-0', 'overflow-y-auto')
    expect(list).toContainElement(screen.getByTestId('export-m3u'))
    expect(list).not.toContainElement(screen.getByTestId('export-cancel'))
  })

  // A failed write (disk full, permissions) must keep the modal open and say so —
  // closing silently reads as "the file was written" when it wasn't. The save-dialog
  // cancel resolves quietly, so only real failures surface.
  it('keeps the modal open and shows the error when the export fails', async () => {
    exported.traktor.mockRejectedValueOnce(new Error('disk full'))
    const onClose = vi.fn()
    render(<ExportModal tracks={[track()]} onClose={onClose} />)
    fireEvent.click(screen.getByTestId('export-traktor'))

    expect(await screen.findByTestId('export-error')).toHaveTextContent('disk full')
    expect(onClose).not.toHaveBeenCalled()
  })

  // Once the collection file is written the DJ may import it into the program, which then
  // uses those files: the editor asks main about them again.
  it('reports the exported files once the write lands', async () => {
    const onExported = vi.fn()
    render(<ExportModal tracks={[track()]} onClose={vi.fn()} onExported={onExported} />)
    fireEvent.click(screen.getByTestId('export-traktor'))
    await waitFor(() => expect(onExported).toHaveBeenCalledWith([track().inputPath]))
  })

  // One Export entry point routes to the right collection writer by what the user picks.
  it('writes a Traktor NML when Traktor is chosen', () => {
    render(<ExportModal tracks={[track()]} onClose={vi.fn()} />)
    fireEvent.click(screen.getByTestId('export-traktor'))
    expect(exported.traktor).toHaveBeenCalledTimes(1)
    expect(exported.traktor.mock.calls[0][0]).toContain('<NML VERSION="19">')
  })

  it('writes a rekordbox XML when rekordbox is chosen', () => {
    render(<ExportModal tracks={[track()]} onClose={vi.fn()} />)
    fireEvent.click(screen.getByTestId('export-rekordbox'))
    expect(exported.rekordbox).toHaveBeenCalledTimes(1)
    expect(exported.rekordbox.mock.calls[0][0]).toContain('<DJ_PLAYLISTS')
  })

  // Serato paths are relative to the volume the crate is saved on, which only main's
  // save dialog knows — so the modal hands the IPC the track paths, and main builds
  // the crate bytes after the dialog.
  it('hands the track paths to main when Serato is chosen', () => {
    render(<ExportModal tracks={[track()]} onClose={vi.fn()} />)
    fireEvent.click(screen.getByTestId('export-serato'))
    expect(exported.serato).toHaveBeenCalledTimes(1)
    expect(exported.serato.mock.calls[0][0]).toEqual([
      { inputPath: track().inputPath, outputPath: track().outputPath },
    ])
  })

  // The playlist bridge for everything that isn't DJ software: one row, one plain
  // UTF-8 file, converted copies preferred like every other export.
  it('exports an extended M3U8 playlist when M3U8 is chosen', () => {
    render(<ExportModal tracks={[track()]} onClose={vi.fn()} />)
    fireEvent.click(screen.getByTestId('export-m3u'))
    expect(api.exportM3u).toHaveBeenCalledTimes(1)
    const m3u = api.exportM3u.mock.calls[0][0] as string
    expect(m3u.startsWith('#EXTM3U\n')).toBe(true)
    expect(m3u).toContain('/music/a.wav')
  })

  // Engine's database is built in the main process, so the modal hands the IPC the serializable
  // track payload (path + tags) plus the playlist name, not a finished file.
  // The modal must teach that it's an import bridge, not a live add — that was the user's
  // confusion about where the tracks end up.
  it('explains how to import the saved file into the DJ software', () => {
    render(<ExportModal tracks={[track()]} onClose={vi.fn()} />)
    expect(screen.getByTestId('export-traktor')).toHaveTextContent('Import Collection')
    expect(screen.getByTestId('export-rekordbox')).toHaveTextContent('rekordbox xml')
  })

  it('closes after a target is picked and the write lands', async () => {
    const onClose = vi.fn()
    render(<ExportModal tracks={[track()]} onClose={onClose} />)
    fireEvent.click(screen.getByTestId('export-rekordbox'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  // An unconverted track exports its original source path (the builders fall back to
  // inputPath), so the DJ's library would point at the un-renamed, un-normalized file. The
  // export still works, but the user must be warned they're exporting originals, not copies.
  it('warns when some tracks have not been converted', () => {
    render(
      <ExportModal
        tracks={[track(), { ...track(), outputPath: '/out/b.aiff' }]}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByTestId('export-unconverted')).toHaveTextContent('1')
  })

  // "1 track(s) aren't converted" reads as a template leaking through; the warning is the
  // one line the user must take seriously before exporting originals.
  it('words the warning in the singular for one track and the plural for several', () => {
    render(<ExportModal tracks={[track()]} onClose={vi.fn()} />)
    expect(screen.getByTestId('export-unconverted')).toHaveTextContent(
      i18n.t('export.unconverted', { count: 1 }),
    )
    expect(screen.getByTestId('export-unconverted').textContent).not.toContain('(s)')
    expect(i18n.t('export.unconverted', { count: 1 })).not.toBe(
      i18n.t('export.unconverted', { count: 2 }).replace('2', '1'),
    )
  })

  // Every track converted: the export points at the good copies, so there's nothing to warn
  // about and the notice stays out of the way.
  it('shows no warning when every track has been converted', () => {
    render(<ExportModal tracks={[{ ...track(), outputPath: '/out/a.aiff' }]} onClose={vi.fn()} />)
    expect(screen.queryByTestId('export-unconverted')).toBeNull()
  })

  // Nothing in scope (a filter hides every row) would save an empty collection file that
  // the DJ software then imports as nothing, so no target can be picked.
  it('disables every target when there is nothing to export', () => {
    render(<ExportModal tracks={[]} onClose={vi.fn()} />)
    for (const id of ['rekordbox', 'traktor', 'serato', 'm3u'])
      expect(screen.getByTestId(`export-${id}`)).toBeDisabled()
  })

  // The export saves the selection when there is one, else the visible rows; the modal
  // says which and how many, so a filtered list is not mistaken for the whole collection.
  it('names the tracks it will export', () => {
    render(<ExportModal tracks={[track(), track()]} scope="selected" onClose={vi.fn()} />)
    expect(screen.getByTestId('export-scope')).toHaveTextContent('Applies to the 2 selected tracks')
  })
})
