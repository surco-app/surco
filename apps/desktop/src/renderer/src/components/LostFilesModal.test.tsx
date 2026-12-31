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

function open(lists: LostFiles[], api: Partial<LostFilesApi> = {}, ids?: string[]) {
  const onClose = vi.fn()
  const list = vi.fn(async () => (lists.length > 1 ? lists.shift() : lists[0]) as LostFiles)
  const lostFiles: LostFilesApi = {
    list,
    listIdle: () => new Promise(() => {}),
    searchBefore: async () => ({ matches: {} }),
    search: async () => null,
    choose: async () => null,
    repair: async () => ({}),
    remove: async () => [],
    ...api,
  }
  installApi({ lostFiles })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LostFilesModal program="engine" ids={ids && new Set(ids)} onClose={onClose} />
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
    const searchBefore = vi.fn<LostFilesApi['searchBefore']>(async () => ({
      matches: { 1: { state: 'found', path: '/new/1.mp3' } },
    }))
    open([{ tracks: [track('1', { waiting: true })], away: 0 }], { searchBefore })
    expect(await screen.findByTestId('lost-files-row-1')).toHaveTextContent(
      'Se aplica al cerrar Engine DJ',
    )
    // Its file is already known: there is nothing left to look for.
    expect(screen.getByTestId('lost-files-search')).toBeDisabled()
    expect(searchBefore).not.toHaveBeenCalled()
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

  it('takes the file the DJ picks for one track, and warns when it is not as long', async () => {
    const choose = vi.fn<LostFilesApi['choose']>(async () => ({
      state: 'found',
      path: '/new/renamed.mp3',
      otherLengthSec: 242,
    }))
    const repair = vi.fn(async () => ({ 1: 'repaired' as const }))
    open(
      [{ tracks: [track('1', { durationSec: 300 }), track('2')], away: 0 }],
      { choose, repair },
      ['1'],
    )
    await screen.findByTestId('lost-files-row-1')
    fireEvent.click(screen.getByTestId('lost-files-choose'))
    await waitFor(() =>
      expect(screen.getByTestId('lost-files-row-1')).toHaveTextContent('Dura 4:02, antes 5:00'),
    )
    expect(screen.getByTestId('lost-files-row-1')).toHaveTextContent('/new/renamed.mp3')
    expect(choose).toHaveBeenCalledWith('engine', '1')
    fireEvent.click(screen.getByTestId('lost-files-repair'))
    await waitFor(() => expect(repair).toHaveBeenCalledWith('engine', ['1']))
  })

  // One file cannot be the one of many tracks.
  it('offers to pick a file only for a track on its own', async () => {
    open([{ tracks: [track('1'), track('2')], away: 0 }])
    await screen.findByTestId('lost-files-row-1')
    expect(screen.queryByTestId('lost-files-choose')).toBeNull()
  })

  it('keeps the list when no folder is picked', async () => {
    open([{ tracks: [track('1')], away: 0 }])
    await screen.findByTestId('lost-files-row-1')
    fireEvent.click(screen.getByTestId('lost-files-search'))
    await waitFor(() => expect(screen.getByTestId('lost-files-search')).toBeEnabled())
    expect(screen.getByTestId('lost-files-row-1')).toHaveTextContent('/old/1.mp3')
  })

  // Gone while the library is written, the window could never say how the repair ended. A search
  // writes nothing, and on a slow drive it held the DJ in the window for as long as it took.
  it('closes with Esc while it searches, but not while it repairs', async () => {
    let finish = (): void => {}
    const onClose = open([{ tracks: [track('1')], away: 0 }], {
      searchBefore: async () => ({ matches: { 1: { state: 'found', path: '/old/x/1.mp3' } } }),
      repair: () => new Promise((resolve) => (finish = () => resolve({ 1: 'failed' }))),
    })
    fireEvent.click(await screen.findByTestId('lost-files-repair'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    finish()
    await waitFor(() => expect(screen.getByTestId('lost-files-search')).toBeEnabled())
    cleanup()
    const searching = open([{ tracks: [track('1')], away: 0 }], {
      searchBefore: () => new Promise(() => {}),
    })
    await screen.findByTestId('lost-files-row-1')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(searching).toHaveBeenCalledOnce()
  })

  // Asked first for a folder, the DJ had to point Surco at a place its own library named.
  it('looks where the files were as it opens, and asks for a folder only for the rest', async () => {
    const searchBefore = vi.fn<LostFilesApi['searchBefore']>(async () => ({
      matches: { 2: { state: 'found', path: '/old/deep/2.mp3' }, 1: { state: 'none' } },
    }))
    const search = vi.fn<LostFilesApi['search']>(async () => ({
      folder: '/new',
      matches: { 1: { state: 'found', path: '/new/1.mp3' } },
    }))
    open([{ tracks: [track('1'), track('2')], away: 0 }], { searchBefore, search })
    await waitFor(() =>
      expect(screen.getByTestId('lost-files-row-2')).toHaveTextContent('/old/deep/2.mp3'),
    )
    expect(searchBefore.mock.calls).toEqual([['engine', ['1', '2']]])
    expect(screen.getByTestId('lost-files-repair')).toHaveTextContent('Reparar 1 pista')
    fireEvent.click(screen.getByTestId('lost-files-search'))
    await waitFor(() =>
      expect(screen.getByTestId('lost-files-repair')).toHaveTextContent('Reparar 2 pistas'),
    )
    expect(search).toHaveBeenCalledWith('engine', ['1'])
  })

  it('holds only the tracks picked in the list, and says when those are repaired', async () => {
    const lists = [
      { tracks: [track('1'), track('2')], away: 3 },
      { tracks: [track('2')], away: 3 },
    ]
    open(
      lists,
      {
        searchBefore: async () => ({ matches: { 1: { state: 'found', path: '/old/x/1.mp3' } } }),
        repair: async () => ({ 1: 'repaired' }),
      },
      ['1'],
    )
    fireEvent.click(await screen.findByTestId('lost-files-repair'))
    expect(screen.queryByTestId('lost-files-row-2')).toBeNull()
    expect(screen.queryByTestId('lost-files-away')).toBeNull()
    expect(await screen.findByTestId('lost-files-none')).toHaveTextContent('1 pista reparada')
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

  // The search that could not read the folder forgot what it was asked for: offering the file
  // of the repair that failed again would only fail again.
  it('does not offer again a repair that failed when the next folder could not be read', async () => {
    open([{ tracks: [track('1')], away: 0 }], {
      searchBefore: async () => ({ matches: { 1: { state: 'found', path: '/old/x/1.mp3' } } }),
      repair: async () => ({ 1: 'failed' }),
      search: async () => ({ folder: '/new', matches: {}, unread: '/new/shut' }),
    })
    fireEvent.click(await screen.findByTestId('lost-files-repair'))
    await waitFor(() => expect(screen.getByTestId('lost-files-search')).toBeEnabled())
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
