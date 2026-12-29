// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ALL_TRACKS_ID } from '../../../shared/allTracks'
import { MATCHING_ID } from '../../../shared/matching'
import { PREPARE_ID } from '../../../shared/prepare'
import { RECENTLY_ADDED_ID } from '../../../shared/recentlyAdded'
import { TO_REVIEW_ID } from '../../../shared/toReview'
import type { SourceNode } from '../../../shared/types'
import i18n from '../i18n'
import type { NewPlaylist } from '../lib/commands'
import * as playlistEdits from '../lib/playlistEdits'
import { clearDraggedRows, setDraggedRows, TREE_NODE_TYPE } from '../lib/reorderDrag'
import { formatCount } from '../lib/stats'
import { fakeDataTransfer, installDragEvent } from '../test/drag'
import { SourceTree } from './SourceTree'

beforeAll(installDragEvent)
afterEach(cleanup)
afterEach(clearDraggedRows)

const TODAS_CANT: SourceNode = { id: 'ct', name: 'Todas', kind: 'playlist', count: 448 }
const TODAS_BASES: SourceNode = { id: 'bt', name: 'Todas', kind: 'playlist', count: 336 }
const NODES: SourceNode[] = [
  {
    id: 'cant',
    name: 'CANTADITAS',
    kind: 'folder',
    count: 1,
    children: [{ id: 'c90', name: '90s', kind: 'folder', count: 1, children: [TODAS_CANT] }],
  },
  { id: 'bases', name: 'BASES', kind: 'folder', count: 1, children: [TODAS_BASES] },
  { id: 'house', name: 'House', kind: 'playlist', count: 32 },
]

function setup(
  selectedId: string | null = null,
  editable = false,
  nodes = NODES,
  compactSearch = false,
) {
  const onSelect = vi.fn()
  const edit = {
    onCreate: vi.fn(),
    onDropTracks: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    onPasteTracklist: vi.fn(),
    onMove: vi.fn(),
    onSort: vi.fn(),
  }
  const onOuterDrop = vi.fn()
  render(
    // biome-ignore lint/a11y/noStaticElementInteractions: stands in for the window's own file drop
    <div onDrop={onOuterDrop}>
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={nodes}
        failed={false}
        selectedId={selectedId}
        onSelect={onSelect}
        edit={editable ? edit : undefined}
        compactSearch={compactSearch}
      />
    </div>,
  )
  return Object.assign(onSelect, { edit, onOuterDrop })
}

const files = (...names: string[]) => fakeDataTransfer(names.map((n) => new File([''], n)))

const dragNode = (id: string) => {
  const dt = fakeDataTransfer()
  fireEvent.dragStart(screen.getByTestId(`source-node-${id}`), { dataTransfer: dt })
  return dt
}

const over = (el: HTMLElement, y: number, dt: ReturnType<typeof fakeDataTransfer>) => {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top: 0, height: 28 } as DOMRect)
  fireEvent.dragOver(el, { dataTransfer: dt, clientY: y })
}

describe('SourceTree', () => {
  it('groups the thousands of a track count so a big library reads at a glance', () => {
    setup(null, false, [{ id: 'big', name: 'Big', kind: 'playlist', count: 30000 }])
    const grouped = formatCount(30000, i18n.language)
    expect(grouped).not.toBe('30000')
    expect(screen.getByTestId('source-node-count-big')).toHaveTextContent(grouped)
  })

  // A floating notice for the files a playlist lacks covered the sidebar it talked about;
  // a dot beside that playlist's count says it where it belongs and stays out of the way.
  it('marks a playlist with files missing on disk with a dot beside its count that names them', () => {
    render(
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={[
          { id: 'recent', name: 'Recently added', kind: 'playlist', count: 12 },
          { id: 'house', name: 'House', kind: 'playlist', count: 32 },
        ]}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        missingFiles={{ 'rekordbox:recent': 3, 'appleMusic:house': 2 }}
      />,
    )
    const dot = within(screen.getByTestId('source-node-count-recent')).getByTestId(
      'source-node-missing-recent',
    )
    expect(dot).toHaveAttribute('aria-label', '3 tracks from “Recently added” have no file on disk')
    expect(screen.getByTestId('source-node-count-recent')).toHaveTextContent('12')
    expect(screen.queryByTestId('source-node-missing-house')).not.toBeInTheDocument()
  })

  // rekordbox has no dividers, so DJs make empty playlists named "-----" to split the tree
  // into groups; drawn as a line it reads as the divider they meant. It is still their
  // playlist, so the row keeps what every row does: selecting, the menu, moving, dropping.
  const WITH_LINE = (name: string): SourceNode[] => [
    { id: 'sep', name, kind: 'playlist', count: 0 },
    { id: 'house', name: 'House', kind: 'playlist', count: 32 },
  ]

  it.each(['-----', '───', '— — —', '___'])(
    'draws an empty playlist named %s as a line inside its own row',
    (name) => {
      const onSelect = setup(null, false, WITH_LINE(name))
      const row = screen.getByTestId('source-node-sep')
      expect(within(row).getByRole('separator')).toBe(
        screen.getByTestId('source-node-separator-sep'),
      )
      fireEvent.click(row)
      expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'sep' }), [])
    },
  )

  // Stars are how DJs name rating playlists ("***", "*****"), and "===" or "···" are names,
  // not lines: an empty one waits for tracks.
  it.each(['***', '*****', '===', '···'])(
    'keeps an empty playlist named %s as a playlist',
    (name) => {
      setup(null, false, WITH_LINE(name))
      expect(screen.queryByTestId('source-node-separator-sep')).not.toBeInTheDocument()
      expect(screen.getByTestId('source-node-sep')).toHaveTextContent(name)
    },
  )

  it('opens the rename and delete menu on a divider row', () => {
    setup(null, true, WITH_LINE('-----'))
    fireEvent.contextMenu(screen.getByTestId('source-node-sep'))
    expect(screen.getByTestId('source-tree-rename')).toBeInTheDocument()
    expect(screen.getByTestId('source-tree-delete')).toBeInTheDocument()
  })

  it('moves a divider row by dragging it, and takes another row dropped on it', () => {
    const { edit } = setup(null, true, WITH_LINE('-----'))
    const dt = dragNode('sep')
    const house = screen.getByTestId('source-node-house')
    over(house, 20, dt)
    fireEvent.drop(house, { dataTransfer: dt })
    expect(edit.onMove).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sep' }),
      'root',
      null,
      [],
    )
    const moved = dragNode('house')
    const sep = screen.getByTestId('source-node-sep')
    over(sep, 3, moved)
    fireEvent.drop(sep, { dataTransfer: moved })
    expect(edit.onMove).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'house' }),
      'root',
      'sep',
      [],
    )
  })

  // A playlist with tracks in it is a real playlist whatever its name, and a name of one or
  // two dashes is too short to be meant as a line.
  it.each([
    { name: '-----', count: 4 },
    { name: '--', count: 0 },
    { name: '- A -', count: 0 },
  ])('keeps $name with $count tracks as a playlist row', ({ name, count }) => {
    setup(null, false, [{ id: 'p', name, kind: 'playlist', count }])
    expect(screen.getByTestId('source-node-p')).toBeInTheDocument()
    expect(screen.queryByTestId('source-node-separator-p')).not.toBeInTheDocument()
  })

  it('marks each node as a list row so it shows the arrow cursor', () => {
    setup(null, false, [{ id: 'big', name: 'Big', kind: 'playlist', count: 3 }])
    expect(screen.getByTestId('source-node-big')).toHaveAttribute('data-list-row')
  })

  it('draws placeholder rows in the shape of the playlists while the tree is read', () => {
    render(
      <SourceTree
        width={236}
        title="Music"
        source="appleMusic"
        nodes={undefined}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
      />,
    )
    const loading = screen.getByTestId('source-tree-loading')
    expect(loading).toHaveAttribute('role', 'status')
    expect(loading).toHaveTextContent('Reading playlists…')
    expect(within(loading).getAllByTestId('source-tree-skeleton-row')).toHaveLength(8)
  })

  it('fades the playlists in when they replace the placeholder rows, so the read tree arrives instead of cutting over them', () => {
    const tree = (nodes: SourceNode[] | undefined) => (
      <SourceTree
        width={236}
        title="Music"
        source="appleMusic"
        nodes={nodes}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
      />
    )
    const { rerender } = render(tree(undefined))
    rerender(tree(NODES))
    expect(screen.getByTestId('source-tree-content')).toHaveAttribute('data-arriving')
  })

  it('shows a tree already read at once, since no placeholder stood in for it', () => {
    setup()
    expect(screen.getByTestId('source-tree-content')).not.toHaveAttribute('data-arriving')
  })

  it('keeps Traktor’s own playlists from being renamed or deleted, and HISTORY from taking tracks', () => {
    const PREP: SourceNode = { id: 'prep', name: 'Preparation', kind: 'playlist', count: 0 }
    const HIST: SourceNode = { id: 'hist', name: 'HISTORY', kind: 'playlist', count: 0 }
    const edit = { onCreate: vi.fn(), onDropTracks: vi.fn(), onRename: vi.fn(), onDelete: vi.fn() }
    render(
      <SourceTree
        width={236}
        title="Traktor"
        source="traktor"
        nodes={[PREP, HIST, ...NODES]}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        edit={edit}
        fixed={(n) => (n.id === 'hist' ? 'locked' : n.id === 'prep' ? 'tracks-only' : null)}
      />,
    )
    fireEvent.contextMenu(screen.getByTestId('source-node-prep'))
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
    const dt = files('a.wav')
    fireEvent.dragOver(screen.getByTestId('source-node-prep'), { dataTransfer: dt })
    fireEvent.drop(screen.getByTestId('source-node-prep'), { dataTransfer: dt })
    expect(edit.onDropTracks).toHaveBeenCalledWith(PREP, dt.files)
    fireEvent.dragOver(screen.getByTestId('source-node-hist'), { dataTransfer: dt })
    fireEvent.drop(screen.getByTestId('source-node-hist'), { dataTransfer: dt })
    expect(edit.onDropTracks).toHaveBeenCalledTimes(1)
    fireEvent.contextMenu(screen.getByTestId('source-node-house'))
    expect(screen.getByTestId('source-tree-menu')).toBeInTheDocument()
  })

  it('offers only what Engine DJ can write: no folder to create, but rename and delete stay', () => {
    const edit = {
      onCreate: vi.fn(),
      onDropTracks: vi.fn(),
      onRename: vi.fn(),
      onDelete: vi.fn(),
      folders: false as const,
    }
    render(
      <SourceTree
        width={236}
        title="Engine DJ"
        source="engine"
        nodes={NODES}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        edit={edit}
      />,
    )
    expect(screen.getByTestId('source-tree-new-playlist')).toBeInTheDocument()
    expect(screen.queryByTestId('source-tree-new-folder')).not.toBeInTheDocument()
    fireEvent.contextMenu(screen.getByTestId('source-node-cant'))
    expect(screen.queryByTestId('source-tree-new-folder-inside')).not.toBeInTheDocument()
    expect(screen.getByTestId('source-tree-rename')).toBeInTheDocument()
    expect(screen.getByTestId('source-tree-delete')).toBeInTheDocument()
  })

  it('takes the width the window layout hands it instead of a fixed one', () => {
    render(
      <SourceTree
        width={251}
        title="rekordbox"
        source="rekordbox"
        nodes={NODES}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByTestId('source-tree')).toHaveStyle({ width: '251px' })
  })

  it('starts with folders closed and opens one on click', () => {
    setup()
    expect(screen.queryByTestId('source-node-ct')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('source-node-cant'))
    fireEvent.click(screen.getByTestId('source-node-c90'))
    expect(screen.getByTestId('source-node-ct')).toHaveTextContent('448')
  })

  it('counts tracks only on playlists, since a folder holds playlists and its number read as tracks', () => {
    setup()
    expect(screen.getByTestId('source-node-house')).toHaveTextContent('32')
    expect(screen.getByTestId('source-node-cant')).toHaveTextContent(/^CANTADITAS$/)
    expect(screen.getByTestId('source-node-bases')).toHaveTextContent(/^BASES$/)
  })

  it('opens the folders holding the selected playlist, so the selection is never hidden', () => {
    setup('ct')
    expect(screen.getByTestId('source-node-ct')).toHaveAttribute('aria-current', 'true')
  })

  // Opening the way to the selection is a starting point, not a lock: a long folder the
  // user wants out of the way must close on click like any other.
  it('lets the user close a folder that was opened for the selected playlist', () => {
    setup('ct')
    fireEvent.click(screen.getByTestId('source-node-cant'))
    expect(screen.queryByTestId('source-node-ct')).not.toBeInTheDocument()
  })

  it('keeps that folder closed when the tree is re-read on refocus', () => {
    const props = {
      title: 'rekordbox',
      width: 236,
      source: 'rekordbox' as const,
      failed: false,
      onSelect: vi.fn(),
    }
    const { rerender } = render(<SourceTree {...props} nodes={NODES} selectedId="ct" />)
    fireEvent.click(screen.getByTestId('source-node-cant'))
    rerender(<SourceTree {...props} nodes={[...NODES]} selectedId="ct" />)
    expect(screen.queryByTestId('source-node-ct')).not.toBeInTheDocument()
  })

  it('hands back the folder path with the playlist, the only thing telling two "Todas" apart', () => {
    const onSelect = setup()
    fireEvent.click(screen.getByTestId('source-node-bases'))
    fireEvent.click(screen.getByTestId('source-node-bt'))
    expect(onSelect).toHaveBeenCalledWith(TODAS_BASES, ['BASES'])
  })

  it('searches playlists by name and shows each hit with its folder path', () => {
    setup()
    fireEvent.change(screen.getByTestId('source-tree-search'), { target: { value: 'todas' } })
    expect(screen.getByTestId('source-node-ct')).toHaveTextContent('CANTADITAS › 90s')
    expect(screen.getByTestId('source-node-bt')).toHaveTextContent('BASES')
    expect(screen.queryByTestId('source-node-house')).not.toBeInTheDocument()
  })

  it('folds the search into a magnifier under the decks, because the field costs a row the decks need', () => {
    setup(null, false, NODES, true)
    expect(screen.getByTestId('tree-search-toggle')).toBeInTheDocument()
    expect(screen.queryByTestId('source-tree-search')).not.toBeInTheDocument()
  })

  it('opens the folded search focused when the magnifier is pressed, so typing starts at once', () => {
    setup(null, false, NODES, true)
    fireEvent.click(screen.getByTestId('tree-search-toggle'))
    expect(screen.getByTestId('source-tree-search')).toHaveFocus()
  })

  it('closes the folded search on Escape only while empty, so a typed filter is never lost by accident', () => {
    setup(null, false, NODES, true)
    fireEvent.click(screen.getByTestId('tree-search-toggle'))
    const field = screen.getByTestId('source-tree-search')
    fireEvent.change(field, { target: { value: 'todas' } })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.getByTestId('source-tree-search')).toBeInTheDocument()
    fireEvent.change(field, { target: { value: '' } })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByTestId('source-tree-search')).not.toBeInTheDocument()
  })

  it('closes the folded search when the magnifier is pressed on an empty field and returns focus to it', () => {
    setup(null, false, NODES, true)
    const toggle = screen.getByTestId('tree-search-toggle')
    fireEvent.click(toggle)
    fireEvent.click(toggle)
    expect(screen.queryByTestId('source-tree-search')).not.toBeInTheDocument()
    expect(toggle).toHaveFocus()
  })

  it('returns focus to the magnifier when Escape closes the folded search, so the keyboard keeps its place', () => {
    setup(null, false, NODES, true)
    fireEvent.click(screen.getByTestId('tree-search-toggle'))
    fireEvent.keyDown(screen.getByTestId('source-tree-search'), { key: 'Escape' })
    expect(screen.getByTestId('tree-search-toggle')).toHaveFocus()
  })

  it('focuses a folded search that holds text instead of doing nothing when the magnifier is pressed', () => {
    setup(null, false, NODES, true)
    fireEvent.click(screen.getByTestId('tree-search-toggle'))
    fireEvent.change(screen.getByTestId('source-tree-search'), { target: { value: 'todas' } })
    screen.getByTestId('tree-search-toggle').focus()
    fireEvent.click(screen.getByTestId('tree-search-toggle'))
    expect(screen.getByTestId('source-tree-search')).toHaveFocus()
  })

  it('says where to set the Engine DJ library when there is none, instead of looking like a library with no playlists', () => {
    render(
      <SourceTree
        width={236}
        title="Engine DJ"
        source="engine"
        nodes={[]}
        failed={false}
        missing
        selectedId={null}
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByTestId('source-tree-missing')).toHaveTextContent('Settings → DJ software')
    expect(screen.queryByText(i18n.t('sources.empty'))).not.toBeInTheDocument()
    expect(screen.queryByTestId('source-tree-new-playlist')).not.toBeInTheDocument()
  })

  it('says when the collection could not be read instead of looking empty', () => {
    render(
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={undefined}
        failed
        selectedId={null}
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByTestId('source-tree-failed')).toHaveTextContent('read the collection')
  })

  // A refocus re-read can fail while rekordbox is mid-write; react-query keeps the last tree,
  // and swapping it for the error would hide every playlist until the next focus.
  it('keeps showing the tree it already read when a later re-read fails', () => {
    render(
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={NODES}
        failed
        selectedId={null}
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByTestId('source-node-cant')).toBeInTheDocument()
    expect(screen.queryByTestId('source-tree-failed')).not.toBeInTheDocument()
  })

  // Music fails when it is closed or Surco was denied control of it; only saying so tells
  // the user there is something to fix, and "collection" is rekordbox's word, not Music's.
  it('points a Music failure at Music being open and Surco being allowed to control it', () => {
    render(
      <SourceTree
        width={236}
        title="Music"
        source="appleMusic"
        nodes={undefined}
        failed
        selectedId={null}
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByTestId('source-tree-failed')).toHaveTextContent(
      'Surco is allowed to control it',
    )
  })

  // The export reads rekordbox's tree, so it is offered from that tree's header, and only
  // where App says it can run.
  it('offers the USB export only when asked to', () => {
    const onExportUsb = vi.fn()
    const props = {
      title: 'rekordbox',
      width: 236,
      source: 'rekordbox' as const,
      nodes: NODES,
      failed: false,
      selectedId: null,
      onSelect: () => {},
    }
    const { rerender } = render(<SourceTree {...props} />)
    expect(screen.queryByTestId('source-tree-export-usb')).toBeNull()
    rerender(<SourceTree {...props} onExportUsb={onExportUsb} />)
    fireEvent.click(screen.getByTestId('source-tree-export-usb'))
    expect(onExportUsb).toHaveBeenCalled()
  })

  // App re-renders on every metadata flush; the tree beside the list has nothing new to
  // draw then, and walking its playlists again made each edit pay for the whole tree.
  it('does not redraw when the window re-renders with the same playlists', () => {
    const onSelect = vi.fn()
    const tree = () => (
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={NODES}
        failed={false}
        selectedId={null}
        onSelect={onSelect}
      />
    )
    const { rerender } = render(tree())
    const drawn = vi.spyOn(playlistEdits, 'isPendingNode')
    rerender(tree())
    expect(drawn).not.toHaveBeenCalled()
    drawn.mockRestore()
  })
})

