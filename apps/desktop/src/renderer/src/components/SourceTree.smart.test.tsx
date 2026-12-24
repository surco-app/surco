// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { SourceNode } from '../../../shared/types'
import '../i18n'
import { fakeDataTransfer, installDragEvent } from '../test/drag'
import { SourceTree } from './SourceTree'

beforeAll(installDragEvent)
afterEach(cleanup)

const NODES: SourceNode[] = [
  { id: 'bases', name: 'BASES', kind: 'folder', count: 0, children: [] },
  { id: 'bm', name: 'Bases makina', kind: 'playlist', count: 47 },
  { id: 'native', name: 'Prueba Vicent', kind: 'playlist', count: 1837, smart: true },
  { id: 'house', name: 'House', kind: 'playlist', count: 32 },
]

function setup({ canCreate = true, editable = true, crates = false } = {}) {
  const edit = {
    onCreate: vi.fn(),
    onDropTracks: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    onMove: vi.fn(),
    onPasteTracklist: vi.fn(),
    onFill: vi.fn(),
    ...(crates && { crates: true as const }),
  }
  const smart = {
    idsHere: new Set(['bm']),
    staysFor: () => new Set(['bm']),
    canCreate,
    onCreate: vi.fn(),
    onEdit: vi.fn(),
    onRename: vi.fn(),
    onDuplicate: vi.fn(),
    onDelete: vi.fn(),
    nameRefused: (name: string) => name.includes('/'),
    nameTaken: vi.fn(async (_playlistId: string, name: string) => name === 'Warm'),
  }
  render(
    <SourceTree
      width={236}
      title="rekordbox"
      source="rekordbox"
      nodes={NODES}
      failed={false}
      selectedId={null}
      onSelect={vi.fn()}
      edit={editable ? edit : undefined}
      smart={smart}
    />,
  )
  return { edit, smart }
}

const openMenu = (id: string) =>
  fireEvent.contextMenu(screen.getByTestId(`source-node-${id}`), { clientX: 10, clientY: 10 })

