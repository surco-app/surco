import { ipcMain } from 'electron'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

import { LOST_FILES_LIST, LOST_FILES_REPAIR, LOST_FILES_SEARCH } from '../shared/lostFiles'
import type { LostFilesFinder } from './lostFiles'
import { registerLostFilesIpc } from './lostFilesIpc'

function handler(channel: string): (...args: unknown[]) => unknown {
  const call = [...vi.mocked(ipcMain.handle).mock.calls].reverse().find(([n]) => n === channel)
  if (!call) throw new Error(`${channel} not registered`)
  return call[1] as (...args: unknown[]) => unknown
}

function register(folder: string | null) {
  const files = {
    list: vi.fn(),
    search: vi.fn(),
    searchBefore: vi.fn(),
    folderNear: vi.fn(async () => '/near'),
    repair: vi.fn(),
  }
  const pick = vi.fn(async () => folder)
  registerLostFilesIpc(files as unknown as LostFilesFinder, pick)
  return { ...files, pick }
}

describe('registerLostFilesIpc', () => {
  it('looks in the folder picked, and nowhere when none was', async () => {
    const picked = register('/new')
    await handler(LOST_FILES_SEARCH)({}, 'engine', ['1', 7])
    expect(picked.pick).toHaveBeenCalledWith('/near')
    expect(picked.search).toHaveBeenCalledWith('engine', '/new', ['1'])
    const none = register(null)
    expect(await handler(LOST_FILES_SEARCH)({}, 'engine', ['1'])).toBeNull()
    expect(none.search).not.toHaveBeenCalled()
  })

  it('takes only known programs and track ids', () => {
    const files = register('/new')
    expect(() => handler(LOST_FILES_LIST)({}, 'appleMusic')).toThrow()
    handler(LOST_FILES_REPAIR)({}, 'engine', ['1', 7, null])
    expect(files.repair).toHaveBeenCalledWith('engine', ['1'])
    handler(LOST_FILES_REPAIR)({}, 'engine', 'x')
    expect(files.repair).toHaveBeenLastCalledWith('engine', [])
  })
})
