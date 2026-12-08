// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearDraggedRows,
  draggedRows,
  grabbedRow,
  isReorderDrag,
  isTreeNodeDrag,
  ownRowsDropped,
  REORDER_TYPE,
  setDraggedRows,
  TREE_NODE_TYPE,
} from './reorderDrag'

afterEach(clearDraggedRows)

describe('dragged rows', () => {
  // The tree learns what the list is dragging from here, not from the files the OS drag
  // may or may not bring back into Surco's own window.
  it('holds the rows of the drag in progress until it is cleared', () => {
    expect(draggedRows()).toBeNull()
    setDraggedRows(['a', 'b'])
    expect(draggedRows()).toEqual(['a', 'b'])
    clearDraggedRows()
    expect(draggedRows()).toBeNull()
  })

  // A deck loads a track, so the row a drag started from is read as its track even when the
  // row is the second copy a playlist holds.
  it('names the track of the first row as the one grabbed when the list does not say which', () => {
    setDraggedRows(['c~1', 'a'])
    expect(grabbedRow()).toBe('c')
  })
})

describe('isReorderDrag', () => {
  // The window's import and the tree tell a reorder inside the list from files arriving by
  // this type alone; a Finder drop must never read as a reorder, nor a reorder as files.
  it('tells a reorder drag from a drag of files', () => {
    const drag = (types: string[]) => ({ dataTransfer: { types } as unknown as DataTransfer })
    expect(isReorderDrag(drag([REORDER_TYPE]))).toBe(true)
    expect(isReorderDrag(drag(['Files']))).toBe(false)
    expect(isReorderDrag({})).toBe(false)
  })
})

describe('ownRowsDropped', () => {
  const PATHS: Record<string, string> = {
    a: '/Users/v/Music/Music/Café.wav',
    b: '/Users/v/Music/Music/b.wav',
  }
  const file = (path: string) => ({ path }) as unknown as File
  const drop = (paths: string[], types = ['Files']) => ({
    dataTransfer: { files: paths.map(file), types } as unknown as DataTransfer,
  })
  const pathOf = (id: string) => PATHS[id]
  beforeEach(() => {
    ;(window as unknown as { api: unknown }).api = {
      getPathForFile: (f: { path: string }) => f.path,
      pathAliases: vi.fn(async (paths: string[]) =>
        paths.flatMap((p) => [p, p.replace('/Users/v/Music/Music', '/Volumes/Public/Music')]),
      ),
    }
  })
  const settle = () => new Promise((r) => setTimeout(r, 0))

  // macOS hands paths back decomposed: the same file in NFD is still the dragged row, or
  // the drop would import it and jump the rail to Tracks.
  it('takes a decomposed spelling of a dragged file as that row', async () => {
    setDraggedRows(['a'], [PATHS.a])
    await settle()
    expect(ownRowsDropped(drop([PATHS.a.normalize('NFD')]), pathOf)).toEqual(['a'])
  })

  // The OS may report the symlinked music folder resolved to the volume it points at.
  it('takes the resolved spelling of a row under a symlinked folder as that row', async () => {
    setDraggedRows(['a', 'b'], [PATHS.a, PATHS.b])
    await settle()
    expect(
      ownRowsDropped(
        drop(['/Volumes/Public/Music/Café.wav', '/Volumes/Public/Music/b.wav']),
        pathOf,
      ),
    ).toEqual(['a', 'b'])
  })

  // Main failing to answer leaves the plain paths, and no unhandled rejection.
  it('falls back to the plain paths when main cannot resolve the spellings', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    ;(window as unknown as { api: { pathAliases: unknown } }).api.pathAliases = vi.fn(() =>
      Promise.reject(new Error('gone')),
    )
    setDraggedRows(['a'], [PATHS.a])
    await settle()
    await settle()
    process.off('unhandledRejection', unhandled)
    expect(unhandled).not.toHaveBeenCalled()
    expect(ownRowsDropped(drop([PATHS.a]), pathOf)).toEqual(['a'])
  })

  // The rows are row keys and a file belongs to a track: the second copy a playlist holds of
  // a track is found by that track's file, or its drop would be taken for a Finder import.
  it('takes the file of a track as its second copy when that is the row dragged', () => {
    setDraggedRows(['a~1'])
    expect(ownRowsDropped(drop([PATHS.a]), pathOf)).toEqual(['a~1'])
  })

  it('does not take a file the drag did not carry as one of its rows', async () => {
    setDraggedRows(['a'], [PATHS.a])
    await settle()
    expect(ownRowsDropped(drop([PATHS.a, '/elsewhere/x.wav']), pathOf)).toBeNull()
  })
})

describe('ownRowsDropped without files', () => {
  const drop = (types: string[]) => ({
    dataTransfer: { files: [], types } as unknown as DataTransfer,
  })
  // The OS drag may bring no files back into the window; the rows are still the drop.
  it('takes a drop with no files and no other data as the dragged rows', () => {
    setDraggedRows(['a'])
    expect(ownRowsDropped(drop([]), () => undefined)).toEqual(['a'])
  })

  // A link or text from a browser carries no files either, and is not those rows.
  it('does not take a link or text drag as the dragged rows', () => {
    setDraggedRows(['a'])
    expect(ownRowsDropped(drop(['text/uri-list', 'text/plain']), () => undefined)).toBeNull()
  })
})

describe('isTreeNodeDrag', () => {
  it('knows a tree node drag by its own type and never confuses it with a separator reorder', () => {
    const drag = (types: string[]) => ({ dataTransfer: { types } as unknown as DataTransfer })
    expect(isTreeNodeDrag(drag([TREE_NODE_TYPE]))).toBe(true)
    expect(isReorderDrag(drag([TREE_NODE_TYPE]))).toBe(false)
    expect(isTreeNodeDrag(drag(['Files']))).toBe(false)
    expect(isTreeNodeDrag({})).toBe(false)
  })
})
