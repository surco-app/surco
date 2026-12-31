// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { holdFocus, releaseHeldFocus } from '../lib/focusHold'
import { useMaximizedSection } from './useEditorSections'
import { useListNavigation } from './useListNavigation'

const keys = Array.from({ length: 1000 }, (_, i) => `t${i}`)

function setup(selectedId: string | null, selectedMounted = true, mountAfterFrames = 0) {
  const rowEls = { current: new Map<string, HTMLButtonElement>() }
  const mounted = (id: string) => {
    const el = document.createElement('button')
    document.body.append(el)
    rowEls.current.set(id, el)
    return el
  }
  mounted('t0')
  if (selectedId && selectedMounted) mounted(selectedId)
  const revealRow = vi.fn((id: string) => {
    const after = (frames: number): void => {
      if (frames === 0) mounted(id)
      else requestAnimationFrame(() => after(frames - 1))
    }
    after(mountAfterFrames)
  })
  const setSelection = vi.fn()
  const { result } = renderHook(() =>
    useListNavigation({
      visibleKeys: keys,
      selectedId,
      selectedIds: new Set(selectedId ? [selectedId] : []),
      setSelection,
      continuousPlayback: false,
      closePlayer: vi.fn(),
      replay: vi.fn(),
      rowEls,
      listScrollRef: { current: document.createElement('div') },
      qualityFilterRef: { current: null },
      revealRowRef: { current: revealRow },
    }),
  )
  return { result, rowEls, revealRow, setSelection }
}

describe('useListNavigation on a list that mounts only the rows on screen', () => {
  it('brings the last row into view and focuses it on End, though it was not mounted', async () => {
    const { result, rowEls, revealRow, setSelection } = setup('t0')
    act(() => result.current.jumpSelection('last'))
    expect(setSelection).toHaveBeenCalledWith({ ids: ['t999'], anchor: 't999' })
    expect(revealRow).toHaveBeenCalledWith('t999')
    await waitFor(() => expect(rowEls.current.get('t999')).toHaveFocus())
  })

  // A long list can take a few frames to scroll to the row and mount it.
  it('focuses the last row on End when it mounts a few frames after the reveal', async () => {
    const { result, rowEls } = setup('t0', true, 3)
    act(() => result.current.jumpSelection('last'))
    await waitFor(() => expect(rowEls.current.get('t999')).toHaveFocus())
  })

  it('jumps to a far track picked in the palette', async () => {
    const { result, rowEls, revealRow } = setup('t0')
    act(() => result.current.revealSelection('t640'))
    expect(revealRow).toHaveBeenCalledWith('t640')
    await waitFor(() => expect(rowEls.current.get('t640')).toHaveFocus())
  })

  it('scrolls back to the selected track after it was scrolled far away', () => {
    const { result, revealRow } = setup('t500', false)
    act(() => result.current.scrollToSelected())
    expect(revealRow).toHaveBeenCalledWith('t500')
  })
})

// The cue editor plays the track itself: a step pressed from inside it must leave the focus
// there, or Space would start the mini-player from the row instead of the cue preview.
describe('useListNavigation stepping from a section that holds the focus', () => {
  function workInSection(): HTMLButtonElement {
    const section = document.createElement('div')
    section.setAttribute('data-holds-focus', '')
    const control = document.createElement('button')
    section.append(control)
    document.body.append(section)
    control.focus()
    return control
  }

  it('selects the next row and leaves the focus in the section', () => {
    const { result, rowEls, setSelection } = setup('t1')
    const control = workInSection()
    act(() => result.current.moveSelection(-1))
    expect(setSelection).toHaveBeenCalledWith({ ids: ['t0'], anchor: 't0' })
    expect(rowEls.current.get('t0')).not.toHaveFocus()
    expect(control).toHaveFocus()
  })

  it('leaves the focus in the section when the next row mounts after the step', async () => {
    const { result, rowEls, revealRow } = setup('t0')
    const control = workInSection()
    act(() => result.current.moveSelection(1))
    expect(revealRow).toHaveBeenCalledWith('t1')
    await waitFor(() => expect(rowEls.current.get('t1')).toBeDefined())
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    expect(control).toHaveFocus()
  })

  // Between two tracks the section is gone and the focus is with nobody: a second step pressed
  // before the next editor mounts must not drop it on the list either.
  it('leaves the focus alone on a step pressed while the section is being rebuilt', () => {
    const { result, rowEls } = setup('t1')
    holdFocus()
    act(() => result.current.moveSelection(-1))
    expect(rowEls.current.get('t0')).not.toHaveFocus()
    releaseHeldFocus()
  })
})

