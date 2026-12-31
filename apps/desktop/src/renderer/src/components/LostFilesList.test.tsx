// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { LostTrack } from '../../../shared/lostFiles'
import i18n from '../i18n'
import { LostFilesList } from './LostFilesList'

beforeAll(() => i18n.changeLanguage('es'))
afterEach(cleanup)

const tracks: LostTrack[] = ['1', '2', '3'].map((id) => ({
  contentId: id,
  title: `Title ${id}`,
  artist: 'Marea',
  path: `/old/${id}.mp3`,
  durationSec: 61,
}))

function list(over: Partial<React.ComponentProps<typeof LostFilesList>> = {}) {
  const onRepair = vi.fn()
  render(
    <LostFilesList
      tracks={tracks}
      failed={false}
      unplugged={false}
      away={0}
      onRepair={onRepair}
      {...over}
    />,
  )
  const ids = () => onRepair.mock.lastCall?.[0].map((t: LostTrack) => t.contentId)
  return { onRepair, ids }
}

describe('LostFilesList', () => {
  // The list only holds files that are gone from a drive that is there: on a playlist kept in an
  // unplugged one it comes out empty, and "every track has its file" would be the opposite.
  it('says the drive is not connected when no file of the playlist is there and none is lost', () => {
    list({ tracks: [], unplugged: true })
    expect(screen.getByTestId('lost-list-none')).toHaveTextContent(i18n.t('lostFiles.unplugged'))
  })

  it('says where each file was', () => {
    list()
    expect(screen.getByTestId('lost-row-1')).toHaveTextContent('/old/1.mp3')
  })

  it('repairs them all from the top, and the one or the ones picked from the menu', () => {
    const { ids } = list()
    fireEvent.click(screen.getByTestId('lost-list-repair'))
    expect(ids()).toEqual(['1', '2', '3'])

    fireEvent.contextMenu(screen.getByTestId('lost-row-2'))
    expect(screen.getByTestId('lost-menu-repair')).toHaveTextContent('Reparar 1 pista…')
    fireEvent.click(screen.getByTestId('lost-menu-repair'))
    expect(ids()).toEqual(['2'])

    fireEvent.click(screen.getByTestId('lost-row-3'), { metaKey: true })
    fireEvent.contextMenu(screen.getByTestId('lost-row-3'))
    fireEvent.click(screen.getByTestId('lost-menu-repair'))
    expect(ids()).toEqual(['2', '3'])

    fireEvent.click(screen.getByTestId('lost-row-1'))
    fireEvent.click(screen.getByTestId('lost-row-3'), { shiftKey: true })
    fireEvent.contextMenu(screen.getByTestId('lost-row-1'))
    fireEvent.click(screen.getByTestId('lost-menu-repair'))
    expect(ids()).toEqual(['1', '2', '3'])
  })

  // The app clears its own selection on Esc, which is not what closes a menu.
  it('closes the menu with Esc and keeps the key to itself', () => {
    list()
    const app = vi.fn()
    window.addEventListener('keydown', app)
    fireEvent.contextMenu(screen.getByTestId('lost-row-1'))
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    window.removeEventListener('keydown', app)
    expect(screen.queryByTestId('lost-menu')).toBeNull()
    expect(screen.getByTestId('lost-row-1')).toHaveFocus()
    expect(app).not.toHaveBeenCalled()
  })

  // Thousands of rows, each a stop of Tab, would shut a keyboard out of all that comes after.
  it('moves with the arrows as the list does, one stop of Tab for all the rows', () => {
    const { ids } = list()
    const app = vi.fn()
    window.addEventListener('keydown', app)
    const stops = () =>
      tracks.filter((t) => screen.getByTestId(`lost-row-${t.contentId}`).tabIndex === 0)
    expect(stops()).toHaveLength(1)
    fireEvent.click(screen.getByTestId('lost-row-1'))
    screen.getByTestId('lost-row-1').focus()
    fireEvent.keyDown(screen.getByTestId('lost-row-1'), { key: 'ArrowDown' })
    expect(screen.getByTestId('lost-row-2')).toHaveFocus()
    expect(stops()).toEqual([tracks[1]])
    fireEvent.keyDown(screen.getByTestId('lost-row-2'), { key: 'ArrowDown', shiftKey: true })
    fireEvent.contextMenu(screen.getByTestId('lost-row-3'))
    fireEvent.click(screen.getByTestId('lost-menu-repair'))
    expect(ids()).toEqual(['2', '3'])
    fireEvent.keyDown(screen.getByTestId('lost-row-3'), { key: 'a', metaKey: true })
    fireEvent.contextMenu(screen.getByTestId('lost-row-3'))
    fireEvent.click(screen.getByTestId('lost-menu-repair'))
    expect(ids()).toEqual(['1', '2', '3'])
    window.removeEventListener('keydown', app)
    expect(app).not.toHaveBeenCalled()
  })

  it('takes the open menu to another row in one right click', () => {
    list()
    fireEvent.contextMenu(screen.getByTestId('lost-row-1'))
    document.elementsFromPoint = () => [
      screen.getByTestId('lost-menu-backdrop'),
      screen.getByTestId('lost-row-3'),
    ]
    fireEvent.contextMenu(screen.getByTestId('lost-menu-backdrop'), { clientX: 5, clientY: 5 })
    expect(screen.getByTestId('lost-menu')).toBeInTheDocument()
    expect(screen.getByTestId('lost-row-3')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('lost-row-1')).toHaveAttribute('aria-selected', 'false')
  })

  it('offers to take them out only of a playlist the program can edit', () => {
    list()
    fireEvent.contextMenu(screen.getByTestId('lost-row-1'))
    expect(screen.queryByTestId('lost-menu-remove')).toBeNull()
    cleanup()
    const onRemove = vi.fn()
    list({ remove: { label: 'Quitar de Friday', onRemove } })
    fireEvent.contextMenu(screen.getByTestId('lost-row-1'))
    fireEvent.click(screen.getByTestId('lost-menu-remove'))
    expect(onRemove).toHaveBeenCalledWith([tracks[0]])
  })

  it('offers to delete them from the library only where Surco can', () => {
    list()
    fireEvent.contextMenu(screen.getByTestId('lost-row-1'))
    expect(screen.queryByTestId('lost-menu-delete')).toBeNull()
    cleanup()
    const onDelete = vi.fn()
    list({ onDelete })
    fireEvent.click(screen.getByTestId('lost-row-1'))
    fireEvent.click(screen.getByTestId('lost-row-2'), { metaKey: true })
    fireEvent.contextMenu(screen.getByTestId('lost-row-2'))
    fireEvent.click(screen.getByTestId('lost-menu-delete'))
    expect(onDelete).toHaveBeenCalledWith([tracks[0], tracks[1]])
  })

  it('tells a library still being read, or one it could not read, from one with nothing lost', () => {
    list({ tracks: undefined })
    expect(screen.getByTestId('lost-list-reading')).toBeInTheDocument()
    cleanup()
    list({ tracks: undefined, failed: true })
    expect(screen.getByTestId('lost-list-error')).toBeInTheDocument()
    cleanup()
    list({ tracks: [] })
    expect(screen.getByTestId('lost-list-none')).toBeInTheDocument()
  })
})