describe('SourceTree organising', () => {
  // "los iconos no tienen tooltip": two bare glyphs side by side, and nothing on hover said
  // which one makes a playlist and which a folder.
  it('names the create buttons in a tooltip on hover', () => {
    vi.useFakeTimers()
    setup(null, true)
    for (const [id, key] of [
      ['source-tree-new-playlist', 'sources.tree.newPlaylist'],
      ['source-tree-new-folder', 'sources.tree.newFolder'],
    ]) {
      const button = screen.getByTestId(id)
      fireEvent.pointerEnter(button)
      fireEvent.pointerMove(button, { clientX: 10, clientY: 10 })
      act(() => vi.advanceTimersByTime(500))
      expect(screen.getByRole('tooltip')).toHaveTextContent(i18n.t(key))
      fireEvent.pointerLeave(button)
    }
    vi.useRealTimers()
  })

  it('creates a playlist at the root, named right in the tree', () => {
    const { edit } = setup(null, true)
    fireEvent.click(screen.getByTestId('source-tree-new-playlist'))
    fireEvent.change(screen.getByTestId('source-tree-name'), { target: { value: 'Bolo' } })
    fireEvent.keyDown(screen.getByTestId('source-tree-name'), { key: 'Enter' })
    expect(edit.onCreate).toHaveBeenCalledWith('root', 'Bolo', false)
    expect(screen.queryByTestId('source-tree-name')).not.toBeInTheDocument()
  })

  it('hands the command palette its own Nueva playlist, only where the library can be edited', () => {
    const newPlaylistRef: { current: NewPlaylist | null } = { current: null }
    const onCreate = vi.fn()
    const tree = (editable: boolean) => (
      <SourceTree
        width={236}
        title="Traktor"
        source="traktor"
        nodes={NODES}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        edit={
          editable
            ? { onCreate, onDropTracks: vi.fn(), onRename: vi.fn(), onDelete: vi.fn() }
            : undefined
        }
        newPlaylistRef={newPlaylistRef}
      />
    )
    const { rerender, unmount } = render(tree(false))
    expect(newPlaylistRef.current).toBeNull()
    rerender(tree(true))
    expect(newPlaylistRef.current?.source).toBe('traktor')
    act(() => newPlaylistRef.current?.run())
    const field = screen.getByTestId('source-tree-name')
    expect(field).toHaveFocus()
    fireEvent.change(field, { target: { value: 'Bolo' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onCreate).toHaveBeenCalledWith('root', 'Bolo', false)
    unmount()
    expect(newPlaylistRef.current).toBeNull()
  })

  it('names a playlist made from tracks elsewhere in the same field, offering its default name to keep or type over', () => {
    const newPlaylistRef: { current: NewPlaylist | null } = { current: null }
    const edit = { onCreate: vi.fn(), onDropTracks: vi.fn(), onRename: vi.fn(), onDelete: vi.fn() }
    const named = vi.fn()
    render(
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={NODES}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        edit={edit}
        newPlaylistRef={newPlaylistRef}
      />,
    )
    act(() => newPlaylistRef.current?.run({ name: 'Matching', onName: named }))
    const field = screen.getByTestId('source-tree-name') as HTMLInputElement
    expect(field).toHaveFocus()
    expect(field.value).toBe('Matching')
    expect(field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0)).toBe('Matching')
    fireEvent.change(field, { target: { value: 'Bolo sábado' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(named).toHaveBeenCalledWith('Bolo sábado')
    expect(edit.onCreate).not.toHaveBeenCalled()
  })

  // A new creation started while the field is open is a new name: the field must not keep the
  // text, nor the purpose, of the one it replaces.
  it("starts a fresh field for each creation, so a plain playlist never takes Matching's name and Matching never takes an empty one", () => {
    const newPlaylistRef: { current: NewPlaylist | null } = { current: null }
    const edit = { onCreate: vi.fn(), onDropTracks: vi.fn(), onRename: vi.fn(), onDelete: vi.fn() }
    const named = vi.fn()
    render(
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={NODES}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        edit={edit}
        newPlaylistRef={newPlaylistRef}
      />,
    )
    const field = () => screen.getByTestId('source-tree-name') as HTMLInputElement
    act(() => newPlaylistRef.current?.run({ name: 'Matching', onName: named }))
    act(() => newPlaylistRef.current?.run())
    expect(field().value).toBe('')
    fireEvent.change(field(), { target: { value: 'Bolo' } })
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(edit.onCreate).toHaveBeenCalledWith('root', 'Bolo', false)
    expect(named).not.toHaveBeenCalled()

    act(() => newPlaylistRef.current?.run())
    fireEvent.change(field(), { target: { value: 'Medio' } })
    act(() => newPlaylistRef.current?.run({ name: 'Matching', onName: named }))
    expect(field().value).toBe('Matching')
    expect(field()).toHaveFocus()
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(named).toHaveBeenCalledWith('Matching')
    expect(edit.onCreate).toHaveBeenCalledTimes(1)
  })

  it('keeps the name field focused when the palette that ran it hands focus back as it closes', () => {
    const newPlaylistRef: { current: NewPlaylist | null } = { current: null }
    const edit = { onCreate: vi.fn(), onDropTracks: vi.fn(), onRename: vi.fn(), onDelete: vi.fn() }
    function Palette({ opener }: { opener: HTMLElement }) {
      useEffect(() => () => opener.focus(), [opener])
      return null
    }
    function Harness() {
      const [open, setOpen] = useState(true)
      const opener = document.getElementById('opener') as HTMLElement
      return (
        <>
          <SourceTree
            width={236}
            title="rekordbox"
            source="rekordbox"
            nodes={NODES}
            failed={false}
            selectedId={null}
            onSelect={vi.fn()}
            edit={edit}
            newPlaylistRef={newPlaylistRef}
          />
          {open && <Palette opener={opener} />}
          <button
            type="button"
            data-testid="palette-run"
            onClick={() => {
              newPlaylistRef.current?.run()
              setOpen(false)
            }}
          />
        </>
      )
    }
    const opener = document.createElement('button')
    opener.id = 'opener'
    document.body.append(opener)
    render(<Harness />)
    fireEvent.click(screen.getByTestId('palette-run'))
    expect(screen.getByTestId('source-tree-name')).toHaveFocus()
    opener.remove()
  })

  it('creates a folder inside a folder from its menu, opening it to show where', () => {
    const { edit } = setup(null, true)
    fireEvent.contextMenu(screen.getByTestId('source-node-bases'))
    fireEvent.click(screen.getByTestId('source-tree-new-folder-inside'))
    expect(screen.getByTestId('source-node-bt')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('source-tree-name'), { target: { value: 'Fijas' } })
    fireEvent.keyDown(screen.getByTestId('source-tree-name'), { key: 'Enter' })
    expect(edit.onCreate).toHaveBeenCalledWith('bases', 'Fijas', true)
  })

  it('creates nothing for an empty name, and Escape gives up', () => {
    const { edit } = setup(null, true)
    fireEvent.click(screen.getByTestId('source-tree-new-folder'))
    fireEvent.keyDown(screen.getByTestId('source-tree-name'), { key: 'Enter' })
    fireEvent.click(screen.getByTestId('source-tree-new-folder'))
    fireEvent.change(screen.getByTestId('source-tree-name'), { target: { value: 'x' } })
    fireEvent.keyDown(screen.getByTestId('source-tree-name'), { key: 'Escape' })
    expect(edit.onCreate).not.toHaveBeenCalled()
  })

  // Finder's rule: clicking away keeps what was typed, and an empty name is no playlist.
  it('creates with the typed name when the field loses focus, and nothing when it is empty', () => {
    const { edit } = setup(null, true)
    fireEvent.click(screen.getByTestId('source-tree-new-playlist'))
    fireEvent.change(screen.getByTestId('source-tree-name'), { target: { value: 'Bolo' } })
    fireEvent.blur(screen.getByTestId('source-tree-name'))
    expect(edit.onCreate).toHaveBeenCalledWith('root', 'Bolo', false)
    fireEvent.click(screen.getByTestId('source-tree-new-playlist'))
    fireEvent.blur(screen.getByTestId('source-tree-name'))
    expect(edit.onCreate).toHaveBeenCalledTimes(1)
  })

  // The drag itself says the tracks go in on drop; the badge only needs the number.
  it('lights a playlist under a file drag and shows a bare +count of what will land in it', () => {
    const { edit } = setup(null, true)
    const house = screen.getByTestId('source-node-house')
    const dt = files('a.wav', 'b.wav')
    fireEvent.dragOver(house, { dataTransfer: dt })
    expect(house).toHaveAttribute('data-drop-target')
    expect(screen.getByTestId('source-drop-count')).toHaveTextContent(/^\+2$/)
    fireEvent.drop(house, { dataTransfer: dt })
    expect(edit.onDropTracks).toHaveBeenCalledWith(NODES[2], dt.files)
    expect(house).not.toHaveAttribute('data-drop-target')
  })

  // Rows dragged out of the list are known from the holder; the drop must take them even
  // when the OS drag brings no files into Surco's own window.
  it('takes rows dragged from the list when no files arrive', () => {
    const { edit } = setup(null, true)
    setDraggedRows(['a', 'b', 'c'])
    const house = screen.getByTestId('source-node-house')
    const dt = fakeDataTransfer()
    fireEvent.dragOver(house, { dataTransfer: dt })
    expect(screen.getByTestId('source-drop-count')).toHaveTextContent(/^\+3$/)
    fireEvent.drop(house, { dataTransfer: dt })
    expect(edit.onDropTracks).toHaveBeenCalledWith(NODES[2], [])
  })

  // The badge sits in the column of playlist tallies, which group thousands; an ungrouped
  // "+1234" beside "2,419" reads as a different kind of number.
  it('groups the thousands of a large drop like the tallies beside it', () => {
    setup(null, true)
    setDraggedRows(Array.from({ length: 1234 }, (_, i) => `r${i}`))
    fireEvent.dragOver(screen.getByTestId('source-node-house'), {
      dataTransfer: fakeDataTransfer(),
    })
    expect(screen.getByTestId('source-drop-count')).toHaveTextContent(/^\+1,234$/)
  })

  // A record outlives a drag-out that ended in Finder. A link or text dragged from a browser
  // afterwards is not those rows: taking it would write them into the DJ's playlist unasked.
  it('takes no link or text drag for the rows of an earlier drag-out', () => {
    const { edit } = setup(null, true)
    setDraggedRows(['a', 'b', 'c'])
    const house = screen.getByTestId('source-node-house')
    const dt = fakeDataTransfer()
    dt.setData('text/uri-list', 'https://example.com')
    fireEvent.dragOver(house, { dataTransfer: dt })
    expect(house).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(house, { dataTransfer: dt })
    expect(edit.onDropTracks).not.toHaveBeenCalled()
  })

  // The count is what the drop will add: Finder's files, not the rows of a stale record.
  it('counts the files of a Finder drag, not the rows of an earlier drag-out', () => {
    setup(null, true)
    setDraggedRows(['a', 'b', 'c'])
    fireEvent.dragOver(screen.getByTestId('source-node-house'), { dataTransfer: files('x.wav') })
    expect(screen.getByTestId('source-drop-count')).toHaveTextContent(/^\+1$/)
  })

  // Two selected copies of a track are one file to the OS and two rows to the playlist: the
  // badge says what the drop will add, and the add repeats the track.
  it('counts both copies of a track dragged from the list, though the OS shows their one file', () => {
    setup(null, true)
    setDraggedRows(['a', 'a~1'])
    fireEvent.dragOver(screen.getByTestId('source-node-house'), { dataTransfer: files('a.wav') })
    expect(screen.getByTestId('source-drop-count')).toHaveTextContent(/^\+2$/)
  })

  // A folder holds playlists, not tracks; a drop there must neither write anything nor
  // fall through to the window, which would import the files into the list.
  it('takes no drop on a folder and keeps it from reaching the window import', () => {
    const { edit, onOuterDrop } = setup(null, true)
    const bases = screen.getByTestId('source-node-bases')
    const dt = files('a.wav')
    fireEvent.dragOver(bases, { dataTransfer: dt })
    expect(bases).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(bases, { dataTransfer: dt })
    expect(edit.onDropTracks).not.toHaveBeenCalled()
    expect(onOuterDrop).not.toHaveBeenCalled()
  })

  it('offers no editing where the source is read-only', () => {
    setup()
    expect(screen.queryByTestId('source-tree-new-playlist')).not.toBeInTheDocument()
    fireEvent.contextMenu(screen.getByTestId('source-node-bases'))
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
  })

  // Cmd-Tab or a click on rekordbox blurs the field without the user having finished typing;
  // committing there would write a half-typed name into the real collection.
  it('keeps the name field open when the window itself loses focus', () => {
    const { edit } = setup(null, true)
    fireEvent.click(screen.getByTestId('source-tree-new-playlist'))
    fireEvent.change(screen.getByTestId('source-tree-name'), { target: { value: 'Bo' } })
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    fireEvent.blur(screen.getByTestId('source-tree-name'))
    hasFocus.mockRestore()
    expect(edit.onCreate).not.toHaveBeenCalled()
    expect(screen.getByTestId('source-tree-name')).toBeInTheDocument()
  })

  it('creates once when Enter is followed by the blur of the removed field', () => {
    const { edit } = setup(null, true)
    fireEvent.click(screen.getByTestId('source-tree-new-playlist'))
    const field = screen.getByTestId('source-tree-name')
    fireEvent.change(field, { target: { value: 'Bolo' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    fireEvent.blur(field)
    expect(edit.onCreate).toHaveBeenCalledTimes(1)
  })

  it('keeps the highlight while the pointer moves between a playlist and its own children', () => {
    setup(null, true)
    const house = screen.getByTestId('source-node-house')
    const dt = files('a.wav')
    fireEvent.dragOver(house, { dataTransfer: dt })
    fireEvent.dragLeave(house, { relatedTarget: house.querySelector('span') })
    expect(house).toHaveAttribute('data-drop-target')
    fireEvent.dragLeave(house, { relatedTarget: document.body })
    expect(house).not.toHaveAttribute('data-drop-target')
  })

  it('keeps a drop on the title or the search box from reaching the window import', () => {
    const { edit, onOuterDrop } = setup(null, true)
    fireEvent.drop(screen.getByTestId('source-tree-search'), { dataTransfer: files('a.wav') })
    fireEvent.drop(screen.getByText('rekordbox'), { dataTransfer: files('a.wav') })
    expect(edit.onDropTracks).not.toHaveBeenCalled()
    expect(onOuterDrop).not.toHaveBeenCalled()
  })

  it('clears an active search when a playlist is created, so the new field is visible', () => {
    setup(null, true)
    fireEvent.change(screen.getByTestId('source-tree-search'), { target: { value: 'house' } })
    fireEvent.click(screen.getByTestId('source-tree-new-playlist'))
    expect(screen.getByTestId('source-tree-search')).toHaveValue('')
    expect(screen.getByTestId('source-tree-name')).toBeInTheDocument()
  })

  it('counts only files of a Finder drag, not the text or links that ride along', () => {
    setup(null, true)
    const house = screen.getByTestId('source-node-house')
    const dt = files('a.wav', 'b.wav')
    dt.items = [{ kind: 'file' }, { kind: 'file' }, { kind: 'string' }]
    fireEvent.dragOver(house, { dataTransfer: dt })
    expect(screen.getByTestId('source-drop-count')).toHaveTextContent(/^\+2$/)
  })
})

// The folder menu opens at the click; from a folder low in a long tree its items ran past
// the bottom of the window, out of reach.
describe('SourceTree folder menu placement', () => {
  const size = { width: window.innerWidth, height: window.innerHeight }
  afterEach(() => {
    vi.restoreAllMocks()
    Object.assign(window, { innerWidth: size.width, innerHeight: size.height })
  })
  const openAt = (clientX: number, clientY: number) => {
    Object.assign(window, { innerWidth: 1200, innerHeight: 882 })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset.testid !== 'source-tree-menu') return new DOMRect(0, 0, 0, 0)
      return new DOMRect(0, 0, 190, 80)
    })
    setup(null, true)
    fireEvent.contextMenu(screen.getByTestId('source-node-bases'), { clientX, clientY })
    return screen.getByTestId('source-tree-menu')
  }

  it('stays inside the window when opened near its bottom right corner', () => {
    const menu = openAt(1150, 860)
    expect(Number.parseFloat(menu.style.left) + 190).toBeLessThanOrEqual(1200)
    expect(Number.parseFloat(menu.style.top) + 80).toBeLessThanOrEqual(882)
  })

  it('opens at the click when it fits', () => {
    const menu = openAt(100, 200)
    expect(menu.style.left).toBe('100px')
    expect(menu.style.top).toBe('200px')
  })
})

describe('SourceTree rename and delete', () => {
  const openMenu = (id: string) =>
    fireEvent.contextMenu(screen.getByTestId(`source-node-${id}`), { clientX: 10, clientY: 10 })

  it('offers Rename and Delete on a playlist', () => {
    setup(null, true)
    openMenu('house')
    expect(screen.getByTestId('source-tree-rename')).toBeInTheDocument()
    expect(screen.getByTestId('source-tree-delete')).toBeInTheDocument()
    expect(screen.queryByTestId('source-tree-new-playlist-inside')).toBeNull()
  })

  const folderOf = (...names: string[]): SourceNode[] => [
    {
      id: 'genre',
      name: 'Genre',
      kind: 'folder',
      count: names.length,
      children: names.map((name) => ({
        id: `id-${name}`,
        name,
        kind: 'playlist',
        count: name.startsWith('-') ? 0 : 1,
      })),
    },
  ]

  it('sorts a folder by name as a DJ reads it: accents, case and numbers included', () => {
    const { edit } = setup(null, true, folderOf('House 10', 'techno', 'House 2', 'Électro'))
    openMenu('genre')
    fireEvent.click(screen.getByTestId('source-tree-sort'))
    expect(edit.onSort).toHaveBeenCalledWith(expect.objectContaining({ id: 'genre' }), [
      'id-Électro',
      'id-House 2',
      'id-House 10',
      'id-techno',
    ])
    expect(screen.queryByTestId('source-tree-menu')).toBeNull()
  })

  it('keeps the lines a DJ splits a folder with in place and sorts each part alone', () => {
    const { edit } = setup(null, true, folderOf('b', 'a', '-----', 'd', 'c'))
    openMenu('genre')
    fireEvent.click(screen.getByTestId('source-tree-sort'))
    expect(edit.onSort.mock.calls[0][1]).toEqual(['id-a', 'id-b', 'id------', 'id-c', 'id-d'])
  })

  it('offers no sort on a playlist nor on a folder already in order', () => {
    setup(null, true, [...folderOf('a', 'b'), NODES[2]])
    openMenu('genre')
    expect(screen.queryByTestId('source-tree-sort')).toBeNull()
    fireEvent.keyDown(screen.getByTestId('source-tree-menu'), { key: 'Escape' })
    openMenu('house')
    expect(screen.queryByTestId('source-tree-sort')).toBeNull()
  })

  it('renames in place, Enter keeps the name and Escape drops it', () => {
    const { edit } = setup(null, true)
    openMenu('house')
    fireEvent.click(screen.getByTestId('source-tree-rename'))
    const field = screen.getByTestId('source-tree-rename-field')
    expect(field).toHaveValue('House')
    fireEvent.change(field, { target: { value: 'House 26' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(edit.onRename).toHaveBeenCalledWith(expect.objectContaining({ id: 'house' }), 'House 26')
    openMenu('house')
    fireEvent.click(screen.getByTestId('source-tree-rename'))
    fireEvent.keyDown(screen.getByTestId('source-tree-rename-field'), { key: 'Escape' })
    expect(edit.onRename).toHaveBeenCalledTimes(1)
  })

  it('writes nothing for an unchanged name', () => {
    const { edit } = setup(null, true)
    openMenu('house')
    fireEvent.click(screen.getByTestId('source-tree-rename'))
    fireEvent.keyDown(screen.getByTestId('source-tree-rename-field'), { key: 'Enter' })
    expect(edit.onRename).not.toHaveBeenCalled()
  })

  it('writes nothing for an empty name', () => {
    const { edit } = setup(null, true)
    openMenu('house')
    fireEvent.click(screen.getByTestId('source-tree-rename'))
    const field = screen.getByTestId('source-tree-rename-field')
    fireEvent.change(field, { target: { value: '   ' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(edit.onRename).not.toHaveBeenCalled()
  })

  it('confirms a folder delete with what it holds and says the tracks stay', () => {
    const { edit } = setup(null, true)
    openMenu('cant')
    fireEvent.click(screen.getByTestId('source-tree-delete'))
    expect(
      screen.getByText(
        'Delete the folder “CANTADITAS” and what is inside? 1 playlist and 1 folder. The tracks stay in the collection.',
      ),
    ).toBeInTheDocument()
    expect(edit.onDelete).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('confirm-ok'))
    expect(edit.onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'cant' }))
  })

  it('shows the rename field for a search hit inside a closed folder', () => {
    setup(null, true)
    fireEvent.change(screen.getByTestId('source-tree-search'), { target: { value: 'todas' } })
    openMenu('ct')
    fireEvent.click(screen.getByTestId('source-tree-rename'))
    expect(screen.getByTestId('source-tree-rename-field')).toHaveValue('Todas')
  })

  it('keeps the children of an open folder visible while it is renamed', () => {
    setup(null, true)
    fireEvent.click(screen.getByTestId('source-node-bases'))
    openMenu('bases')
    fireEvent.click(screen.getByTestId('source-tree-rename'))
    expect(screen.getByTestId('source-tree-rename-field')).toHaveValue('BASES')
    expect(screen.getByTestId('source-node-bt')).toBeInTheDocument()
  })

  it('keeps the new name when the field loses focus', () => {
    const { edit } = setup(null, true)
    openMenu('house')
    fireEvent.click(screen.getByTestId('source-tree-rename'))
    const field = screen.getByTestId('source-tree-rename-field')
    fireEvent.change(field, { target: { value: 'House 26' } })
    fireEvent.blur(field)
    expect(edit.onRename).toHaveBeenCalledWith(expect.objectContaining({ id: 'house' }), 'House 26')
  })

  it('sends nothing when the delete confirmation is cancelled', () => {
    const { edit } = setup(null, true)
    openMenu('house')
    fireEvent.click(screen.getByTestId('source-tree-delete'))
    fireEvent.click(screen.getByTestId('confirm-cancel'))
    expect(edit.onDelete).not.toHaveBeenCalled()
    expect(screen.queryByTestId('confirm-ok')).toBeNull()
  })

  it('closes its menu on Escape without the key reaching the window, where it would clear the track selection', () => {
    setup(null, true)
    openMenu('house')
    const seen = vi.fn()
    window.addEventListener('keydown', seen)
    const menu = screen.getByTestId('source-tree-menu')
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    fireEvent.keyDown(menu, { key: 'ArrowUp' })
    fireEvent.keyDown(menu, { key: 'Home' })
    fireEvent.keyDown(menu, { key: 'End' })
    fireEvent.keyDown(menu, { key: 'Enter' })
    fireEvent.keyDown(menu, { key: 'Escape' })
    window.removeEventListener('keydown', seen)
    expect(seen).not.toHaveBeenCalled()
    expect(screen.queryByTestId('source-tree-menu')).toBeNull()
  })

  it('walks its menu items with the arrows instead of stepping the track list behind it', () => {
    setup(null, true)
    openMenu('house')
    const menu = screen.getByTestId('source-tree-menu')
    expect(screen.getByTestId('source-tree-paste-tracklist')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('source-tree-rename')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'End' })
    expect(screen.getByTestId('source-tree-delete')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('source-tree-paste-tracklist')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowUp' })
    expect(screen.getByTestId('source-tree-delete')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'Home' })
    expect(screen.getByTestId('source-tree-paste-tracklist')).toHaveFocus()
  })

  it('hands focus back to the playlist that opened its menu, so the keyboard user is not left on the page', () => {
    setup(null, true)
    const node = screen.getByTestId('source-node-house')
    node.focus()
    openMenu('house')
    expect(node).not.toHaveFocus()
    fireEvent.keyDown(screen.getByTestId('source-tree-menu'), { key: 'Escape' })
    expect(node).toHaveFocus()
  })

  // Tab did nothing to the open menu: focus walked into its items and on behind it while
  // the menu stayed up over the tree. Tab means the next control, so the menu closes and
  // the move goes on from the playlist it was opened on, both ways.
  it.each([
    ['Tab', false],
    ['Shift+Tab', true],
  ])('closes its menu on %s and lets it carry on from the playlist', (_name, shiftKey) => {
    setup(null, true)
    const node = screen.getByTestId('source-node-house')
    node.focus()
    openMenu('house')
    const carriedOn = fireEvent.keyDown(screen.getByTestId('source-tree-rename'), {
      key: 'Tab',
      shiftKey,
    })
    expect(carriedOn).toBe(true)
    expect(screen.queryByTestId('source-tree-menu')).toBeNull()
    expect(node).toHaveFocus()
  })

  it('closes the delete confirmation on Escape and keeps it and the arrows from the track selection behind it', () => {
    const { edit } = setup(null, true)
    openMenu('house')
    fireEvent.click(screen.getByTestId('source-tree-delete'))
    const reachesApp = vi.fn()
    const appShortcuts = (e: KeyboardEvent) => {
      if (!e.defaultPrevented) reachesApp(e.key)
    }
    window.addEventListener('keydown', appShortcuts)
    fireEvent.keyDown(screen.getByTestId('confirm-cancel'), { key: 'ArrowDown' })
    fireEvent.keyDown(screen.getByTestId('confirm-cancel'), { key: 'ArrowUp' })
    fireEvent.keyDown(screen.getByTestId('confirm-cancel'), { key: 'Escape' })
    window.removeEventListener('keydown', appShortcuts)
    expect(reachesApp).not.toHaveBeenCalled()
    expect(screen.queryByTestId('confirm-ok')).toBeNull()
    expect(edit.onDelete).not.toHaveBeenCalled()
  })

  it('gives up a rename on Escape without the key reaching the window, where it would clear the track selection', () => {
    const { edit } = setup(null, true)
    openMenu('house')
    fireEvent.click(screen.getByTestId('source-tree-rename'))
    const seen = vi.fn()
    window.addEventListener('keydown', seen)
    fireEvent.keyDown(screen.getByTestId('source-tree-rename-field'), { key: 'Escape' })
    window.removeEventListener('keydown', seen)
    expect(seen).not.toHaveBeenCalled()
    expect(screen.queryByTestId('source-tree-rename-field')).toBeNull()
    expect(edit.onRename).not.toHaveBeenCalled()
  })

  it('gives up a new name on Escape without the key reaching the window, where it would clear the track selection', () => {
    const { edit } = setup(null, true)
    fireEvent.click(screen.getByTestId('source-tree-new-playlist'))
    const seen = vi.fn()
    window.addEventListener('keydown', seen)
    fireEvent.keyDown(screen.getByTestId('source-tree-name'), { key: 'Escape' })
    window.removeEventListener('keydown', seen)
    expect(seen).not.toHaveBeenCalled()
    expect(screen.queryByTestId('source-tree-name')).toBeNull()
    expect(edit.onCreate).not.toHaveBeenCalled()
  })

  it('confirms a playlist delete before anything is sent', () => {
    const { edit } = setup(null, true)
    openMenu('house')
    fireEvent.click(screen.getByTestId('source-tree-delete'))
    expect(
      screen.getByText('Delete the playlist “House”? The tracks stay in the collection.'),
    ).toBeInTheDocument()
    expect(edit.onDelete).not.toHaveBeenCalled()
  })
})

describe('SourceTree Recently added', () => {
  const RECENT: SourceNode = {
    id: RECENTLY_ADDED_ID,
    name: 'Recently added',
    kind: 'playlist',
    count: 12,
  }
  const node = () => screen.getByTestId(`source-node-${RECENTLY_ADDED_ID}`)

  it('marks it with a clock, so it reads as Surco’s list and not one of the DJ’s playlists', () => {
    setup(null, true, [RECENT, ...NODES])
    expect(screen.getByTestId('source-node-recent-icon')).toBeInTheDocument()
    expect(screen.getAllByTestId('source-node-recent-icon')).toHaveLength(1)
  })

  it('opens like any playlist', () => {
    const onSelect = setup(null, true, [RECENT, ...NODES])
    fireEvent.click(node())
    expect(onSelect).toHaveBeenCalledWith(RECENT, [])
  })

  // It is not a rekordbox playlist: a rename or delete would be sent to a playlist that
  // does not exist in the collection.
  it('offers no rename or delete', () => {
    setup(null, true, [RECENT, ...NODES])
    fireEvent.contextMenu(node(), { clientX: 10, clientY: 10 })
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
  })

  // What is in it is decided by when tracks entered the collection, so a drop has nowhere to
  // go, and it must not fall through to the window import either.
  it('takes no drop and keeps it from reaching the window import', () => {
    const { edit, onOuterDrop } = setup(null, true, [RECENT, ...NODES])
    const dt = files('a.wav')
    fireEvent.dragOver(node(), { dataTransfer: dt })
    expect(node()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(node(), { dataTransfer: dt })
    expect(edit.onDropTracks).not.toHaveBeenCalled()
    expect(onOuterDrop).not.toHaveBeenCalled()
  })

  it('takes no node dropped before, after or on it, since its place is Surco’s and not the collection’s', () => {
    const { edit, onOuterDrop } = setup(null, true, [RECENT, ...NODES])
    const dt = dragNode('house')
    over(node(), 3, dt)
    expect(screen.queryByTestId('source-tree-drop-line')).toBeNull()
    expect(node()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(node(), { dataTransfer: dt })
    expect(edit.onMove).not.toHaveBeenCalled()
    expect(onOuterDrop).not.toHaveBeenCalled()
  })
})

describe('SourceTree smart playlists', () => {
  const SMART: SourceNode = {
    id: '900',
    name: 'Electronic 2026',
    kind: 'playlist',
    count: 138,
    smart: true,
  }
  const node = () => screen.getByTestId('source-node-900')

  it('marks it apart from a normal playlist, as rekordbox does, since its tracks come from rules', () => {
    setup(null, true, [SMART, ...NODES])
    expect(screen.getAllByTestId('source-node-smart-icon')).toHaveLength(1)
  })

  it('opens like any playlist', () => {
    const onSelect = setup(null, true, [SMART, ...NODES])
    fireEvent.click(node())
    expect(onSelect).toHaveBeenCalledWith(SMART, [])
  })

  it('offers only Rename and Delete, since adding tracks to it would fight its rules', () => {
    setup(null, true, [SMART, ...NODES])
    fireEvent.contextMenu(node(), { clientX: 10, clientY: 10 })
    const items = within(screen.getByTestId('source-tree-menu'))
      .getAllByRole('menuitem')
      .map((item) => item.dataset.testid)
    expect(items).toEqual(['source-tree-rename', 'source-tree-delete'])
  })

  it('renames it in place and deletes it after the confirmation', () => {
    const { edit } = setup(null, true, [SMART, ...NODES])
    fireEvent.contextMenu(node(), { clientX: 10, clientY: 10 })
    fireEvent.click(screen.getByTestId('source-tree-rename'))
    const field = screen.getByTestId('source-tree-rename-field')
    fireEvent.change(field, { target: { value: 'Electronic 2027' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(edit.onRename).toHaveBeenCalledWith(SMART, 'Electronic 2027')
    fireEvent.contextMenu(node(), { clientX: 10, clientY: 10 })
    fireEvent.click(screen.getByTestId('source-tree-delete'))
    fireEvent.click(screen.getByTestId('confirm-ok'))
    expect(edit.onDelete).toHaveBeenCalledWith(SMART)
  })

  it('takes no drop, since its rules decide what is in it', () => {
    const { edit, onOuterDrop } = setup(null, true, [SMART, ...NODES])
    const dt = files('a.wav')
    fireEvent.dragOver(node(), { dataTransfer: dt })
    expect(node()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(node(), { dataTransfer: dt })
    expect(edit.onDropTracks).not.toHaveBeenCalled()
    expect(onOuterDrop).not.toHaveBeenCalled()
  })

  it('is not dragged to another place in the tree', () => {
    setup(null, true, [SMART, ...NODES])
    expect(node()).not.toHaveAttribute('draggable', 'true')
  })
})

// Engine keeps a smart list's place among its siblings by pointers Surco writes as Engine does,
// so one is moved like a playlist; its rules fill it, so nothing ever lands inside it.
describe('SourceTree Engine smart lists', () => {
  const ENGINE_SMART: SourceNode = {
    id: 'engine-smart:x-ext',
    name: 'Extended',
    kind: 'playlist',
    count: 3,
    smart: true,
  }
  const node = () => screen.getByTestId('source-node-engine-smart:x-ext')

  it('drags an Engine smart list to another place, inside a folder or among playlists', () => {
    const { edit } = setup(null, true, [ENGINE_SMART, ...NODES])
    expect(node()).toHaveAttribute('draggable', 'true')
    const dt = dragNode('engine-smart:x-ext')
    const bases = screen.getByTestId('source-node-bases')
    over(bases, 14, dt)
    fireEvent.drop(bases, { dataTransfer: dt })
    expect(edit.onMove).toHaveBeenCalledWith(ENGINE_SMART, 'bases', null, ['BASES'])
    const again = dragNode('engine-smart:x-ext')
    const house = screen.getByTestId('source-node-house')
    over(house, 3, again)
    fireEvent.drop(house, { dataTransfer: again })
    expect(edit.onMove).toHaveBeenLastCalledWith(ENGINE_SMART, 'root', 'house', [])
  })

  it('takes a node dropped before or after an Engine smart list, never inside it', () => {
    const { edit } = setup(null, true, [...NODES, ENGINE_SMART])
    const dt = dragNode('cant')
    over(node(), 3, dt)
    expect(screen.getByTestId('source-tree-drop-line')).toBeInTheDocument()
    expect(node()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(node(), { dataTransfer: dt })
    expect(edit.onMove).toHaveBeenCalledWith(NODES[0], 'root', 'engine-smart:x-ext', [])
    const again = dragNode('cant')
    over(node(), 14, again)
    expect(node()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(node(), { dataTransfer: again })
    expect(edit.onMove).toHaveBeenLastCalledWith(NODES[0], 'root', null, [])
  })

  it('takes no tracks dropped on an Engine smart list', () => {
    const { edit } = setup(null, true, [ENGINE_SMART, ...NODES])
    const dt = files('a.wav')
    fireEvent.dragOver(node(), { dataTransfer: dt })
    expect(node()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(node(), { dataTransfer: dt })
    expect(edit.onDropTracks).not.toHaveBeenCalled()
  })
})

describe('SourceTree Matching', () => {
  const MATCH: SourceNode = { id: MATCHING_ID, name: 'Matching', kind: 'playlist', count: 9 }
  const node = () => screen.getByTestId(`source-node-${MATCHING_ID}`)

  it('marks it with the two rings of the rekordbox Matching button, so the DJ recognises it', () => {
    setup(null, true, [MATCH, ...NODES])
    expect(within(node()).getByTestId('source-node-matching-icon')).toBeInTheDocument()
  })

  it('offers no rename or delete', () => {
    setup(null, true, [MATCH, ...NODES])
    fireEvent.contextMenu(node(), { clientX: 10, clientY: 10 })
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
  })

  it('takes no drop and keeps it from reaching the window import', () => {
    const { edit, onOuterDrop } = setup(null, true, [MATCH, ...NODES])
    const dt = files('a.wav')
    fireEvent.dragOver(node(), { dataTransfer: dt })
    expect(node()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(node(), { dataTransfer: dt })
    expect(edit.onDropTracks).not.toHaveBeenCalled()
    expect(onOuterDrop).not.toHaveBeenCalled()
  })

  it('takes no node dropped on it', () => {
    const { edit, onOuterDrop } = setup(null, true, [MATCH, ...NODES])
    const dt = dragNode('house')
    over(node(), 24, dt)
    expect(node()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(node(), { dataTransfer: dt })
    expect(edit.onMove).not.toHaveBeenCalled()
    expect(onOuterDrop).not.toHaveBeenCalled()
  })
})

describe('SourceTree Prepare', () => {
  const PREPARE: SourceNode = { id: PREPARE_ID, name: 'Prepare', kind: 'playlist', count: 4 }
  const node = () => screen.getByTestId(`source-node-${PREPARE_ID}`)

  // It is Surco's own list, not a playlist of the DJ program: a rename, a move or a drop would
  // be sent to a playlist that does not exist there.
  it('draws Prepare with its icon and its count, and never renames, drags or moves it', () => {
    const { edit } = setup(null, true, [PREPARE, ...NODES])
    expect(screen.getByTestId('source-node-prepare-icon')).toBeInTheDocument()
    expect(screen.getByTestId(`source-node-count-${PREPARE_ID}`)).toHaveTextContent('4')
    fireEvent.contextMenu(node(), { clientX: 10, clientY: 10 })
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
    expect(node()).not.toHaveAttribute('draggable', 'true')
    const moved = dragNode('house')
    over(node(), 24, moved)
    expect(node()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(node(), { dataTransfer: moved })
    expect(edit.onMove).not.toHaveBeenCalled()
  })

  // Copying or taking it elsewhere reads the playlist from the program, which does not have it.
  it('offers neither to copy its tracklist nor to take it to another program', () => {
    render(
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={[PREPARE, ...NODES]}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        onCopyTracklist={vi.fn()}
        onTakeTo={vi.fn()}
        takeTargets={['engine']}
      />,
    )
    fireEvent.contextMenu(screen.getByTestId('source-node-house'))
    expect(screen.getByTestId('source-tree-copy-tracklist')).toBeInTheDocument()
    expect(screen.getByTestId('source-tree-take-to')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByTestId('source-tree-menu'), { key: 'Escape' })
    fireEvent.contextMenu(node())
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
  })
})

describe('SourceTree To review', () => {
  const REVIEW: SourceNode = { id: TO_REVIEW_ID, name: 'To review', kind: 'playlist', count: 2 }
  const node = () => screen.getByTestId(`source-node-${TO_REVIEW_ID}`)

  // It is Surco's list of replaced tracks, not a playlist in the DJ program: a rename,
  // a move or a dropped track would be sent to a playlist that does not exist there.
  it('never renames, drags or drops onto To review, like the other fixed nodes', () => {
    const { edit, onOuterDrop } = setup(null, true, [REVIEW, ...NODES])
    fireEvent.contextMenu(node(), { clientX: 10, clientY: 10 })
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
    expect(node()).not.toHaveAttribute('draggable', 'true')
    expect(screen.getByTestId('source-node-house')).toHaveAttribute('draggable', 'true')
    const dt = files('a.wav')
    fireEvent.dragOver(node(), { dataTransfer: dt })
    expect(node()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(node(), { dataTransfer: dt })
    expect(edit.onDropTracks).not.toHaveBeenCalled()
    expect(onOuterDrop).not.toHaveBeenCalled()
    const moved = dragNode('house')
    over(node(), 24, moved)
    expect(node()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(node(), { dataTransfer: moved })
    expect(edit.onMove).not.toHaveBeenCalled()
  })

  // Hiding is all a DJ can do to Surco's own list: rename, delete or paste would reach a
  // playlist the DJ program does not have.
  it('offers only Hide on To review, and closes once it hides the list', () => {
    const onHideToReview = vi.fn()
    render(
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={[REVIEW, ...NODES]}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        edit={{
          onCreate: vi.fn(),
          onDropTracks: vi.fn(),
          onRename: vi.fn(),
          onDelete: vi.fn(),
          onPasteTracklist: vi.fn(),
          onSession: vi.fn(),
          onFill: vi.fn(),
        }}
        onHideToReview={onHideToReview}
      />,
    )
    fireEvent.contextMenu(node(), { clientX: 10, clientY: 10 })
    const menu = screen.getByTestId('source-tree-menu')
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((el) => el.dataset.testid),
    ).toEqual(['source-tree-hide-to-review'])
    fireEvent.click(within(menu).getByTestId('source-tree-hide-to-review'))
    expect(onHideToReview).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
  })

  // The row the menu came from is gone once hidden: the focus moves to the next row instead
  // of dropping to the page, so the keyboard carries on in the tree.
  it('moves the focus to the next row once To review is hidden', () => {
    function Tree() {
      const [nodes, setNodes] = useState([REVIEW, ...NODES])
      return (
        <SourceTree
          width={236}
          title="rekordbox"
          source="rekordbox"
          nodes={nodes}
          failed={false}
          selectedId={null}
          onSelect={vi.fn()}
          onHideToReview={() => setNodes(NODES)}
        />
      )
    }
    render(<Tree />)
    node().focus()
    fireEvent.contextMenu(node(), { clientX: 10, clientY: 10 })
    fireEvent.click(screen.getByTestId('source-tree-hide-to-review'))
    expect(screen.queryByTestId(`source-node-${TO_REVIEW_ID}`)).not.toBeInTheDocument()
    expect(screen.getByTestId('source-node-cant')).toHaveFocus()
  })

  it('opens no menu on To review when nothing can hide it', () => {
    setup(null, true, [REVIEW, ...NODES])
    fireEvent.contextMenu(node(), { clientX: 10, clientY: 10 })
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
  })

  it("marks To review with its own icon so it reads as Surco's list, not a playlist", () => {
    setup(null, true, [REVIEW, ...NODES])
    expect(within(node()).getByTestId('source-node-review-icon')).toBeInTheDocument()
    expect(screen.getAllByTestId('source-node-review-icon')).toHaveLength(1)
  })
})

describe('SourceTree All tracks', () => {
  const ALL: SourceNode = { id: ALL_TRACKS_ID, name: 'All tracks', kind: 'playlist', count: 2078 }
  const node = () => screen.getByTestId(`source-node-${ALL_TRACKS_ID}`)

  it('marks it with its own icon, so it reads as the whole collection and not a playlist', () => {
    setup(null, true, [ALL, ...NODES])
    expect(within(node()).getByTestId('source-node-all-icon')).toBeInTheDocument()
    expect(screen.queryByTestId('source-node-recent-icon')).not.toBeInTheDocument()
  })

  it('shows the whole collection’s count', () => {
    setup(null, true, [ALL, ...NODES])
    expect(node()).toHaveTextContent(formatCount(2078, i18n.language))
  })

  // It is the collection, not a playlist in it: a rename or delete would be sent to a
  // playlist that does not exist.
  it('offers no rename or delete', () => {
    setup(null, true, [ALL, ...NODES])
    fireEvent.contextMenu(node(), { clientX: 10, clientY: 10 })
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
  })

  // Everything in the collection is already in it, so a drop has nowhere to go, and it must
  // not fall through to the window import either.
  it('takes no drop and keeps it from reaching the window import', () => {
    const { edit, onOuterDrop } = setup(null, true, [ALL, ...NODES])
    const dt = files('a.wav')
    fireEvent.dragOver(node(), { dataTransfer: dt })
    expect(node()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(node(), { dataTransfer: dt })
    expect(edit.onDropTracks).not.toHaveBeenCalled()
    expect(onOuterDrop).not.toHaveBeenCalled()
  })

  it('takes no node dropped before, after or on it, since it is the collection and not a place in it', () => {
    const { edit, onOuterDrop } = setup(null, true, [ALL, ...NODES])
    const dt = dragNode('house')
    over(node(), 24, dt)
    expect(screen.queryByTestId('source-tree-drop-line')).toBeNull()
    expect(node()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(node(), { dataTransfer: dt })
    expect(edit.onMove).not.toHaveBeenCalled()
    expect(onOuterDrop).not.toHaveBeenCalled()
  })
})

describe('SourceTree on Serato crates', () => {
  const CRATES: SourceNode[] = [
    {
      id: 'A',
      name: 'A',
      kind: 'folder',
      count: 2,
      children: [
        {
          id: 'A%%B',
          name: 'B',
          kind: 'folder',
          count: 1,
          children: [{ id: 'A%%B%%C', name: 'C', kind: 'playlist', count: 1 }],
        },
      ],
    },
    { id: 'Z', name: 'Z', kind: 'playlist', count: 0 },
  ]

  function setupCrates(nodes: SourceNode[] = CRATES) {
    const onSelect = vi.fn()
    const edit = {
      onCreate: vi.fn(),
      onDropTracks: vi.fn(),
      onRename: vi.fn(),
      onDelete: vi.fn(),
      onMove: vi.fn(),
      crates: true as const,
    }
    render(
      <SourceTree
        width={236}
        title="Serato"
        source="serato"
        nodes={nodes}
        failed={false}
        selectedId={null}
        onSelect={onSelect}
        edit={edit}
      />,
    )
    return Object.assign(edit, { onSelect })
  }

  const PARENT: SourceNode[] = [
    {
      id: 'P',
      name: 'Parent',
      kind: 'playlist',
      count: 5,
      children: [
        { id: 'P%%Q', name: 'Q', kind: 'playlist', count: 1 },
        {
          id: 'P%%R',
          name: 'R',
          kind: 'playlist',
          count: 2,
          children: [{ id: 'P%%R%%S', name: 'Sub', kind: 'playlist', count: 1 }],
        },
      ],
    },
  ]

  it('opens a crate that holds subcrates on a click, listing its own tracks, and expands it from the chevron', () => {
    const { onSelect } = setupCrates(PARENT)
    const parent = screen.getByTestId('source-node-P')
    expect(parent).toHaveTextContent('5')
    fireEvent.click(parent)
    expect(onSelect).toHaveBeenCalledWith(PARENT[0], [])
    expect(screen.queryByTestId('source-node-P%%Q')).toBeNull()
    const chevron = screen.getByTestId('source-node-expand-P')
    expect(chevron).toHaveAttribute('aria-expanded', 'false')
    expect(chevron).toHaveAccessibleName('Subcrates of Parent')
    fireEvent.click(chevron)
    expect(chevron).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('source-node-P%%Q')).toBeInTheDocument()
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('takes tracks dropped on a crate that holds subcrates', () => {
    const edit = setupCrates(PARENT)
    const parent = screen.getByTestId('source-node-P')
    const dt = files('a.mp3')
    fireEvent.dragOver(parent, { dataTransfer: dt })
    fireEvent.drop(parent, { dataTransfer: dt })
    expect(edit.onDropTracks).toHaveBeenCalledWith(PARENT[0], expect.any(Array))
  })

  it('counts the subcrates nested under a crate that holds tracks when confirming its delete', () => {
    setupCrates(PARENT)
    fireEvent.contextMenu(screen.getByTestId('source-node-P'))
    fireEvent.click(screen.getByTestId('source-tree-delete'))
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Delete the crate “Parent” and its 3 subcrates? The tracks stay in Serato.',
    )
  })

  it('lists each hit once while searching, with no subcrates unfolded under a matching parent crate', () => {
    setupCrates(PARENT)
    fireEvent.click(screen.getByTestId('source-node-expand-P'))
    fireEvent.change(screen.getByTestId('source-tree-search'), { target: { value: 'r' } })
    expect(screen.getAllByTestId('source-node-P%%R')).toHaveLength(1)
    expect(screen.queryByTestId('source-node-expand-P')).toBeNull()
    expect(screen.queryByTestId('source-node-P%%Q')).toBeNull()
  })

  it('takes tracks dropped on the chevron of a crate that holds subcrates into that crate', () => {
    const edit = setupCrates(PARENT)
    const chevron = screen.getByTestId('source-node-expand-P')
    const dt = files('a.mp3')
    fireEvent.dragOver(chevron, { dataTransfer: dt })
    expect(screen.getByTestId('source-node-P')).toHaveAttribute('data-drop-target', 'true')
    fireEvent.drop(chevron, { dataTransfer: dt })
    expect(edit.onDropTracks).toHaveBeenCalledWith(PARENT[0], expect.any(Array))
  })

  it('finds a subcrate of a crate that holds tracks, and the crate itself, in the search', () => {
    setupCrates(PARENT)
    fireEvent.change(screen.getByTestId('source-tree-search'), { target: { value: 'sub' } })
    expect(screen.getByTestId('source-node-P%%R%%S')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('source-tree-search'), { target: { value: 'parent' } })
    expect(screen.getByTestId('source-node-P')).toBeInTheDocument()
  })

  it('offers a new crate in the header and never a folder', () => {
    setupCrates()
    expect(screen.getByTestId('source-tree-new-playlist')).toHaveAttribute(
      'aria-label',
      'New crate',
    )
    expect(screen.queryByTestId('source-tree-new-folder')).toBeNull()
  })

  it('offers a new crate inside any crate, not a folder, since a crate can hold crates', () => {
    const edit = setupCrates()
    fireEvent.contextMenu(screen.getByTestId('source-node-Z'))
    expect(screen.getByTestId('source-tree-new-playlist-inside')).toHaveTextContent('New crate')
    expect(screen.queryByTestId('source-tree-new-folder-inside')).toBeNull()
    fireEvent.click(screen.getByTestId('source-tree-new-playlist-inside'))
    fireEvent.change(screen.getByTestId('source-tree-name'), { target: { value: 'Sub' } })
    fireEvent.keyDown(screen.getByTestId('source-tree-name'), { key: 'Enter' })
    expect(edit.onCreate).toHaveBeenCalledWith('Z', 'Sub', false)
  })

  it('confirms a delete in crate words, counting every descendant subcrate', () => {
    setupCrates()
    fireEvent.contextMenu(screen.getByTestId('source-node-A'))
    fireEvent.click(screen.getByTestId('source-tree-delete'))
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Delete the crate “A” and its 2 subcrates? The tracks stay in Serato.',
    )
  })

  it('treats the whole crate row as inside and draws no line on Serato, where a crate is never placed between others', () => {
    const Y: SourceNode = { id: 'Y', name: 'Y', kind: 'playlist', count: 0 }
    const edit = setupCrates([Y, CRATES[1]])
    const dt = dragNode('Z')
    const target = screen.getByTestId('source-node-Y')
    over(target, 3, dt)
    expect(target).toHaveAttribute('data-drop-target')
    expect(screen.queryByTestId('source-tree-drop-line')).toBeNull()
    fireEvent.drop(target, { dataTransfer: dt })
    expect(edit.onMove).toHaveBeenCalledWith(CRATES[1], 'Y', null, ['Y'])
  })

  it('sends nothing for a crate dropped back on the crate it sits under, since Serato has no order to change', () => {
    const edit = setupCrates(PARENT)
    fireEvent.click(screen.getByTestId('source-node-expand-P'))
    const dt = dragNode('P%%Q')
    const parent = screen.getByTestId('source-node-P')
    over(parent, 14, dt)
    fireEvent.drop(parent, { dataTransfer: dt })
    expect(edit.onMove).not.toHaveBeenCalled()
  })

  it('sends nothing for a root crate dropped on the end of the tree, where it already is', () => {
    const edit = setupCrates()
    const dt = dragNode('A')
    const end = screen.getByTestId('source-tree-drop-end')
    fireEvent.dragOver(end, { dataTransfer: dt })
    fireEvent.drop(end, { dataTransfer: dt })
    expect(edit.onMove).not.toHaveBeenCalled()
  })

  const CLASH: SourceNode[] = [
    {
      id: 'A',
      name: 'A',
      kind: 'folder',
      count: 1,
      children: [{ id: 'A%%B', name: 'B', kind: 'playlist', count: 1 }],
    },
    {
      id: 'D',
      name: 'D',
      kind: 'folder',
      count: 1,
      children: [{ id: 'D%%b', name: 'b', kind: 'playlist', count: 1 }],
    },
    { id: 'b', name: 'b', kind: 'playlist', count: 0 },
  ]

  it('refuses a crate over a crate that already holds one of its name in any case, since Serato would refuse the move', () => {
    const edit = setupCrates(CLASH)
    fireEvent.click(screen.getByTestId('source-node-A'))
    const dt = dragNode('A%%B')
    const target = screen.getByTestId('source-node-D')
    over(target, 14, dt)
    expect(target).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(target, { dataTransfer: dt })
    expect(edit.onMove).not.toHaveBeenCalled()
  })

  it('refuses a crate on the end of the tree when a root crate already has its name', () => {
    const edit = setupCrates(CLASH)
    fireEvent.click(screen.getByTestId('source-node-A'))
    const dt = dragNode('A%%B')
    const end = screen.getByTestId('source-tree-drop-end')
    expect(fireEvent.dragOver(end, { dataTransfer: dt })).toBe(true)
    fireEvent.drop(end, { dataTransfer: dt })
    expect(edit.onMove).not.toHaveBeenCalled()
  })

  it('confirms a delete of a crate with no subcrates in short words', () => {
    setupCrates()
    fireEvent.contextMenu(screen.getByTestId('source-node-Z'))
    fireEvent.click(screen.getByTestId('source-tree-delete'))
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Delete the crate “Z”? The tracks stay in Serato.',
    )
  })
})

describe('SourceTree copy tracklist', () => {
  const openMenu = (id: string) =>
    fireEvent.contextMenu(screen.getByTestId(`source-node-${id}`), { clientX: 10, clientY: 10 })
  const tree = (props: Partial<React.ComponentProps<typeof SourceTree>> = {}) => {
    const onCopyTracklist = vi.fn()
    render(
      <SourceTree
        width={236}
        title="Music"
        source="appleMusic"
        nodes={NODES}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        onCopyTracklist={onCopyTracklist}
        {...props}
      />,
    )
    return onCopyTracklist
  }

  // Music and the other read-only trees have no menu of their own: copying a set out of
  // them is the one thing a right click there can do.
  it('opens a menu with only Copy tracklist on a playlist of a read-only tree', () => {
    const onCopyTracklist = tree()
    openMenu('house')
    const items = within(screen.getByTestId('source-tree-menu')).getAllByRole('menuitem')
    expect(items.map((i) => i.getAttribute('data-testid'))).toEqual(['source-tree-copy-tracklist'])
    expect(items[0]).toHaveTextContent('Copy tracklist')
    fireEvent.click(items[0])
    expect(onCopyTracklist).toHaveBeenCalledWith(expect.objectContaining({ id: 'house' }))
    expect(screen.queryByTestId('source-tree-menu')).toBeNull()
  })

  it('puts Copy tracklist right after Paste tracklist in an editable tree', () => {
    const edit = {
      onCreate: vi.fn(),
      onDropTracks: vi.fn(),
      onRename: vi.fn(),
      onDelete: vi.fn(),
      onPasteTracklist: vi.fn(),
    }
    tree({ source: 'rekordbox', edit })
    openMenu('house')
    const items = within(screen.getByTestId('source-tree-menu')).getAllByRole('menuitem')
    expect(items.map((i) => i.getAttribute('data-testid'))).toEqual([
      'source-tree-paste-tracklist',
      'source-tree-copy-tracklist',
      'source-tree-rename',
      'source-tree-delete',
    ])
  })

  it('offers it on a locked playlist, which keeps every other item away', () => {
    const edit = {
      onCreate: vi.fn(),
      onDropTracks: vi.fn(),
      onRename: vi.fn(),
      onDelete: vi.fn(),
      onPasteTracklist: vi.fn(),
    }
    tree({ source: 'traktor', edit, fixed: (n) => (n.id === 'house' ? 'locked' : null) })
    openMenu('house')
    const items = within(screen.getByTestId('source-tree-menu')).getAllByRole('menuitem')
    expect(items.map((i) => i.getAttribute('data-testid'))).toEqual(['source-tree-copy-tracklist'])
  })

  it('offers it on a smart playlist, whose tracks are a set like any other', () => {
    tree({ nodes: [{ id: 'sm', name: 'Smart', kind: 'playlist', count: 5, smart: true }] })
    openMenu('sm')
    expect(screen.getByTestId('source-tree-copy-tracklist')).toBeInTheDocument()
  })

  it('offers Rename and Delete on an Engine smart list beside Copy tracklist, and nothing main still refuses there', () => {
    const edit = {
      onCreate: vi.fn(),
      onDropTracks: vi.fn(),
      onRename: vi.fn(),
      onDelete: vi.fn(),
      onPasteTracklist: vi.fn(),
    }
    tree({
      source: 'engine',
      edit,
      nodes: [
        { id: 'engine-smart:abc-123', name: 'Extended', kind: 'playlist', count: 5, smart: true },
      ],
    })
    openMenu('engine-smart:abc-123')
    const items = within(screen.getByTestId('source-tree-menu')).getAllByRole('menuitem')
    expect(items.map((i) => i.getAttribute('data-testid'))).toEqual([
      'source-tree-copy-tracklist',
      'source-tree-rename',
      'source-tree-delete',
    ])
  })

  it('opens no menu on a folder or an empty playlist of a read-only tree', () => {
    tree({
      nodes: [
        { id: 'f', name: 'F', kind: 'folder', count: 1, children: [] },
        { id: 'e', name: 'Empty', kind: 'playlist', count: 0 },
      ],
    })
    openMenu('f')
    expect(screen.queryByTestId('source-tree-menu')).toBeNull()
    openMenu('e')
    expect(screen.queryByTestId('source-tree-menu')).toBeNull()
  })

  it("opens no menu on Music's playlist of every song", () => {
    tree({
      nodes: [{ id: 'AAAA1', name: 'All tracks', kind: 'playlist', count: 20, library: true }],
    })
    openMenu('AAAA1')
    expect(screen.queryByTestId('source-tree-menu')).toBeNull()
  })

  // These are Surco's own views over the whole library, not a set the DJ put together.
  it('opens no menu on All tracks, Recently added, Matching or To review', () => {
    tree({
      nodes: [ALL_TRACKS_ID, RECENTLY_ADDED_ID, MATCHING_ID, TO_REVIEW_ID].map((id) => ({
        id,
        name: id,
        kind: 'playlist' as const,
        count: 3,
      })),
    })
    for (const id of [ALL_TRACKS_ID, RECENTLY_ADDED_ID, MATCHING_ID]) {
      openMenu(id)
      expect(screen.queryByTestId('source-tree-copy-tracklist')).toBeNull()
    }
    openMenu(TO_REVIEW_ID)
    expect(screen.queryByTestId('source-tree-copy-tracklist')).toBeNull()
  })
})

describe('SourceTree paste tracklist', () => {
  const openMenu = (id: string) =>
    fireEvent.contextMenu(screen.getByTestId(`source-node-${id}`), { clientX: 10, clientY: 10 })

  it('offers Paste tracklist on a playlist and hands the node over', () => {
    const { edit } = setup(null, true)
    openMenu('house')
    const item = screen.getByTestId('source-tree-paste-tracklist')
    expect(item).toHaveTextContent('Paste tracklist…')
    fireEvent.click(item)
    expect(edit.onPasteTracklist).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'house' }),
      false,
    )
    expect(screen.queryByTestId('source-tree-menu')).toBeNull()
  })

  it('offers a new playlist from a tracklist on a folder', () => {
    const { edit } = setup(null, true)
    openMenu('bases')
    const item = screen.getByTestId('source-tree-paste-tracklist')
    expect(item).toHaveTextContent('Playlist from tracklist…')
    fireEvent.click(item)
    expect(edit.onPasteTracklist).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'bases' }),
      true,
    )
  })

  it('groups the tracklist item with the creating items, before Rename and Delete', () => {
    setup(null, true)
    openMenu('bases')
    const items = within(screen.getByTestId('source-tree-menu')).getAllByRole('menuitem')
    expect(items.map((i) => i.getAttribute('data-testid'))).toEqual([
      'source-tree-new-playlist-inside',
      'source-tree-new-folder-inside',
      'source-tree-paste-tracklist',
      'source-tree-rename',
      'source-tree-delete',
    ])
  })

  it('opens a paste-only menu on a tracks-only playlist and none on a locked one', () => {
    const edit = {
      onCreate: vi.fn(),
      onDropTracks: vi.fn(),
      onRename: vi.fn(),
      onDelete: vi.fn(),
      onPasteTracklist: vi.fn(),
    }
    render(
      <SourceTree
        width={236}
        title="Traktor"
        source="traktor"
        nodes={NODES}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        edit={edit}
        fixed={(n) => (n.id === 'house' ? 'tracks-only' : n.id === 'bases' ? 'locked' : null)}
      />,
    )
    openMenu('house')
    expect(screen.getByTestId('source-tree-paste-tracklist')).toBeInTheDocument()
    expect(screen.queryByTestId('source-tree-rename')).toBeNull()
    expect(screen.queryByTestId('source-tree-delete')).toBeNull()
    fireEvent.click(screen.getByTestId('source-tree-paste-tracklist'))
    expect(edit.onPasteTracklist).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'house' }),
      false,
    )
    openMenu('bases')
    expect(screen.queryByTestId('source-tree-menu')).toBeNull()
  })

  it('shows nothing of it when the tree was given no paste handler', () => {
    const edit = { onCreate: vi.fn(), onDropTracks: vi.fn(), onRename: vi.fn(), onDelete: vi.fn() }
    render(
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={NODES}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        edit={edit}
      />,
    )
    openMenu('house')
    expect(screen.queryByTestId('source-tree-paste-tracklist')).toBeNull()
  })
})

describe('SourceTree dragging nodes', () => {
  const editOnly = {
    onCreate: vi.fn(),
    onDropTracks: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    onMove: vi.fn(),
  }
  const draw = (nodes: SourceNode[], fixed?: (n: SourceNode) => 'locked' | 'tracks-only' | null) =>
    render(
      <SourceTree
        width={236}
        title="Traktor"
        source="traktor"
        nodes={nodes}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        edit={editOnly}
        fixed={fixed}
      />,
    )
  const house = NODES[2]

  it('lets playlists and folders be dragged where the tree can be edited, and nothing where it cannot', () => {
    setup(null, true)
    expect(screen.getByTestId('source-node-house')).toHaveAttribute('draggable', 'true')
    expect(screen.getByTestId('source-node-bases')).toHaveAttribute('draggable', 'true')
    cleanup()
    setup(null, false)
    expect(screen.getByTestId('source-node-house')).not.toHaveAttribute('draggable', 'true')
  })

  it('does not drag while the edit has no way to move', () => {
    const { onMove: _, ...withoutMove } = editOnly
    render(
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={NODES}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        edit={withoutMove}
      />,
    )
    expect(screen.getByTestId('source-node-house')).not.toHaveAttribute('draggable', 'true')
  })

  it('never drags Recently added or All tracks', () => {
    const recent: SourceNode = { id: RECENTLY_ADDED_ID, name: 'Recent', kind: 'playlist', count: 1 }
    const all: SourceNode = { id: ALL_TRACKS_ID, name: 'All', kind: 'playlist', count: 1 }
    draw([recent, all, house])
    expect(screen.getByTestId(`source-node-${RECENTLY_ADDED_ID}`)).not.toHaveAttribute(
      'draggable',
      'true',
    )
    expect(screen.getByTestId(`source-node-${ALL_TRACKS_ID}`)).not.toHaveAttribute(
      'draggable',
      'true',
    )
    expect(screen.getByTestId('source-node-house')).toHaveAttribute('draggable', 'true')
  })

  it('never drags Traktor’s own playlists, locked or tracks-only', () => {
    const prep: SourceNode = { id: 'prep', name: 'Preparation', kind: 'playlist', count: 0 }
    const hist: SourceNode = { id: 'hist', name: 'HISTORY', kind: 'playlist', count: 0 }
    draw([prep, hist, house], (n) =>
      n.id === 'hist' ? 'locked' : n.id === 'prep' ? 'tracks-only' : null,
    )
    expect(screen.getByTestId('source-node-prep')).not.toHaveAttribute('draggable', 'true')
    expect(screen.getByTestId('source-node-hist')).not.toHaveAttribute('draggable', 'true')
    expect(screen.getByTestId('source-node-house')).toHaveAttribute('draggable', 'true')
  })

  it('never drags a pending node', () => {
    const pending: SourceNode = { id: 'pending:x', name: 'New', kind: 'playlist', count: 0 }
    draw([pending, house])
    expect(screen.getByTestId('source-node-pending:x')).not.toHaveAttribute('draggable', 'true')
  })

  it('never drags a search hit', () => {
    setup(null, true)
    fireEvent.change(screen.getByTestId('source-tree-search'), { target: { value: 'House' } })
    expect(screen.getByTestId('source-node-house')).not.toHaveAttribute('draggable', 'true')
  })

  it('carries the node id under its own type and marks the row while it is dragged', () => {
    setup(null, true)
    const row = screen.getByTestId('source-node-house')
    const dt = fakeDataTransfer()
    fireEvent.dragStart(row, { dataTransfer: dt })
    expect(dt.getData(TREE_NODE_TYPE)).toBe('house')
    expect(dt.effectAllowed).toBe('move')
    expect(row).toHaveAttribute('data-dragging')
    fireEvent.dragEnd(row, { dataTransfer: dt })
    expect(row).not.toHaveAttribute('data-dragging')
  })

  it('keeps a pending node inert: no selection, no menu, no track drop', () => {
    const pending: SourceNode = { id: 'pending:x', name: 'New', kind: 'playlist', count: 0 }
    const onSelect = setup(null, true, [...NODES, pending])
    const row = screen.getByTestId('source-node-pending:x')
    fireEvent.click(row)
    expect(onSelect).not.toHaveBeenCalled()
    fireEvent.contextMenu(row)
    expect(screen.queryByTestId('source-tree-menu')).toBeNull()
    fireEvent.dragOver(row, { dataTransfer: files('a.wav') })
    expect(row).not.toHaveAttribute('data-drop-target')
  })
})

describe('SourceTree dropping nodes', () => {
  it('draws the line before a folder from its upper quarter, and moves there on drop', () => {
    const { edit } = setup(null, true)
    const dt = dragNode('house')
    const bases = screen.getByTestId('source-node-bases')
    over(bases, 3, dt)
    expect(screen.getByTestId('source-tree-drop-line')).toBeInTheDocument()
    fireEvent.drop(bases, { dataTransfer: dt })
    expect(edit.onMove).toHaveBeenCalledWith(NODES[2], 'root', 'bases', [])
  })

  it('drops inside a folder from its middle, opens it, and shows no line', () => {
    const { edit } = setup(null, true)
    const dt = dragNode('house')
    const bases = screen.getByTestId('source-node-bases')
    over(bases, 14, dt)
    expect(bases).toHaveAttribute('data-drop-target')
    expect(screen.queryByTestId('source-tree-drop-line')).toBeNull()
    fireEvent.drop(bases, { dataTransfer: dt })
    expect(edit.onMove).toHaveBeenCalledWith(NODES[2], 'bases', null, ['BASES'])
    expect(bases).toHaveAttribute('aria-expanded', 'true')
  })

  it('draws the line after a folder from its lower quarter, and moves before its next sibling on drop', () => {
    const { edit } = setup(null, true)
    const dt = dragNode('house')
    const cant = screen.getByTestId('source-node-cant')
    over(cant, 26, dt)
    expect(screen.getByTestId('source-tree-drop-line')).toBeInTheDocument()
    expect(cant).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(cant, { dataTransfer: dt })
    expect(edit.onMove).toHaveBeenCalledWith(NODES[2], 'root', 'bases', [])
  })

  it('draws the line after a playlist from its lower half, and moves last when it is the last row', () => {
    const { edit } = setup(null, true)
    const dt = dragNode('cant')
    const house = screen.getByTestId('source-node-house')
    over(house, 20, dt)
    expect(screen.getByTestId('source-tree-drop-line')).toBeInTheDocument()
    fireEvent.drop(house, { dataTransfer: dt })
    expect(edit.onMove).toHaveBeenCalledWith(NODES[0], 'root', null, [])
  })

  it('indents the line to the depth of the parent it lands in', () => {
    setup('ct', true)
    const dt = dragNode('house')
    over(screen.getByTestId('source-node-c90'), 3, dt)
    expect(screen.getByTestId('source-tree-drop-line')).toHaveStyle({ paddingLeft: '28px' })
  })

  it('lands last at the root when dropped under the last row', () => {
    const { edit } = setup(null, true)
    const dt = dragNode('cant')
    const end = screen.getByTestId('source-tree-drop-end')
    fireEvent.dragOver(end, { dataTransfer: dt })
    fireEvent.drop(end, { dataTransfer: dt })
    expect(edit.onMove).toHaveBeenCalledWith(NODES[0], 'root', null, [])
  })

  it('refuses a folder as a target inside itself or its children', () => {
    const { edit } = setup('ct', true)
    const dt = dragNode('cant')
    const c90 = screen.getByTestId('source-node-c90')
    over(c90, 14, dt)
    expect(c90).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(c90, { dataTransfer: dt })
    expect(edit.onMove).not.toHaveBeenCalled()
  })

  it('sends nothing for a drop on the place the node already has', () => {
    const { edit } = setup(null, true)
    const dt = dragNode('bases')
    over(screen.getByTestId('source-node-house'), 3, dt)
    fireEvent.drop(screen.getByTestId('source-node-house'), { dataTransfer: dt })
    fireEvent.dragStart(screen.getByTestId('source-node-bases'), { dataTransfer: dt })
    over(screen.getByTestId('source-node-cant'), 24, dt)
    fireEvent.drop(screen.getByTestId('source-node-cant'), { dataTransfer: dt })
    expect(edit.onMove).not.toHaveBeenCalled()
  })

  it('accepts the drag only over a place it can land, so a refused row keeps the no-drop cursor', () => {
    setup('ct', true)
    const dt = dragNode('cant')
    const c90 = screen.getByTestId('source-node-c90')
    vi.spyOn(c90, 'getBoundingClientRect').mockReturnValue({ top: 0, height: 28 } as DOMRect)
    expect(fireEvent.dragOver(c90, { dataTransfer: dt, clientY: 14 })).toBe(true)
    const house = screen.getByTestId('source-node-house')
    vi.spyOn(house, 'getBoundingClientRect').mockReturnValue({ top: 0, height: 28 } as DOMRect)
    expect(fireEvent.dragOver(house, { dataTransfer: dt, clientY: 3 })).toBe(false)
    expect(
      fireEvent.dragOver(screen.getByTestId('source-tree-drop-end'), { dataTransfer: dt }),
    ).toBe(false)
  })

  it('keeps a node drop from reaching the window import', () => {
    const { onOuterDrop } = setup(null, true)
    const dt = dragNode('house')
    fireEvent.drop(screen.getByTestId('source-node-bases'), { dataTransfer: dt })
    expect(onOuterDrop).not.toHaveBeenCalled()
  })
})

describe('a playlist name in a right-to-left script', () => {
  it('runs from its own side, so a cut hides its end and not its start', () => {
    setup(null, false, [{ id: 'ar', name: 'حفلة القاهرة الموسعة', kind: 'playlist', count: 2 }])
    expect(
      within(screen.getByTestId('source-node-ar')).getByText('حفلة القاهرة الموسعة'),
    ).toHaveAttribute('dir', 'auto')
  })
})

describe('a playlist name the tree has to cut', () => {
  const hover = (row: HTMLElement): void => {
    fireEvent.pointerEnter(row)
    row.dispatchEvent(new MouseEvent('pointermove', { clientX: 10, clientY: 10 }))
  }

  it('shows the whole name on hover, since the row is the only place it is written', () => {
    vi.useFakeTimers()
    const long = 'Peak Time Techno — Closing Set at Fabric London'
    setup(null, false, [
      { id: 'long', name: long, kind: 'playlist', count: 12 },
      { id: 'short', name: 'House', kind: 'playlist', count: 3 },
    ])
    const name = within(screen.getByTestId('source-node-long')).getByText(long)
    Object.defineProperty(name, 'scrollWidth', { configurable: true, value: 300 })
    Object.defineProperty(name, 'clientWidth', { configurable: true, value: 110 })
    hover(screen.getByTestId('source-node-long'))
    act(() => vi.advanceTimersByTime(500))
    expect(screen.getByRole('tooltip')).toHaveTextContent(long)
    fireEvent.pointerLeave(screen.getByTestId('source-node-long'))
    hover(screen.getByTestId('source-node-short'))
    act(() => vi.advanceTimersByTime(500))
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    vi.useRealTimers()
  })
})

describe('a deeply nested playlist', () => {
  const nest = (names: string[], leaf: SourceNode): SourceNode[] => [
    names.reduceRight<SourceNode>(
      (inner, name) => ({ id: name, name, kind: 'folder', count: 1, children: [inner] }),
      leaf,
    ),
  ]

  it('steps in less past the fourth level, so its name keeps room in a narrow tree', () => {
    setup(
      null,
      false,
      nest(['l0', 'l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7'], {
        id: 'deep',
        name: 'Last record of the night',
        kind: 'playlist',
        count: 3,
      }),
    )
    for (const id of ['l0', 'l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7'])
      fireEvent.click(screen.getByTestId(`source-node-${id}`))
    expect(screen.getByTestId('source-node-l2')).toHaveStyle({ paddingLeft: '46px' })
    expect(screen.getByTestId('source-node-l4')).toHaveStyle({ paddingLeft: '82px' })
    expect(screen.getByTestId('source-node-l5')).toHaveStyle({ paddingLeft: '90px' })
    expect(screen.getByTestId('source-node-deep')).toHaveStyle({ paddingLeft: '114px' })
  })
})

describe('a playlist with no name', () => {
  it('reads as unnamed instead of leaving an empty row with only its count', () => {
    setup(null, false, [{ id: 'blank', name: '   ', kind: 'playlist', count: 0 }])
    expect(screen.getByTestId('source-node-blank')).toHaveTextContent(
      i18n.t('sources.tree.unnamed'),
    )
  })
})

describe('an empty folder', () => {
  it('draws no disclosure arrow, since opening it would show nothing', () => {
    setup(null, false, [
      { id: 'empty', name: 'Empty folder', kind: 'folder', count: 0, children: [] },
      { id: 'full', name: 'Sets', kind: 'folder', count: 1, children: [TODAS_BASES] },
    ])
    const empty = screen.getByTestId('source-node-empty')
    expect(empty.querySelector('svg')).toBeNull()
    expect(empty).not.toHaveAttribute('aria-expanded')
    expect(screen.getByTestId('source-node-full').querySelector('svg')).not.toBeNull()
    expect(screen.getByTestId('source-node-full')).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('Llevar a', () => {
  const ALL: SourceNode = { id: ALL_TRACKS_ID, name: 'Colección', kind: 'playlist', count: 900 }
  const SMART: SourceNode = { id: 'smart', name: 'Peak', kind: 'playlist', count: 12, smart: true }
  const SMART_IN: SourceNode = { id: 's2', name: 'Fresh', kind: 'playlist', count: 2, smart: true }
  const REVIEW: SourceNode = { id: TO_REVIEW_ID, name: 'To review', kind: 'playlist', count: 3 }

  function setupTake(takeTargets: ('rekordbox' | 'engine' | 'serato')[], editable = false) {
    const onTakeTo = vi.fn()
    render(
      <SourceTree
        width={236}
        title="Traktor"
        source="traktor"
        nodes={[ALL, REVIEW, SMART, ...NODES]}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        edit={
          editable
            ? { onCreate: vi.fn(), onDropTracks: vi.fn(), onRename: vi.fn(), onDelete: vi.fn() }
            : undefined
        }
        onTakeTo={onTakeTo}
        takeTargets={takeTargets}
      />,
    )
    return onTakeTo
  }

  const takeFrom = (id: string) => {
    fireEvent.contextMenu(screen.getByTestId(`source-node-${id}`))
    fireEvent.click(screen.getByTestId('source-tree-take-to'))
    return within(screen.getByTestId('source-tree-take-to-programs'))
      .getAllByRole('menuitem')
      .map((el) => el.getAttribute('data-testid'))
  }

  // The DJ moves a playlist, a folder or the whole collection, and only to programs Surco
  // reads here, in the rail's order, so the list reads the same as the rail beside it.
  it('the tree offers every other available program', () => {
    const onTakeTo = setupTake(['rekordbox', 'engine', 'serato'])
    for (const id of ['house', 'bases', ALL_TRACKS_ID]) {
      expect(takeFrom(id)).toEqual([
        'source-tree-take-to-rekordbox',
        'source-tree-take-to-engine',
        'source-tree-take-to-serato',
      ])
      fireEvent.keyDown(screen.getByTestId('source-tree-menu'), { key: 'Escape' })
    }
    takeFrom('bases')
    fireEvent.click(screen.getByTestId('source-tree-take-to-engine'))
    expect(onTakeTo).toHaveBeenCalledWith(NODES[1], 'engine')
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
  })

  // A smart list is a rule of its program, and Surco's own views are not the DJ's sets: none
  // of them can be rebuilt elsewhere, so offering them would promise what cannot travel.
  it('a smart playlist offers no Llevar a', () => {
    setupTake(['rekordbox'], true)
    fireEvent.contextMenu(screen.getByTestId('source-node-smart'))
    expect(screen.getByTestId('source-tree-menu')).toBeInTheDocument()
    expect(screen.queryByTestId('source-tree-take-to')).not.toBeInTheDocument()
    fireEvent.keyDown(screen.getByTestId('source-tree-menu'), { key: 'Escape' })
    fireEvent.contextMenu(screen.getByTestId(`source-node-${TO_REVIEW_ID}`))
    expect(screen.queryByTestId('source-tree-take-to')).not.toBeInTheDocument()
  })

  // A keyboard user reaches the programs and backs out of them without losing the menu.
  it('walks into the programs and back out with the keyboard', () => {
    setupTake(['rekordbox', 'engine'])
    fireEvent.contextMenu(screen.getByTestId('source-node-house'))
    const menu = screen.getByTestId('source-tree-menu')
    const item = screen.getByTestId('source-tree-take-to')
    item.focus()
    fireEvent.keyDown(menu, { key: 'ArrowRight' })
    expect(screen.getByTestId('source-tree-take-to-rekordbox')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('source-tree-take-to-engine')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('source-tree-take-to-rekordbox')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'Escape' })
    expect(screen.queryByTestId('source-tree-take-to-programs')).not.toBeInTheDocument()
    expect(screen.getByTestId('source-tree-take-to')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowRight' })
    fireEvent.keyDown(menu, { key: 'ArrowLeft' })
    expect(screen.queryByTestId('source-tree-take-to-programs')).not.toBeInTheDocument()
    expect(screen.getByTestId('source-tree-take-to')).toHaveFocus()
    expect(screen.getByTestId('source-tree-menu')).toBeInTheDocument()
  })

  // The pointer may have opened the programs already; the arrow still takes the focus in.
  it('takes the focus into programs the pointer already opened', () => {
    setupTake(['rekordbox', 'engine'])
    fireEvent.contextMenu(screen.getByTestId('source-node-house'))
    const item = screen.getByTestId('source-tree-take-to')
    fireEvent.pointerEnter(item)
    item.focus()
    fireEvent.keyDown(screen.getByTestId('source-tree-menu'), { key: 'ArrowRight' })
    expect(screen.getByTestId('source-tree-take-to-rekordbox')).toHaveFocus()
  })

  // A separator, or a folder holding nothing that can travel, has nothing to take.
  it('offers no Llevar a on a separator or a folder with nothing that travels', () => {
    render(
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={[
          { id: 'sep', name: '---', kind: 'playlist', count: 0 },
          {
            id: 'auto',
            name: 'Auto',
            kind: 'folder',
            count: 1,
            children: [SMART_IN],
          },
          {
            id: 'lines',
            name: 'Lines',
            kind: 'folder',
            count: 1,
            children: [{ id: 'sep2', name: '---', kind: 'playlist', count: 0 }],
          },
          { id: 'house', name: 'House', kind: 'playlist', count: 32 },
        ]}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        onTakeTo={vi.fn()}
        takeTargets={['traktor']}
        onCopyTracklist={vi.fn()}
      />,
    )
    for (const id of ['sep', 'auto', 'lines']) {
      fireEvent.contextMenu(screen.getByTestId(`source-node-${id}`))
      expect(screen.queryByTestId('source-tree-take-to')).not.toBeInTheDocument()
      const menu = screen.queryByTestId('source-tree-menu')
      if (menu) fireEvent.keyDown(menu, { key: 'Escape' })
    }
    fireEvent.contextMenu(screen.getByTestId('source-node-house'))
    expect(screen.getByTestId('source-tree-take-to')).toBeInTheDocument()
  })

  // With no other program on this machine there is nowhere to take anything.
  it('offers no Llevar a without another program', () => {
    setupTake([])
    fireEvent.contextMenu(screen.getByTestId('source-node-house'))
    expect(screen.queryByTestId('source-tree-take-to')).not.toBeInTheDocument()
  })
})

describe('SourceTree Prepare as a drop target', () => {
  // Prepare is Surco's own list, so it takes tracks whatever the library lets Surco write.
  it('takes tracks dropped on Prepare, even in a library Surco cannot write', () => {
    const onDropTracks = vi.fn()
    const onOuterDrop = vi.fn()
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: stands in for the window's own file drop
      <div onDrop={onOuterDrop}>
        <SourceTree
          width={236}
          title="Traktor"
          source="traktor"
          nodes={[{ id: PREPARE_ID, name: 'Prepare', kind: 'playlist', count: 2 }]}
          failed={false}
          selectedId={null}
          onSelect={vi.fn()}
          prepare={{ onDropTracks, onEmpty: vi.fn() }}
        />
      </div>,
    )
    const node = screen.getByTestId(`source-node-${PREPARE_ID}`)
    const dt = files('a.wav')
    fireEvent.dragOver(node, { dataTransfer: dt })
    expect(node).toHaveAttribute('data-drop-target')
    expect(screen.getByTestId('source-drop-count')).toHaveTextContent('+1')
    fireEvent.drop(node, { dataTransfer: dt })
    expect(onDropTracks).toHaveBeenCalledExactlyOnceWith(dt.files)
    expect(onOuterDrop).not.toHaveBeenCalled()
    expect(screen.queryByTestId('source-drop-count')).toBeNull()
  })
})

describe('SourceTree Prepare menu', () => {
  const PREPARE: SourceNode = { id: PREPARE_ID, name: 'Prepare', kind: 'playlist', count: 2 }
  const node = () => screen.getByTestId(`source-node-${PREPARE_ID}`)
  const openMenu = () => fireEvent.contextMenu(node(), { clientX: 10, clientY: 10 })
  const items = () =>
    within(screen.getByTestId('source-tree-menu'))
      .getAllByRole('menuitem')
      .map((el) => el.dataset.testid)

  function renderPrepare({ writable = true, crates = false } = {}) {
    const onCreate = vi.fn()
    const onSave = vi.fn()
    const onEmpty = vi.fn()
    render(
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={[PREPARE, ...NODES]}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        edit={
          writable
            ? {
                onCreate,
                onDropTracks: vi.fn(),
                onRename: vi.fn(),
                onDelete: vi.fn(),
                onPasteTracklist: vi.fn(),
                onSession: vi.fn(),
                onFill: vi.fn(),
                ...(crates && { crates: true as const }),
              }
            : undefined
        }
        onCopyTracklist={vi.fn()}
        onTakeTo={vi.fn()}
        takeTargets={['engine']}
        prepare={{ onDropTracks: vi.fn(), onEmpty, ...(writable && { onSave }) }}
      />,
    )
    return { onCreate, onSave, onEmpty }
  }

  const nameIt = () => {
    openMenu()
    fireEvent.click(screen.getByTestId('source-tree-save-prepare'))
    return screen.getByTestId('source-tree-name')
  }

  // It is Surco's own list: a rename or a delete would be sent to a playlist that does not
  // exist in the DJ program.
  it('offers only Save as playlist and Empty on Prepare', () => {
    renderPrepare()
    openMenu()
    expect(items()).toEqual(['source-tree-save-prepare', 'source-tree-empty-prepare'])
    expect(screen.getByTestId('source-tree-save-prepare')).toHaveTextContent(
      i18n.t('sources.tree.savePrepare'),
    )
  })

  it('offers only Empty where the library cannot be written', () => {
    const { onEmpty } = renderPrepare({ writable: false })
    openMenu()
    expect(items()).toEqual(['source-tree-empty-prepare'])
    fireEvent.click(screen.getByTestId('source-tree-empty-prepare'))
    expect(onEmpty).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
  })

  it('says crate in Serato', () => {
    renderPrepare({ crates: true })
    openMenu()
    expect(screen.getByTestId('source-tree-save-prepare')).toHaveTextContent(
      i18n.t('sources.tree.savePrepareCrate'),
    )
  })

  it('names the playlist in the same empty field as a new one', () => {
    const { onCreate, onSave, onEmpty } = renderPrepare()
    const field = nameIt()
    expect(field).toHaveFocus()
    expect(field).toHaveValue('')
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: 'Viernes' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onSave).toHaveBeenCalledExactlyOnceWith('Viernes')
    expect(onCreate).not.toHaveBeenCalled()
    expect(onEmpty).not.toHaveBeenCalled()
  })

  // Nothing goes into a playlist of the DJ program unless the DJ asked for it.
  it.each(['Enter', 'Escape', 'blur'])(
    'writes nothing and keeps the list when the field is left empty or cancelled by %s',
    (by) => {
      const { onCreate, onSave, onEmpty } = renderPrepare()
      const field = nameIt()
      // Escape drops a typed name too: on an empty field it would prove nothing.
      if (by === 'Escape') fireEvent.change(field, { target: { value: 'Viernes' } })
      if (by === 'blur') fireEvent.blur(field)
      else fireEvent.keyDown(field, { key: by })
      expect(screen.queryByTestId('source-tree-name')).not.toBeInTheDocument()
      expect(onSave).not.toHaveBeenCalled()
      expect(onCreate).not.toHaveBeenCalled()
      expect(onEmpty).not.toHaveBeenCalled()
    },
  )

  it('moves the focus to the next row once Prepare is emptied', () => {
    function Tree() {
      const [nodes, setNodes] = useState([PREPARE, ...NODES])
      return (
        <SourceTree
          width={236}
          title="rekordbox"
          source="rekordbox"
          nodes={nodes}
          failed={false}
          selectedId={null}
          onSelect={vi.fn()}
          prepare={{ onDropTracks: vi.fn(), onEmpty: () => setNodes(NODES) }}
        />
      )
    }
    render(<Tree />)
    node().focus()
    openMenu()
    fireEvent.click(screen.getByTestId('source-tree-empty-prepare'))
    expect(screen.queryByTestId(`source-node-${PREPARE_ID}`)).not.toBeInTheDocument()
    expect(screen.getByTestId('source-node-cant')).toHaveFocus()
  })
})

describe('the tracks with no file', () => {
  const ALL = { id: ALL_TRACKS_ID, name: 'All tracks', kind: 'playlist' as const, count: 3 }
  const tree = (onLostFiles?: () => void) => (
    <SourceTree
      width={236}
      title="Engine DJ"
      source="engine"
      nodes={[ALL, ...NODES]}
      failed={false}
      selectedId={null}
      onSelect={vi.fn()}
      onLostFiles={onLostFiles}
    />
  )

  it('opens them from the menu of all the tracks and from no playlist', () => {
    const onLostFiles = vi.fn()
    render(tree(onLostFiles))
    fireEvent.contextMenu(screen.getByTestId('source-node-cant'))
    expect(screen.queryByTestId('source-tree-lost-files')).not.toBeInTheDocument()
    fireEvent.contextMenu(screen.getByTestId(`source-node-${ALL_TRACKS_ID}`))
    fireEvent.click(screen.getByTestId('source-tree-lost-files'))
    expect(onLostFiles).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
  })

  it('opens no empty menu where they are not offered', () => {
    render(tree())
    fireEvent.contextMenu(screen.getByTestId(`source-node-${ALL_TRACKS_ID}`))
    expect(screen.queryByTestId('source-tree-menu')).not.toBeInTheDocument()
  })
})