describe('useListNavigation after a keyboard range', () => {
  function rangeSetup(
    selectedIds: string[],
    focusedId: string,
    visibleKeys = keys,
    selectsByTrack = false,
  ) {
    const rowEls = { current: new Map<string, HTMLButtonElement>() }
    for (const key of new Set([...visibleKeys.slice(0, 10), focusedId])) {
      const el = document.createElement('button')
      document.body.append(el)
      rowEls.current.set(key, el)
    }
    rowEls.current.get(focusedId)?.focus()
    const setSelection = vi.fn()
    const { result } = renderHook(() =>
      useListNavigation({
        visibleKeys,
        selectedId: selectedIds[0],
        selectedIds: new Set(selectedIds),
        selectsByTrack: () => selectsByTrack,
        setSelection,
        continuousPlayback: false,
        closePlayer: vi.fn(),
        replay: vi.fn(),
        rowEls,
        listScrollRef: { current: document.createElement('div') },
        qualityFilterRef: { current: null },
      }),
    )
    return { result, setSelection }
  }

  // Shift+↓ grew the range down to the focused row; a plain ↓ then carries on past that end,
  // as in Finder and Music, instead of throwing the user back next to where the range began.
  it('steps a plain Down from the focused end of the range, not from its anchor', () => {
    const { result, setSelection } = rangeSetup(['t2', 't3', 't4', 't5'], 't5')
    act(() => result.current.moveSelection(1))
    expect(setSelection).toHaveBeenCalledWith({ ids: ['t6'], anchor: 't6' })
  })

  it('steps a plain Up from the focused end of the range, not from its anchor', () => {
    const { result, setSelection } = rangeSetup(['t5', 't4', 't3', 't2'], 't2')
    act(() => result.current.moveSelection(-1))
    expect(setSelection).toHaveBeenCalledWith({ ids: ['t1'], anchor: 't1' })
  })

  // Where a removal goes by track (Matching) the list shows every row of a selected track
  // selected, so the focused one of them is where the DJ is, as the end of a range is.
  it('steps a plain Down from the focused other row of the selected track, not from the row picked', () => {
    const { result, setSelection } = rangeSetup(['t5'], 't5~1', ['t5', 't1', 't5~1', 't6'], true)
    act(() => result.current.moveSelection(1))
    expect(setSelection).toHaveBeenCalledWith({ ids: ['t6'], anchor: 't6' })
  })

  // Rows register and are selected by row key: a range that ends on the second copy a
  // playlist holds of a track steps on from that row.
  it('steps a plain Down from the focused end of the range when that row is a second copy of its track', () => {
    const { result, setSelection } = rangeSetup(['t2', 't3', 't4', 't5~1'], 't5~1', [
      't0',
      't1',
      't5',
      't2',
      't3',
      't4',
      't5~1',
      't6',
    ])
    act(() => result.current.moveSelection(1))
    expect(setSelection).toHaveBeenCalledWith({ ids: ['t6'], anchor: 't6' })
  })

  // The other copy of a selected track is a row of its own: focus on it while it is not
  // selected says no more than focus on any other row outside the selection.
  it('steps from the selected row when the focused one is an unselected copy of a selected track', () => {
    const { result, setSelection } = rangeSetup(['t2', 't3', 't4', 't5'], 't5~1')
    act(() => result.current.moveSelection(1))
    expect(setSelection).toHaveBeenCalledWith({ ids: ['t3'], anchor: 't3' })
  })

  // Focus left on a row outside the selection says nothing about where the user is: the
  // selected track stays the starting point.
  it('steps from the selected track when the focused row is not selected', () => {
    const { result, setSelection } = rangeSetup(['t2'], 't7')
    act(() => result.current.moveSelection(1))
    expect(setSelection).toHaveBeenCalledWith({ ids: ['t3'], anchor: 't3' })
  })
})

