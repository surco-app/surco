// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import type { Command } from '../lib/commands'
import type { TrackItem } from '../types'
import { CommandPalette } from './CommandPalette'

const { trackSearches } = vi.hoisted(() => ({ trackSearches: { count: 0 } }))
vi.mock('../lib/commands', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/commands')>()
  const filterTrackCommands: typeof real.filterTrackCommands = (...args) => {
    trackSearches.count++
    return real.filterTrackCommands(...args)
  }
  return { ...real, filterTrackCommands }
})

afterEach(cleanup)

function cmd(over: Partial<Command> & { id: string }): Command {
  return { title: over.id, enabled: true, group: 'app', run: () => {}, ...over }
}

function track(id: string, artist: string, title: string): TrackItem {
  return { id, listLabel: title, meta: { artist, title } } as TrackItem
}

describe('CommandPalette', () => {
  // The palette is opened dozens of times a day, often from the keyboard: paying an
  // entrance on every open makes the whole app feel slower than it is.
  it('opens bare, without an entrance', () => {
    render(<CommandPalette commands={[cmd({ id: 'a', title: 'Add' })]} onClose={vi.fn()} />)
    expect(screen.getByRole('dialog')).toHaveAttribute('data-bare', 'true')
    expect(screen.getByTestId('palette-backdrop')).toHaveAttribute('data-bare', 'true')
  })

  // Return also accepts what a Japanese keyboard is composing: it is still the search being
  // typed, not the answer.
  it('runs nothing while the text is still being composed', () => {
    const run = vi.fn()
    render(<CommandPalette commands={[cmd({ id: 'a', title: 'Add', run })]} onClose={vi.fn()} />)
    fireEvent.keyDown(screen.getByTestId('palette-input'), { key: 'Enter', isComposing: true })
    expect(run).not.toHaveBeenCalled()
  })

  it('says what a switched-off command is missing, and keeps the shortcut of one that runs', () => {
    render(
      <CommandPalette
        commands={[
          cmd({ id: 'a', title: 'Split one', hint: '⌘1', enabled: false, off: 'Lossless only' }),
          cmd({ id: 'b', title: 'Split two', hint: '⌘2', off: 'Lossless only' }),
        ]}
        onClose={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'split' } })
    const [two, one] = screen.getAllByTestId('palette-item')
    expect(two).toHaveTextContent('Split two⌘2')
    expect(one).toHaveTextContent('Split oneLossless only')
  })

  it('exposes an accessible name on the dialog and search field', () => {
    render(<CommandPalette commands={[cmd({ id: 'a', title: 'Add' })]} onClose={vi.fn()} />)
    expect(screen.getByRole('dialog')).toHaveAccessibleName()
    expect(screen.getByTestId('palette-input')).toHaveAccessibleName()
  })

  // Virtual focus (aria-activedescendant) never scrolls on its own: with ~25
  // commands the list overflows, and arrowing below the fold would move the
  // highlight off-screen — Enter would then run an invisible command.
  it('keeps the active option visible while arrowing through the list', () => {
    const scrolled = vi.fn()
    const proto = Element.prototype as Element & { scrollIntoView?: (o?: unknown) => void }
    const original = proto.scrollIntoView
    proto.scrollIntoView = scrolled
    try {
      render(
        <CommandPalette
          commands={[cmd({ id: 'a' }), cmd({ id: 'b' }), cmd({ id: 'c' })]}
          onClose={vi.fn()}
        />,
      )
      scrolled.mockClear()
      fireEvent.keyDown(screen.getByTestId('palette-input'), { key: 'ArrowDown' })
      expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' })
    } finally {
      proto.scrollIntoView = original
    }
  })

  // Raycast-style sections: 47 commands read as short labelled groups, ordered by
  // everyday relevance (tag work first, app chrome last) regardless of build order.
  it('groups the commands under section headers in the fixed group order', () => {
    render(
      <CommandPalette
        commands={[
          cmd({ id: 'help', group: 'app' }),
          cmd({ id: 'fill-all', group: 'tags' }),
          cmd({ id: 'export', group: 'convert' }),
        ]}
        onClose={() => {}}
      />,
    )
    const headers = screen.getAllByTestId('palette-group-header').map((el) => el.textContent)
    expect(headers).toEqual(['Metadata', 'Convert & export', 'Application'])
    const items = screen.getAllByTestId('palette-item').map((el) => el.textContent)
    expect(items).toEqual(['fill-all', 'export', 'help'])
  })

  // A bare header paragraph inside a listbox is noise a screen reader reads as a stray
  // item; as a named group, VoiceOver says "Metadata, group" and each option sits inside.
  it('wraps each section in a group named by its header', () => {
    render(
      <CommandPalette
        commands={[cmd({ id: 'fill-all', group: 'tags' }), cmd({ id: 'help', group: 'app' })]}
        onClose={() => {}}
      />,
    )
    const group = screen.getByRole('group', { name: i18n.t('palette.groups.tags') })
    expect(group).toContainElement(screen.getAllByTestId('palette-item')[0])
    expect(screen.getByRole('listbox')).toContainElement(group)
  })

  // Filtering happens as the user types with the focus in the field, so a screen reader
  // user never hears whether the query left one command, twenty or none.
  it('announces how many results a query leaves', () => {
    render(
      <CommandPalette
        commands={[cmd({ id: 'clear-meta', title: 'Clear metadata' }), cmd({ id: 'help' })]}
        onClose={() => {}}
      />,
    )
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'clear' } })
    const count = screen.getByTestId('palette-count')
    expect(count).toHaveAttribute('aria-live', 'polite')
    expect(count).toHaveTextContent(i18n.t('palette.resultCount', { count: 1 }))
  })

  // Raycast's own split: sections organize the BROWSE view, but a typed query is a
  // lookup — there the most-used match must lead regardless of its group, or the
  // frecency learning is invisible ("Clear the list" stuck under another section).
  it('drops the group order for a query, ranking matches flat by usage', () => {
    render(
      <CommandPalette
        commands={[
          cmd({ id: 'clear-meta', title: 'Clear metadata', group: 'tags' }),
          cmd({ id: 'clear-list', title: 'Clear the list', group: 'library' }),
        ]}
        usage={{ 'clear-list': 3 }}
        onClose={() => {}}
      />,
    )
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'clear' } })
    const items = screen.getAllByTestId('palette-item').map((el) => el.textContent)
    expect(items[0]).toContain('Clear the list')
    expect(screen.queryAllByTestId('palette-group-header')).toHaveLength(0)
  })

  it('runs an enabled command and closes when its item is clicked', () => {
    const run = vi.fn()
    const onClose = vi.fn()
    render(<CommandPalette commands={[cmd({ id: 'a', title: 'Add', run })]} onClose={onClose} />)
    fireEvent.click(screen.getByTestId('palette-item'))
    expect(run).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  // Frecency end-to-end: a filtered list floats the most-used matching command first, so
  // the habitual choice sits under the cursor when the user types.
  it('orders filtered results by usage so the most-used command leads', () => {
    render(
      <CommandPalette
        commands={[
          cmd({ id: 'clear-meta', title: 'Clear metadata' }),
          cmd({ id: 'clear-list', title: 'Clear the list' }),
        ]}
        usage={{ 'clear-list': 4, 'clear-meta': 1 }}
        onClose={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'clear' } })
    const items = screen.getAllByTestId('palette-item')
    expect(items[0]).toHaveTextContent('Clear the list')
  })

  // Running a command records one more use so the ranking keeps learning.
  it('records a command run for frecency', () => {
    const onRunCommand = vi.fn()
    render(
      <CommandPalette
        commands={[cmd({ id: 'clear-list', title: 'Clear the list' })]}
        onRunCommand={onRunCommand}
        onClose={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('palette-item'))
    expect(onRunCommand).toHaveBeenCalledWith('clear-list')
  })

  // A track jump is one-off navigation, not a command whose ranking should stick, so it
  // must not feed the frecency counter.
  it('does not record a track jump for frecency', () => {
    const onRunCommand = vi.fn()
    render(
      <CommandPalette
        commands={[]}
        tracks={[track('t1', 'Nifra', 'Everglow')]}
        onGoToTrack={vi.fn()}
        onRunCommand={onRunCommand}
        onClose={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'nifra' } })
    fireEvent.click(screen.getByTestId('palette-item'))
    expect(onRunCommand).not.toHaveBeenCalled()
  })

  // The palette is a combobox over a listbox: the input keeps DOM focus and points at
  // the active option via aria-activedescendant, so a screen reader announces the
  // highlighted command as the arrows move it.
  it('drives a listbox of options through aria-activedescendant', () => {
    render(
      <CommandPalette
        commands={[cmd({ id: 'a', title: 'Add' }), cmd({ id: 'b', title: 'Bee' })]}
        onClose={vi.fn()}
      />,
    )
    const input = screen.getByTestId('palette-input')
    expect(input).toHaveAttribute('role', 'combobox')
    expect(input).toHaveAttribute('aria-controls', 'palette-listbox')
    expect(input).toHaveAttribute('aria-activedescendant', 'palette-option-a')
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(2)
    expect(options[0]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(input).toHaveAttribute('aria-activedescendant', 'palette-option-b')
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true')
  })

  // Typing re-filters the list underneath the highlight: after arrowing down, a new
  // query must pull the highlight back to the first result, or Enter runs whichever
  // command happens to land at the stale index — or nothing at all.
  it('resets the highlight to the first result when the query changes', () => {
    const runAdd = vi.fn()
    render(
      <CommandPalette
        commands={[cmd({ id: 'a', title: 'Add', run: runAdd }), cmd({ id: 'b', title: 'Bee' })]}
        onClose={vi.fn()}
      />,
    )
    const input = screen.getByTestId('palette-input')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.change(input, { target: { value: 'Add' } })
    expect(input).toHaveAttribute('aria-activedescendant', 'palette-option-a')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(runAdd).toHaveBeenCalled()
  })

  it('does not run a disabled command', () => {
    const run = vi.fn()
    render(
      <CommandPalette
        commands={[cmd({ id: 'a', title: 'Add', enabled: false, run })]}
        onClose={() => {}}
      />,
    )
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'add' } })
    fireEvent.click(screen.getByTestId('palette-item'))
    expect(run).not.toHaveBeenCalled()
  })

  // Browsing, the palette lists what can be done now: rows that do nothing, and whole
  // sections of them, only lengthen the list the user scans.
  it('hides the commands that do not apply now while browsing, and sections left empty', () => {
    render(
      <CommandPalette
        commands={[
          cmd({ id: 'fill-all', group: 'tags', enabled: false }),
          cmd({ id: 'export', group: 'convert', enabled: false }),
          cmd({ id: 'export-all', group: 'convert' }),
          cmd({ id: 'help', group: 'app' }),
        ]}
        onClose={() => {}}
      />,
    )
    expect(screen.getAllByTestId('palette-item').map((el) => el.textContent)).toEqual([
      'export-all',
      'help',
    ])
    expect(screen.getAllByTestId('palette-group-header').map((el) => el.textContent)).toEqual([
      'Convert & export',
      'Application',
    ])
  })

  // Someone who types a command's name is looking for it: showing it dimmed says it exists
  // and only doesn't apply now, where an empty list would say Surco can't do it.
  it('shows a command that does not apply now, dimmed, when the query names it', () => {
    render(
      <CommandPalette
        commands={[cmd({ id: 'fill-all', title: 'Fill all', group: 'tags', enabled: false })]}
        onClose={() => {}}
      />,
    )
    expect(screen.queryByTestId('palette-item')).not.toBeInTheDocument()
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'fill' } })
    expect(screen.getByTestId('palette-item')).toHaveAttribute('aria-disabled', 'true')
  })

  // A dimmed command that ranked first took the highlight, so Enter did nothing. What can
  // be done now comes first, the "not now" ones after it, each run in its own order.
  it('lists the commands that apply before the dimmed ones a query also finds', () => {
    render(
      <CommandPalette
        commands={[
          cmd({ id: 'fill-all', title: 'Fill all', enabled: false }),
          cmd({ id: 'fill-one', title: 'Fill one' }),
          cmd({ id: 'fill-gaps', title: 'Fill gaps', enabled: false }),
          cmd({ id: 'fill-cover', title: 'Fill cover' }),
        ]}
        onClose={() => {}}
      />,
    )
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'fill' } })
    expect(
      screen.getAllByTestId('palette-item').map((el) => el.getAttribute('aria-disabled')),
    ).toEqual(['false', 'false', 'true', 'true'])
  })

  it('closes when the backdrop is clicked', () => {
    const onClose = vi.fn()
    render(<CommandPalette commands={[cmd({ id: 'a' })]} onClose={onClose} />)
    fireEvent.click(screen.getByTestId('palette-backdrop'))
    expect(onClose).toHaveBeenCalled()
  })

  it('filters commands by the query', () => {
    render(
      <CommandPalette
        commands={[cmd({ id: 'a', title: 'Add files' }), cmd({ id: 'b', title: 'Settings' })]}
        onClose={() => {}}
      />,
    )
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'sett' } })
    expect(screen.getAllByTestId('palette-item')).toHaveLength(1)
    expect(screen.getByText('Settings')).toBeInTheDocument()
  })

  // ⌘K doubles as a jump-to-track launcher: typing a title/artist surfaces matching
  // tracks under a heading, and picking one jumps to it and dismisses the palette — the
  // fast keyboard path to a specific track without scrolling the list by hand.
  it('surfaces matching tracks for a query and jumps to the one picked', () => {
    const onGoToTrack = vi.fn()
    const onClose = vi.fn()
    render(
      <CommandPalette
        commands={[cmd({ id: 'a', title: 'Add files' })]}
        tracks={[track('t1', 'Daft Punk', 'Da Funk'), track('t2', 'Justice', 'Genesis')]}
        onGoToTrack={onGoToTrack}
        onClose={onClose}
      />,
    )
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'da funk' } })
    expect(screen.getByText('Daft Punk — Da Funk')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Daft Punk — Da Funk'))
    expect(onGoToTrack).toHaveBeenCalledWith('t1')
    expect(onClose).toHaveBeenCalled()
  })

  // The track search folds the text of every visible track — thousands of them in a real
  // crate. Arrowing through the results, or the app re-rendering behind the palette, leaves
  // the query and the tracks as they were, so the search must not run again.
  it('does not search the tracks again while arrowing or when re-rendered with the same input', () => {
    const tracks = [track('t1', 'Daft Punk', 'Da Funk'), track('t2', 'Daft Punk', 'Da Rock')]
    const props = {
      commands: [cmd({ id: 'a', title: 'Add files' })],
      tracks,
      onClose: vi.fn(),
    }
    const { rerender } = render(<CommandPalette {...props} onGoToTrack={vi.fn()} />)
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'daft' } })
    const before = trackSearches.count

    fireEvent.keyDown(screen.getByTestId('palette-input'), { key: 'ArrowDown' })
    fireEvent.keyDown(screen.getByTestId('palette-input'), { key: 'ArrowDown' })
    rerender(<CommandPalette {...props} onGoToTrack={vi.fn()} />)

    expect(trackSearches.count).toBe(before)
  })

  // The search result is reused, but the jump it runs must still be the latest one the
  // app handed in.
  it('jumps through the latest track handler after a re-render', () => {
    const tracks = [track('t1', 'Daft Punk', 'Da Funk')]
    const props = { commands: [cmd({ id: 'a', title: 'Add files' })], tracks, onClose: vi.fn() }
    const stale = vi.fn()
    const latest = vi.fn()
    const { rerender } = render(<CommandPalette {...props} onGoToTrack={stale} />)
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'da funk' } })
    rerender(<CommandPalette {...props} onGoToTrack={latest} />)

    fireEvent.click(screen.getByText('Daft Punk — Da Funk'))

    expect(latest).toHaveBeenCalledWith('t1')
    expect(stale).not.toHaveBeenCalled()
  })

  // The empty query keeps ⌘K a pure command launcher — tracks only appear once the user
  // types — so opening the palette never dumps the whole library into it.
  // A dimmed command ahead of the tracks took the highlight, so Enter did nothing. What can
  // run comes first, tracks included, and the "not now" commands close the list.
  it('lists the dimmed commands after the tracks a query finds', () => {
    render(
      <CommandPalette
        commands={[cmd({ id: 'daft', title: 'Daft mode', enabled: false })]}
        tracks={[track('t1', 'Daft Punk', 'Da Funk')]}
        onGoToTrack={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'daft' } })
    expect(
      screen.getAllByTestId('palette-item').map((el) => el.getAttribute('aria-disabled')),
    ).toEqual(['false', 'true'])
    expect(
      within(screen.getByRole('group', { name: i18n.t('palette.tracks') })).queryByText(
        'Daft mode',
      ),
    ).toBeNull()
  })

  it('shows no track results until the query is non-empty', () => {
    render(
      <CommandPalette
        commands={[cmd({ id: 'a', title: 'Add files' })]}
        tracks={[track('t1', 'Daft Punk', 'Da Funk')]}
        onGoToTrack={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.queryByText('Daft Punk — Da Funk')).not.toBeInTheDocument()
  })
})

// ⌘K is where the hand goes to jump somewhere, and a playlist is the place a DJ goes most:
// typing its name lists it under its own header, and picking it opens it without counting
// as a habit, like a track jump.
describe('CommandPalette playlists', () => {
  const trees = [
    {
      source: 'rekordbox' as const,
      name: 'rekordbox',
      tree: [{ id: 'p1', name: 'Carcer edits', kind: 'playlist' as const, count: 3 }],
    },
  ]

  it('lists matching playlists under their header and opens the one picked', () => {
    const onGoToPlaylist = vi.fn()
    const onRunCommand = vi.fn()
    const onClose = vi.fn()
    render(
      <CommandPalette
        commands={[]}
        playlists={trees}
        onGoToPlaylist={onGoToPlaylist}
        onRunCommand={onRunCommand}
        onClose={onClose}
      />,
    )
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'carcer' } })
    expect(screen.getByRole('group', { name: i18n.t('palette.playlists') })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: 'rekordbox › Carcer edits' }))
    expect(onGoToPlaylist).toHaveBeenCalledWith(
      'rekordbox',
      expect.objectContaining({ id: 'p1' }),
      [],
    )
    expect(onRunCommand).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })
})
