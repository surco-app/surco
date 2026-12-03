// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SourceNode } from '../../../shared/types'
import i18n from '../i18n'
import { playlistOptions } from '../lib/rekordboxPlaylists'
import { formatCount } from '../lib/stats'
import { PlaylistTree } from './PlaylistTree'

afterEach(cleanup)

const TREE: SourceNode[] = [
  {
    id: 'bases',
    name: 'BASES',
    kind: 'folder',
    count: 1,
    children: [{ id: 'b90', name: 'Bases 90', kind: 'playlist', count: 12 }],
  },
  { id: 'mash', name: 'Mashups', kind: 'playlist', count: 9 },
]

function renderTree(props: Partial<React.ComponentProps<typeof PlaylistTree>> = {}) {
  const onToggle = vi.fn()
  render(
    <PlaylistTree
      tree={TREE}
      options={playlistOptions(TREE)}
      tokens={[]}
      onToggle={onToggle}
      onEscape={vi.fn()}
      {...props}
    />,
  )
  return onToggle
}

describe('PlaylistTree separator playlists', () => {
  const WITH_LINE: SourceNode[] = [
    { id: 'mash', name: 'Mashups', kind: 'playlist', count: 9 },
    { id: 'sep', name: '────────', kind: 'playlist', count: 0 },
    { id: 'house', name: 'House', kind: 'playlist', count: 4 },
  ]

  // An empty "-----" playlist is the divider a rekordbox user drew in the tree; offering it
  // a role or a checkbox asked them to put tracks in a line.
  it('draws an empty line-named playlist as a divider, with no control', () => {
    renderTree({
      tree: WITH_LINE,
      options: playlistOptions(WITH_LINE),
      control: (t) => <button type="button" data-testid={`control-${t.id}`} />,
    })
    expect(screen.getByRole('separator')).toBe(screen.getByTestId('playlists-separator-sep'))
    expect(screen.queryByTestId('control-sep')).toBeNull()
    expect(screen.getByTestId('control-house')).toBeInTheDocument()
  })

  // The arrows walk the rows; a divider is not one, so they step over it.
  it('steps over the divider with the arrow keys', () => {
    renderTree({ tree: WITH_LINE, options: playlistOptions(WITH_LINE) })
    screen.getByTestId('playlists-check-mash').focus()
    fireEvent.keyDown(screen.getByTestId('playlists-check-mash'), { key: 'ArrowDown' })
    expect(screen.getByTestId('playlists-check-house')).toHaveFocus()
    fireEvent.keyDown(screen.getByTestId('playlists-check-house'), { key: 'ArrowUp' })
    expect(screen.getByTestId('playlists-check-mash')).toHaveFocus()
  })
})

describe('PlaylistTree track counts', () => {
  const BIG: SourceNode[] = [{ id: 'big', name: 'Big', kind: 'playlist', count: 30000 }]

  it('groups the thousands of a count beside a checkbox playlist', () => {
    renderTree({ tree: BIG, options: playlistOptions(BIG) })
    const grouped = formatCount(30000, i18n.language)
    expect(grouped).not.toBe('30000')
    expect(screen.getByTestId('playlists-count-big')).toHaveTextContent(grouped)
  })

  it('groups the thousands of a count beside a control playlist', () => {
    renderTree({
      tree: BIG,
      options: playlistOptions(BIG),
      control: (t) => <button type="button" data-testid={`control-${t.id}`} />,
    })
    expect(screen.getByTestId('playlists-count-big')).toHaveTextContent(
      formatCount(30000, i18n.language),
    )
  })
})