describe('useListNavigation across renders', () => {
  // App re-renders on every metadata flush and runs an effect keyed on scrollToSelected,
  // and memoized children take these as props; a new function each render re-ran that
  // effect and redrew those children for nothing. Each call still reads the latest list.
  it('keeps the same functions across renders and acts on the latest selection', () => {
    const revealRow = vi.fn()
    const nav = (selectedId: string) =>
      useListNavigation({
        visibleKeys: keys,
        selectedId,
        selectedIds: new Set([selectedId]),
        setSelection: vi.fn(),
        continuousPlayback: false,
        closePlayer: vi.fn(),
        replay: vi.fn(),
        rowEls: { current: new Map<string, HTMLButtonElement>() },
        listScrollRef: { current: document.createElement('div') },
        qualityFilterRef: { current: null },
        revealRowRef: { current: revealRow },
      })
    const { result, rerender } = renderHook(({ id }) => nav(id), { initialProps: { id: 't1' } })
    const first = result.current
    rerender({ id: 't2' })
    expect(result.current.scrollToSelected).toBe(first.scrollToSelected)
    expect(result.current.moveSelection).toBe(first.moveSelection)
    expect(result.current.jumpSelection).toBe(first.jumpSelection)
    expect(result.current.pageSelection).toBe(first.pageSelection)
    expect(result.current.revealSelection).toBe(first.revealSelection)
    expect(result.current.onTrackEnded).toBe(first.onTrackEnded)
    act(() => first.scrollToSelected())
    expect(revealRow).toHaveBeenCalledWith('t2')
  })
})

describe('useListNavigation paging', () => {
  function pageSetup(selectedId: string | null, rowHeight: number, viewport: number) {
    const rowEls = { current: new Map<string, HTMLButtonElement>() }
    const list = document.createElement('div')
    list.setAttribute('role', 'listbox')
    list.style.rowGap = '2px'
    document.body.append(list)
    for (const id of keys.slice(0, 60)) {
      const el = document.createElement('button')
      el.getBoundingClientRect = () => new DOMRect(0, 0, 300, rowHeight)
      list.append(el)
      rowEls.current.set(id, el)
    }
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientHeight', { value: viewport })
    const setSelection = vi.fn()
    const { result } = renderHook(() =>
      useListNavigation({
        visibleKeys: keys,
        selectedId,
        selectedIds: new Set(selectedId ? [selectedId] : []),
        setSelection,
        continuousPlayback: false,
        closePlayer: vi.fn(),
        replay: vi.fn(),
        rowEls,
        listScrollRef: { current: container },
        qualityFilterRef: { current: null },
      }),
    )
    return { result, setSelection }
  }

  // Page Down must land one screen further minus a row of overlap, measured from the real
  // row height: 400 px of pane over 36 px rows plus the 2 px gap fit 10 rows, so the DJ
  // keeps the last row of the old page in sight and moves 9.
  it('moves Page Down by the rows that fit on screen, keeping one row of overlap', () => {
    const { result, setSelection } = pageSetup('t10', 36, 400)
    act(() => result.current.pageSelection(1))
    expect(setSelection).toHaveBeenLastCalledWith({ ids: ['t19'], anchor: 't19' })
  })

  it('moves Page Up the same page back toward the top', () => {
    const { result, setSelection } = pageSetup('t30', 36, 400)
    act(() => result.current.pageSelection(-1))
    expect(setSelection).toHaveBeenLastCalledWith({ ids: ['t21'], anchor: 't21' })
  })

  // Compact density halves the row; a guessed constant would page past rows the DJ never saw.
  // 400 px over 16 px rows plus the 2 px gap fit 22.
  it('pages further when the rows are shorter, because more of them fit', () => {
    const { result, setSelection } = pageSetup('t0', 16, 400)
    act(() => result.current.pageSelection(1))
    expect(setSelection).toHaveBeenLastCalledWith({ ids: ['t21'], anchor: 't21' })
  })

  // The gap between rows is the list's own (gap-0.5, 2 px); counting a wider one made each
  // page fall a row short once enough rows fit: 400 px over 38 px rows plus 2 fit 10, not 9.
  it('counts the gap the list really leaves between rows', () => {
    const { result, setSelection } = pageSetup('t10', 38, 400)
    act(() => result.current.pageSelection(1))
    expect(setSelection).toHaveBeenLastCalledWith({ ids: ['t19'], anchor: 't19' })
  })

  // The list mounts only the rows on screen, so the selected row may be gone after a long
  // scroll; another rendered row still gives the height, or Page Down would crawl one row.
  it('measures another rendered row when the selected one is not mounted', () => {
    const { result, setSelection } = pageSetup('t100', 36, 400)
    act(() => result.current.pageSelection(1))
    expect(setSelection).toHaveBeenLastCalledWith({ ids: ['t109'], anchor: 't109' })
  })
})

