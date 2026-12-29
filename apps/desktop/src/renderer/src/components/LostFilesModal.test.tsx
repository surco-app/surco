// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { LostFiles, LostFilesApi, LostTrack } from '../../../shared/lostFiles'
import i18n from '../i18n'
import { installApi } from '../test/api'
import { LostFilesModal } from './LostFilesModal'

beforeAll(() => i18n.changeLanguage('es'))
afterEach(cleanup)

const track = (id: string, extra: Partial<LostTrack> = {}): LostTrack => ({
  contentId: id,
  title: `Title ${id}`,
  artist: 'Marea',
  path: `/old/${id}.mp3`,
  ...extra,
})

function open(lists: LostFiles[], api: Partial<LostFilesApi> = {}) {
  const onClose = vi.fn()
  const list = vi.fn(async () => (lists.length > 1 ? lists.shift() : lists[0]) as LostFiles)
  const lostFiles: LostFilesApi = {
    list,
    search: async () => null,
    repair: async () => ({}),
    ...api,
  }
  installApi({ lostFiles })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LostFilesModal program="engine" onClose={onClose} />
    </QueryClientProvider>,
  )
  return onClose
}

describe('LostFilesModal', () => {
  it('lists each track with the place its file was in', async () => {
    open([{ tracks: [track('1')], away: 0 }])
    const row = await screen.findByTestId('lost-files-row-1')
    expect(row).toHaveTextContent('Marea - Title 1')
    expect(row).toHaveTextContent('/old/1.mp3')
    expect(screen.queryByTestId('lost-files-away')).toBeNull()
  })

  // With the drive unplugged the list would look complete and it is not.
  it('says how many tracks are on a drive that is not there', async () => {
    open([{ tracks: [], away: 12 }])
    expect(await screen.findByTestId('lost-files-away')).toHaveTextContent('12 pistas')
  })

  it('has nothing to look for when no file is lost', async () => {
    open([{ tracks: [], away: 0 }])
    expect(await screen.findByTestId('lost-files-none')).toBeInTheDocument()
    expect(screen.getByTestId('lost-files-search')).toBeDisabled()
  })

  it('repairs only what the search is sure of and says why the rest stays', async () => {
    const repair = vi.fn(async () => ({ 2: 'repaired' as const }))
    open(
      [
        { tracks: [track('1'), track('2')], away: 0 },
        { tracks: [track('1')], away: 0 },
      ],
      {
        search: async () => ({
          folder: '/new',
          matches: { 1: { state: 'several' }, 2: { state: 'found', path: '/new/2.mp3' } },
        }),
        repair,
      },
    )
    await screen.findByTestId('lost-files-row-1')
    fireEvent.click(screen.getByTestId('lost-files-search'))
    expect(await screen.findByTestId('lost-files-repair')).toHaveTextContent('Reparar 1 pista')
    expect(screen.getByTestId('lost-files-row-2')).toHaveTextContent('/new/2.mp3')
    expect(screen.getByTestId('lost-files-row-1')).toHaveTextContent('Hay varios archivos posibles')
    fireEvent.click(screen.getByTestId('lost-files-repair'))
    await waitFor(() => expect(screen.queryByTestId('lost-files-row-2')).toBeNull())
    expect(repair).toHaveBeenCalledWith('engine', ['2'])
    expect(screen.getByTestId('lost-files-done')).toHaveTextContent('1 pista reparada')
    expect(screen.queryByTestId('lost-files-repair')).toBeNull()
  })

  it('says a repair waits for the program to close and does not offer it again', async () => {
    open([{ tracks: [track('1', { waiting: true })], away: 0 }], {
      search: async () => ({
        folder: '/new',
        matches: { 1: { state: 'found', path: '/new/1.mp3' } },
      }),
    })
    expect(await screen.findByTestId('lost-files-row-1')).toHaveTextContent(
      'Se aplica al cerrar Engine DJ',
    )
    fireEvent.click(screen.getByTestId('lost-files-search'))
    await waitFor(() => expect(screen.getByTestId('lost-files-search')).toBeEnabled())
    expect(screen.queryByTestId('lost-files-repair')).toBeNull()
  })

  it('says a repair that did not land', async () => {
    open([{ tracks: [track('1')], away: 0 }], {
      search: async () => ({
        folder: '/new',
        matches: { 1: { state: 'found', path: '/new/1.mp3' } },
      }),
      repair: async () => ({ 1: 'failed' }),
    })
    await screen.findByTestId('lost-files-row-1')
    fireEvent.click(screen.getByTestId('lost-files-search'))
    fireEvent.click(await screen.findByTestId('lost-files-repair'))
    await waitFor(() =>
      expect(screen.getByTestId('lost-files-row-1')).toHaveTextContent('No se ha podido reparar'),
    )
  })

  it('keeps the list when no folder is picked', async () => {
    open([{ tracks: [track('1')], away: 0 }])
    await screen.findByTestId('lost-files-row-1')
    fireEvent.click(screen.getByTestId('lost-files-search'))
    await waitFor(() => expect(screen.getByTestId('lost-files-search')).toBeEnabled())
    expect(screen.getByTestId('lost-files-row-1')).toHaveTextContent('/old/1.mp3')
  })

  // Gone while the library is written, the window could never say how the repair ended.
  it('closes with Esc, but not while it works', async () => {
    let finish = (): void => {}
    const onClose = open([{ tracks: [track('1')], away: 0 }], {
      search: () => new Promise((resolve) => (finish = () => resolve(null))),
    })
    await screen.findByTestId('lost-files-row-1')
    fireEvent.click(screen.getByTestId('lost-files-search'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    finish()
    await waitFor(() => expect(screen.getByTestId('lost-files-search')).toBeEnabled())
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('names the folder it could not read', async () => {
    open([{ tracks: [track('1')], away: 0 }], {
      search: async () => ({ folder: '/new', matches: {}, unread: '/new/shut' }),
    })
    await screen.findByTestId('lost-files-row-1')
    fireEvent.click(screen.getByTestId('lost-files-search'))
    await waitFor(() =>
      expect(screen.getByTestId('lost-files-done')).toHaveTextContent('/new/shut'),
    )
    expect(screen.queryByTestId('lost-files-repair')).toBeNull()
  })

  it('asks for the collection before repairing one it cannot write', async () => {
    open([{ tracks: [track('1')], away: 0, readOnly: true }])
    await screen.findByTestId('lost-files-row-1')
    expect(screen.getByTestId('lost-files-done')).toHaveTextContent('Elige tu collection.nml')
    expect(screen.getByTestId('lost-files-search')).toBeDisabled()
  })
})