describe('PlaylistTree with a control on every playlist', () => {
  it('draws the control instead of a checkbox, so a playlist can take more than a yes or no', () => {
    renderTree({ control: (t) => <button type="button" data-testid={`control-${t.id}`} /> })
    expect(screen.getByTestId('control-mash')).toBeInTheDocument()
    expect(screen.queryByTestId('playlists-check-mash')).toBeNull()
  })

  it('shows the control of a playlist inside a folder once the folder is opened', () => {
    renderTree({ control: (t) => <button type="button" data-testid={`control-${t.id}`} /> })
    expect(screen.queryByTestId('control-b90')).toBeNull()
    fireEvent.click(screen.getByTestId('playlists-folder-bases'))
    expect(screen.getByTestId('control-b90')).toBeInTheDocument()
  })

  it('does not toggle anything when Enter finds a single match, because the control decides', () => {
    const onToggle = renderTree({
      control: (t) => <button type="button" data-testid={`control-${t.id}`} />,
    })
    const search = screen.getByTestId('playlists-search')
    fireEvent.change(search, { target: { value: 'mash' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onToggle).not.toHaveBeenCalled()
  })
})

describe('PlaylistTree without creating playlists', () => {
  it('offers to create a playlist by default when the name matches none', () => {
    renderTree()
    fireEvent.change(screen.getByTestId('playlists-search'), { target: { value: 'Nueva' } })
    expect(screen.getByTestId('playlists-create')).toBeInTheDocument()
  })

  it('offers no creation when it is turned off', () => {
    renderTree({ allowCreate: false })
    fireEvent.change(screen.getByTestId('playlists-search'), { target: { value: 'Nueva' } })
    expect(screen.queryByTestId('playlists-create')).toBeNull()
  })
})

describe('PlaylistTree when nothing matches', () => {
  it('says what it was told to say, only once something was typed', () => {
    renderTree({ allowCreate: false, emptyText: 'Nothing here' })
    expect(screen.queryByTestId('playlists-empty')).toBeNull()
    fireEvent.change(screen.getByTestId('playlists-search'), { target: { value: 'zzz' } })
    expect(screen.getByTestId('playlists-empty')).toHaveTextContent('Nothing here')
  })

  it('stays silent when a playlist matches', () => {
    renderTree({ allowCreate: false, emptyText: 'Nothing here' })
    fireEvent.change(screen.getByTestId('playlists-search'), { target: { value: 'mash' } })
    expect(screen.queryByTestId('playlists-empty')).toBeNull()
  })
})

describe('PlaylistTree showing only some playlists', () => {
  const control = (t: { id?: string }) => <button type="button" data-testid={`control-${t.id}`} />

  it('lists only the playlists it was given, with their folders open', () => {
    renderTree({ control, onlyIds: new Set(['b90']) })
    expect(screen.getByTestId('control-b90')).toBeInTheDocument()
    expect(screen.queryByTestId('control-mash')).toBeNull()
  })

  it('shows the whole tree again when no restriction is given', () => {
    renderTree({ control })
    expect(screen.getByTestId('control-mash')).toBeInTheDocument()
    expect(screen.queryByTestId('control-b90')).toBeNull()
  })

  it('searches only among those it was given', () => {
    renderTree({
      control,
      allowCreate: false,
      onlyIds: new Set(['b90']),
      emptyText: 'Nothing here',
    })
    fireEvent.change(screen.getByTestId('playlists-search'), { target: { value: 'mash' } })
    expect(screen.queryByTestId('control-mash')).toBeNull()
    expect(screen.getByTestId('playlists-empty')).toBeInTheDocument()
  })
})

describe('PlaylistTree with a control on every folder', () => {
  const folderControl = (node: { id: string }) => (
    <button type="button" data-testid={`folder-control-${node.id}`} />
  )

  it('draws the control on the folder row, next to its name', () => {
    renderTree({ folderControl })
    expect(screen.getByTestId('folder-control-bases')).toBeInTheDocument()
  })

  it('does not open or close the folder when its control is pressed', () => {
    renderTree({ folderControl, control: (t) => <i data-testid={`control-${t.id}`} /> })
    fireEvent.click(screen.getByTestId('folder-control-bases'))
    expect(screen.queryByTestId('control-b90')).toBeNull()
  })

  it('still opens the folder from its name', () => {
    renderTree({ folderControl, control: (t) => <i data-testid={`control-${t.id}`} /> })
    fireEvent.click(screen.getByTestId('playlists-folder-bases'))
    expect(screen.getByTestId('control-b90')).toBeInTheDocument()
  })

  it('draws no folder control when none is given, as in the editor', () => {
    renderTree()
    expect(screen.queryByTestId('folder-control-bases')).toBeNull()
  })
})

describe('PlaylistTree search label', () => {
  it('offers to search or create by default', () => {
    renderTree()
    expect(screen.getByTestId('playlists-search')).toHaveAttribute(
      'placeholder',
      'Search or create a playlist',
    )
  })

  it('says only what it was told when it cannot create, so it does not promise what it will not do', () => {
    renderTree({ allowCreate: false, searchLabel: 'Search a playlist' })
    const search = screen.getByTestId('playlists-search')
    expect(search).toHaveAttribute('placeholder', 'Search a playlist')
    expect(search).toHaveAttribute('aria-label', 'Search a playlist')
  })
})

describe('PlaylistTree focus', () => {
  it('puts the focus on the search by default', () => {
    renderTree()
    expect(screen.getByTestId('playlists-search')).toHaveFocus()
  })

  it('leaves the focus where it was when asked not to take it', () => {
    renderTree({ autoFocus: false })
    expect(screen.getByTestId('playlists-search')).not.toHaveFocus()
  })
})

describe('PlaylistTree leaving with Escape', () => {
  it('stays quiet when nobody asked to hear about it', () => {
    renderTree({ onEscape: undefined })
    const notStopped = fireEvent.keyDown(screen.getByTestId('playlists-search'), { key: 'Escape' })
    expect(notStopped).toBe(true)
  })
})