describe('useListNavigation scrolling', () => {
  function scrollSetup(selectedId: string) {
    const rowEls = { current: new Map<string, HTMLButtonElement>() }
    const place = (id: string, top: number) => {
      const el = document.createElement('button')
      el.getBoundingClientRect = () => new DOMRect(0, top, 300, 36)
      document.body.append(el)
      rowEls.current.set(id, el)
    }
    place('t0', -500)
    place('t1', 900)
    for (let i = 2; i <= 12; i++) place(`t${i}`, i * 100)
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientHeight', { value: 400 })
    container.scrollTo = vi.fn()
    const { result } = renderHook(() =>
      useListNavigation({
        visibleKeys: keys,
        selectedId,
        selectedIds: new Set([selectedId]),
        setSelection: vi.fn(),
        continuousPlayback: false,
        closePlayer: vi.fn(),
        replay: vi.fn(),
        rowEls,
        listScrollRef: { current: container },
        qualityFilterRef: { current: null },
      }),
    )
    return { result, container }
  }

  // A held arrow key repeats faster than a glide can finish, so the list must not animate.
  it('jumps to the next row at once when the keyboard moves the selection', () => {
    const { result, container } = scrollSetup('t0')
    act(() => result.current.moveSelection(1))
    expect(container.scrollTo).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: 'instant' }),
    )
  })

  it('jumps to the first row at once on Home', () => {
    const { result, container } = scrollSetup('t1')
    act(() => result.current.jumpSelection('first'))
    expect(container.scrollTo).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: 'instant' }),
    )
  })

  it('jumps a page at once on Page Down', () => {
    const { result, container } = scrollSetup('t0')
    act(() => result.current.pageSelection(1))
    expect(container.scrollTo).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: 'instant' }),
    )
  })

  it('still glides back to the selected row when asked with a click', () => {
    const { result, container } = scrollSetup('t1')
    act(() => result.current.scrollToSelected())
    expect(container.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }))
  })
})

// The floating player covers the list's foot, and the list reserves that strip as its bottom
// padding. A row stepped onto inside the strip sat under the card's fade, half hidden, with
// its selection outline cut.
describe('useListNavigation under the floating player', () => {
  function playerSetup(nextTop: number) {
    const rowEls = { current: new Map<string, HTMLButtonElement>() }
    const place = (id: string, top: number) => {
      const el = document.createElement('button')
      el.getBoundingClientRect = () => new DOMRect(0, top, 300, 80)
      document.body.append(el)
      rowEls.current.set(id, el)
    }
    place('t0', nextTop - 82)
    place('t1', nextTop)
    const container = document.createElement('div')
    container.style.paddingBottom = '192px'
    container.getBoundingClientRect = () => new DOMRect(0, 0, 300, 600)
    Object.defineProperty(container, 'clientHeight', { value: 600 })
    container.scrollTo = vi.fn()
    const { result } = renderHook(() =>
      useListNavigation({
        visibleKeys: keys,
        selectedId: 't0',
        selectedIds: new Set(['t0']),
        setSelection: vi.fn(),
        continuousPlayback: false,
        closePlayer: vi.fn(),
        replay: vi.fn(),
        rowEls,
        listScrollRef: { current: container },
        qualityFilterRef: { current: null },
      }),
    )
    return { result, container }
  }

  it('scrolls a row that would end inside the strip the player reserves', () => {
    const { result, container } = playerSetup(340)
    act(() => result.current.moveSelection(1))
    expect(container.scrollTo).toHaveBeenCalled()
  })

  it('leaves the list still when the row ends above the reserved strip', () => {
    const { result, container } = playerSetup(320)
    act(() => result.current.moveSelection(1))
    expect(container.scrollTo).not.toHaveBeenCalled()
  })
})