describe('SourceTree with Surco smart lists', () => {
  // Every icon in the tree is grey, as the DJ asked: a Surco list wears the same funnel as the
  // program's own smart lists, and only its menu (Editar reglas…) tells it apart.
  it('marks Surco lists and native ones with the same grey filter icon', () => {
    setup()
    const surco = within(screen.getByTestId('source-node-bm')).getByTestId(
      'source-node-surco-smart-icon',
    )
    expect(surco).toHaveClass('text-fg-faint')
    expect(surco).not.toHaveClass('text-[var(--color-accent)]')
    expect(
      within(screen.getByTestId('source-node-bm')).queryByTestId('source-node-smart-icon'),
    ).toBeNull()
    expect(
      within(screen.getByTestId('source-node-native')).getByTestId('source-node-smart-icon'),
    ).toHaveClass('text-fg-faint')
    expect(
      within(screen.getByTestId('source-node-native')).queryByTestId(
        'source-node-surco-smart-icon',
      ),
    ).toBeNull()
  })

  it('opens the rules on double click and from Edit rules', () => {
    const { smart } = setup()
    fireEvent.doubleClick(screen.getByTestId('source-node-bm'))
    expect(smart.onEdit).toHaveBeenCalledWith('bm')
    openMenu('bm')
    fireEvent.click(screen.getByTestId('source-tree-edit-smart'))
    expect(smart.onEdit).toHaveBeenCalledTimes(2)
    expect(screen.queryByTestId('source-tree-menu')).toBeNull()
  })

  // To the program it is a plain playlist, so the DJ files it into folders like any other.
  it('moves a Surco list like a playlist', () => {
    const { edit } = setup()
    const dt = fakeDataTransfer()
    fireEvent.dragStart(screen.getByTestId('source-node-bm'), { dataTransfer: dt })
    const folder = screen.getByTestId('source-node-bases')
    vi.spyOn(folder, 'getBoundingClientRect').mockReturnValue({ top: 0, height: 28 } as DOMRect)
    fireEvent.dragOver(folder, { dataTransfer: dt, clientY: 14 })
    fireEvent.drop(folder, { dataTransfer: dt })
    expect(edit.onMove).toHaveBeenCalledWith(expect.objectContaining({ id: 'bm' }), 'bases', null, [
      'BASES',
    ])
  })

  // Its rules decide what it holds: a track dropped in would be gone at the next sync.
  it('refuses dropping tracks on a Surco list', () => {
    const { edit } = setup()
    const row = screen.getByTestId('source-node-bm')
    const dt = fakeDataTransfer([new File([''], 'a.wav')])
    fireEvent.dragOver(row, { dataTransfer: dt })
    expect(row).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(row, { dataTransfer: dt })
    expect(edit.onDropTracks).not.toHaveBeenCalled()
  })

  // In Serato a crate dropped on another nests inside it; inside a Surco list it would sit
  // in a list the sync rewrites from its rules.
  it('takes no crate dropped on a Surco list in Serato', () => {
    const { edit } = setup({ crates: true })
    const dt = fakeDataTransfer()
    fireEvent.dragStart(screen.getByTestId('source-node-house'), { dataTransfer: dt })
    const row = screen.getByTestId('source-node-bm')
    fireEvent.dragOver(row, { dataTransfer: dt, clientY: 14 })
    expect(row).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(row, { dataTransfer: dt })
    expect(edit.onMove).not.toHaveBeenCalled()
  })

  // The list lives in every synced program: renaming or deleting it in one program alone
  // would leave the others out of step, and the next sync would bring it back.
  it('renames and deletes through the smart list, not the program', async () => {
    const { edit, smart } = setup()
    openMenu('bm')
    fireEvent.click(screen.getByTestId('source-tree-rename'))
    const field = screen.getByTestId('source-tree-rename-field')
    fireEvent.change(field, { target: { value: 'Bases 140' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(smart.onRename).toHaveBeenCalledWith('bm', 'Bases 140'))
    expect(edit.onRename).not.toHaveBeenCalled()

    openMenu('bm')
    fireEvent.click(screen.getByTestId('source-tree-duplicate-smart'))
    expect(smart.onDuplicate).toHaveBeenCalledWith('bm')

    openMenu('bm')
    fireEvent.click(screen.getByTestId('source-tree-delete'))
    expect(screen.getByTestId('confirm-message')).toHaveTextContent('every program')
    expect(smart.onDelete).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('confirm-ok'))
    expect(smart.onDelete).toHaveBeenCalledWith('bm')
    expect(edit.onDelete).not.toHaveBeenCalled()
  })

  // A synced program would refuse the name on every sync, so the tree holds it back like the
  // rules dialog does.
  // Engine DJ, Serato and VirtualDJ refuse a second playlist of a name in one folder.
  it('marks a rename to a name another playlist has beside the list and does not send it', async () => {
    const { smart } = setup()
    openMenu('bm')
    fireEvent.click(screen.getByTestId('source-tree-rename'))
    const field = screen.getByTestId('source-tree-rename-field')
    fireEvent.change(field, { target: { value: 'Warm' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'))
    expect(smart.nameTaken).toHaveBeenCalledWith('bm', 'Warm')
    expect(field).toHaveAccessibleName('Name not accepted by a program you sync')
    expect(smart.onRename).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: 'Bases 140' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(smart.onRename).toHaveBeenCalledWith('bm', 'Bases 140'))
  })

  it('marks a rename a synced program would refuse and does not send it', async () => {
    const { smart } = setup()
    openMenu('bm')
    fireEvent.click(screen.getByTestId('source-tree-rename'))
    const field = screen.getByTestId('source-tree-rename-field')
    expect(field).not.toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(field, { target: { value: 'Bases / 140' } })
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleName('Name not accepted by a program you sync')
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(smart.onRename).not.toHaveBeenCalled()
    expect(screen.getByTestId('source-tree-rename-field')).toBeInTheDocument()
    fireEvent.change(field, { target: { value: 'Bases 140' } })
    expect(field).not.toHaveAttribute('aria-invalid', 'true')
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(smart.onRename).toHaveBeenCalledWith('bm', 'Bases 140'))
  })

  // Pasting a tracklist or filling with a session would add tracks the next sync takes out.
  it('offers no way to add tracks from a Surco list’s menu', () => {
    setup()
    openMenu('bm')
    expect(screen.getByTestId('source-tree-menu')).toBeInTheDocument()
    expect(screen.queryByTestId('source-tree-paste-tracklist')).toBeNull()
    expect(screen.queryByTestId('source-tree-fill-session')).toBeNull()
    expect(screen.queryByTestId('source-tree-take-to')).toBeNull()
  })

  it('keeps the smart list menu where the program tree cannot be edited', () => {
    const { smart } = setup({ editable: false })
    openMenu('bm')
    fireEvent.click(screen.getByTestId('source-tree-edit-smart'))
    expect(smart.onEdit).toHaveBeenCalledWith('bm')
  })

  // A Surco list reaches every synced program through its sync; taken along it would land a
  // second time as a fixed playlist.
  it('offers no Llevar a on a folder holding only Surco lists', () => {
    render(
      <SourceTree
        width={236}
        title="rekordbox"
        source="rekordbox"
        nodes={[
          { id: 'sets', name: 'Sets', kind: 'folder', count: 1, children: [NODES[1]] },
          NODES[3],
        ]}
        failed={false}
        selectedId={null}
        onSelect={vi.fn()}
        onTakeTo={vi.fn()}
        takeTargets={['traktor']}
        smart={{
          idsHere: new Set(['bm']),
          staysFor: () => new Set(['bm']),
          canCreate: true,
          onCreate: vi.fn(),
          onEdit: vi.fn(),
          onRename: vi.fn(),
          onDuplicate: vi.fn(),
          onDelete: vi.fn(),
          nameRefused: () => false,
          nameTaken: async () => false,
        }}
      />,
    )
    openMenu('sets')
    expect(screen.queryByTestId('source-tree-take-to')).not.toBeInTheDocument()
    const menu = screen.queryByTestId('source-tree-menu')
    if (menu) fireEvent.keyDown(menu, { key: 'Escape' })
    openMenu('house')
    expect(screen.getByTestId('source-tree-take-to')).toBeInTheDocument()
  })

  it('creates a smart list at the top and inside a folder', () => {
    const { smart } = setup()
    fireEvent.click(screen.getByTestId('source-tree-new-smart'))
    expect(smart.onCreate).toHaveBeenCalledWith('root')
    openMenu('bases')
    fireEvent.click(screen.getByTestId('source-tree-new-smart-inside'))
    expect(smart.onCreate).toHaveBeenLastCalledWith('bases')
  })

  it('creates a smart list inside a Serato crate, which holds subcrates like a folder', () => {
    const { smart } = setup({ crates: true })
    openMenu('house')
    fireEvent.click(screen.getByTestId('source-tree-new-smart-inside'))
    expect(smart.onCreate).toHaveBeenLastCalledWith('house')
  })

  // With no program syncing there is nowhere to write a list; the button stays in its place,
  // dimmed, so the header does not shift when sync is turned on.
  it('dims the create button when no program syncs', () => {
    const { smart } = setup({ canCreate: false })
    const button = screen.getByTestId('source-tree-new-smart')
    expect(button).toBeDisabled()
    expect(button).toHaveClass('opacity-40')
    fireEvent.click(button)
    expect(smart.onCreate).not.toHaveBeenCalled()
    openMenu('bases')
    expect(screen.queryByTestId('source-tree-new-smart-inside')).toBeNull()
  })

  // Engine DJ is not synced, so the playlist a list left there is the DJ's own; but the list
  // is alive in Traktor, and main leaves the playlist out of a transfer there: offered, the
  // modal opened on a plan with nothing in it and no word of why.
  describe('a playlist a list left here, with the list alive in another program', () => {
    function left(takeTargets: ('traktor' | 'rekordbox')[]) {
      const onTakeTo = vi.fn()
      render(
        <SourceTree
          width={236}
          title="Engine DJ"
          source="engine"
          nodes={[
            { id: 'sets', name: 'Sets', kind: 'folder', count: 1, children: [NODES[3]] },
            NODES[1],
            NODES[3],
          ]}
          failed={false}
          selectedId={null}
          onSelect={vi.fn()}
          onTakeTo={onTakeTo}
          takeTargets={takeTargets}
          smart={{
            idsHere: new Set(),
            staysFor: (to) => new Set(to === 'traktor' ? ['house'] : []),
            canCreate: false,
            onCreate: vi.fn(),
            onEdit: vi.fn(),
            onRename: vi.fn(),
            onDuplicate: vi.fn(),
            onDelete: vi.fn(),
            nameRefused: () => false,
            nameTaken: async () => false,
          }}
        />,
      )
      return onTakeTo
    }
    const offered = (id: string) => {
      openMenu(id)
      fireEvent.click(screen.getByTestId('source-tree-take-to'))
      return within(screen.getByTestId('source-tree-take-to-programs'))
        .getAllByRole('menuitem')
        .map((el) => el.getAttribute('data-testid'))
    }

    it('is offered only the programs it would travel to', () => {
      left(['traktor', 'rekordbox'])
      expect(offered('house')).toEqual(['source-tree-take-to-rekordbox'])
      fireEvent.keyDown(screen.getByTestId('source-tree-menu'), { key: 'Escape' })
      expect(offered('sets')).toEqual(['source-tree-take-to-rekordbox'])
      fireEvent.keyDown(screen.getByTestId('source-tree-menu'), { key: 'Escape' })
      expect(offered('bm')).toEqual([
        'source-tree-take-to-traktor',
        'source-tree-take-to-rekordbox',
      ])
    })

    it('is not offered to be taken anywhere when that program is the only other one', () => {
      left(['traktor'])
      for (const id of ['house', 'sets']) {
        openMenu(id)
        expect(screen.queryByTestId('source-tree-take-to')).not.toBeInTheDocument()
        const menu = screen.queryByTestId('source-tree-menu')
        if (menu) fireEvent.keyDown(menu, { key: 'Escape' })
      }
    })
  })
})