describe('useListNavigation reveal on entering the player', () => {
  function farRowSetup() {
    const row = document.createElement('button')
    row.getBoundingClientRect = () => new DOMRect(0, 900, 300, 34)
    const container = document.createElement('div')
    container.getBoundingClientRect = () => new DOMRect(0, 0, 300, 400)
    Object.defineProperty(container, 'clientHeight', { value: 400 })
    const scrollTo = vi.fn()
    container.scrollTo = scrollTo as unknown as typeof container.scrollTo
    const { result } = renderHook(() =>
      useListNavigation({
        visibleKeys: keys,
        selectedId: 't1',
        selectedIds: new Set(['t1']),
        setSelection: vi.fn(),
        continuousPlayback: false,
        closePlayer: vi.fn(),
        replay: vi.fn(),
        rowEls: { current: new Map([['t1', row]]) },
        listScrollRef: { current: container },
        qualityFilterRef: { current: null },
        revealRowRef: { current: vi.fn() },
      }),
    )
    return { result, scrollTo }
  }

  // The rows change height as the player opens or closes, so a smooth scroll would run over a
  // layout that is still moving; the button keeps its smooth scroll.
  it('reveals the selected row at once, while the button still scrolls smoothly', () => {
    const { result, scrollTo } = farRowSetup()
    act(() => result.current.scrollToSelected())
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'smooth' }))
    act(() => result.current.revealSelectedNow())
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'auto' }))
  })
})

// A playlist can hold a track twice, and each copy is a row the DJ walks onto, as in rekordbox:
// a keyboard that stepped by track would never reach the second copy.
describe('useListNavigation over a playlist that holds a track twice', () => {
  const rows = ['a', 'c', 'c~1', 'd', 'a~1']
  function rowsSetup(selectedId: string | null, over: { continuousPlayback?: boolean } = {}) {
    const rowEls = { current: new Map<string, HTMLButtonElement>() }
    for (const key of rows) {
      const el = document.createElement('button')
      document.body.append(el)
      rowEls.current.set(key, el)
    }
    const setSelection = vi.fn()
    const replay = vi.fn()
    const closePlayer = vi.fn()
    const { result } = renderHook(() =>
      useListNavigation({
        visibleKeys: rows,
        selectedId,
        selectedIds: new Set(selectedId ? [selectedId] : []),
        setSelection,
        continuousPlayback: over.continuousPlayback ?? false,
        closePlayer,
        replay,
        rowEls,
        listScrollRef: { current: document.createElement('div') },
        qualityFilterRef: { current: null },
      }),
    )
    return { result, rowEls, setSelection, replay, closePlayer }
  }

  // ⌫ on a row takes it out, and the DJ was not on one.
  describe('where the focus goes when another track comes', () => {
    const focusIn = (html: string): HTMLElement => {
      const place = document.createElement('div')
      place.innerHTML = html
      document.body.append(place)
      const el = place.querySelector<HTMLElement>('input, button') as HTMLElement
      el.focus()
      return el
    }

    it('leaves it in the field the DJ is writing in when the next track plays by itself', () => {
      const { result, setSelection } = rowsSetup('c~1', { continuousPlayback: true })
      const field = focusIn('<input />')
      act(() => result.current.onTrackEnded())
      expect(setSelection).toHaveBeenCalledWith({ ids: ['d'], anchor: 'd' })
      expect(field).toHaveFocus()
    })

    it('goes along the list when the DJ was on it and the next track plays by itself', () => {
      const { result, rowEls } = rowsSetup('c~1', { continuousPlayback: true })
      rowEls.current.get('c~1')?.focus()
      act(() => result.current.onTrackEnded())
      expect(rowEls.current.get('d')).toHaveFocus()
    })

    it('leaves it in a section at full window, which hides the list', () => {
      const { result, setSelection } = rowsSetup('c~1')
      const control = focusIn('<button type="button"></button>')
      const section = renderHook(() => useMaximizedSection())
      act(() => section.result.current.setMaximized('quality'))
      act(() => result.current.moveSelection(1))
      expect(setSelection).toHaveBeenCalledWith({ ids: ['d'], anchor: 'd' })
      expect(control).toHaveFocus()
      act(() => section.result.current.setMaximized(null))
    })
  })

  it('steps Down from the first copy onto the second one right below it, and focuses it', () => {
    const { result, rowEls, setSelection } = rowsSetup('c')
    act(() => result.current.moveSelection(1))
    expect(setSelection).toHaveBeenCalledWith({ ids: ['c~1'], anchor: 'c~1' })
    expect(rowEls.current.get('c~1')).toHaveFocus()
  })

  it('steps Down from the second copy to the row below it, not the one below the first copy', () => {
    const { result, setSelection } = rowsSetup('c~1')
    act(() => result.current.moveSelection(1))
    expect(setSelection).toHaveBeenCalledWith({ ids: ['d'], anchor: 'd' })
  })

  it('steps Up from the row under the second copy onto that copy', () => {
    const { result, setSelection } = rowsSetup('d')
    act(() => result.current.moveSelection(-1))
    expect(setSelection).toHaveBeenCalledWith({ ids: ['c~1'], anchor: 'c~1' })
  })

  it('lands End on the last row when that row is a second copy', () => {
    const { result, setSelection } = rowsSetup('a')
    act(() => result.current.jumpSelection('last'))
    expect(setSelection).toHaveBeenCalledWith({ ids: ['a~1'], anchor: 'a~1' })
  })

  // The row asked for sits above the second copy selected, so the list pages up to it and
  // lands it at the bottom edge. Read from the first copy, at the top of the list, the same
  // jump paged down and left the row against the wrong edge.
  it('pages up to a row above the second copy selected, though the first copy sits above that row', () => {
    const rowEls = { current: new Map<string, HTMLButtonElement>() }
    rows.forEach((key, i) => {
      const el = document.createElement('button')
      el.getBoundingClientRect = () => new DOMRect(0, (i - 4) * 300, 300, 36)
      document.body.append(el)
      rowEls.current.set(key, el)
    })
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientHeight', { value: 400 })
    container.scrollTo = vi.fn()
    const setSelection = vi.fn()
    const { result } = renderHook(() =>
      useListNavigation({
        visibleKeys: rows,
        selectedId: 'a~1',
        selectedIds: new Set(['a~1']),
        setSelection,
        continuousPlayback: false,
        closePlayer: vi.fn(),
        replay: vi.fn(),
        rowEls,
        listScrollRef: { current: container },
        qualityFilterRef: { current: null },
      }),
    )
    act(() => result.current.revealSelection('c'))
    expect(setSelection).toHaveBeenCalledWith({ ids: ['c'], anchor: 'c' })
    expect(container.scrollTo).toHaveBeenCalledWith({
      top: -900 + 36 - 400 + 36,
      behavior: 'instant',
    })
  })

  // The last row is a copy of the first track: stepping by track took the end of that track's
  // first row for the end of the list and played on from the top.
  it('closes the player when the track of the last row ends, though its other copy has rows below', () => {
    const { result, setSelection, closePlayer } = rowsSetup('a~1', { continuousPlayback: true })
    act(() => result.current.onTrackEnded())
    expect(closePlayer).toHaveBeenCalled()
    expect(setSelection).not.toHaveBeenCalled()
  })

  // The player follows the track selected, and here the track stays the same while its row
  // changes: nothing would start it again, and the playlist would fall silent halfway.
  it('plays the track again when it ends and the next row is its other copy', () => {
    const { result, setSelection, replay } = rowsSetup('c', { continuousPlayback: true })
    act(() => result.current.onTrackEnded())
    expect(setSelection).toHaveBeenCalledWith({ ids: ['c~1'], anchor: 'c~1' })
    expect(replay).toHaveBeenCalledTimes(1)
  })

  it('leaves the next track to the player when the row below holds another one', () => {
    const { result, setSelection, replay } = rowsSetup('c~1', { continuousPlayback: true })
    act(() => result.current.onTrackEnded())
    expect(setSelection).toHaveBeenCalledWith({ ids: ['d'], anchor: 'd' })
    expect(replay).not.toHaveBeenCalled()
  })
})
