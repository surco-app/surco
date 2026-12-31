import { ipcMain } from 'electron'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

import {
  LOST_FILES_CHOOSE,
  LOST_FILES_LIST,
  LOST_FILES_LIST_IDLE,
  LOST_FILES_REMOVE,
  LOST_FILES_REPAIR,
  LOST_FILES_SEARCH,
} from '../shared/lostFiles'
import type { LostFilesFinder } from './lostFiles'
import { registerLostFilesIpc } from './lostFilesIpc'
import type { RemovalStep } from './removeEverywhere'

function handler(channel: string): (...args: unknown[]) => unknown {
  const call = [...vi.mocked(ipcMain.handle).mock.calls].reverse().find(([n]) => n === channel)
  if (!call) throw new Error(`${channel} not registered`)
  return call[1] as (...args: unknown[]) => unknown
}

function register(folder: string | null, step: RemovalStep | undefined = undefined) {
  const files = {
    list: vi.fn(),
    listIdle: vi.fn(),
    search: vi.fn(),
    searchBefore: vi.fn(),
    choose: vi.fn(),
    folderNear: vi.fn(async () => '/near'),
    repair: vi.fn(),
    remove: vi.fn(async () => ['1']),
  }
  const pick = vi.fn(async () => folder)
  const pickFile = vi.fn(async () => folder)
  registerLostFilesIpc(
    files as unknown as LostFilesFinder,
    pick,
    async (_e, _program, run) => run(step),
    pickFile,
  )
  return { ...files, pick, pickFile }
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

  it('gives the track the file picked, and nothing when none was', async () => {
    const picked = register('/new/a.mp3')
    await handler(LOST_FILES_CHOOSE)({}, 'engine', '1')
    expect(picked.pickFile).toHaveBeenCalledWith('/near')
    expect(picked.choose).toHaveBeenCalledWith('engine', '1', '/new/a.mp3')
    const none = register(null)
    expect(await handler(LOST_FILES_CHOOSE)({}, 'engine', '1')).toBeNull()
    expect(none.choose).not.toHaveBeenCalled()
  })

  it('takes only known programs and track ids', () => {
    const files = register('/new')
    expect(() => handler(LOST_FILES_LIST)({}, 'appleMusic')).toThrow()
    expect(() => handler(LOST_FILES_LIST_IDLE)({}, 'appleMusic')).toThrow()
    handler(LOST_FILES_LIST_IDLE)({}, 'engine')
    expect(files.listIdle).toHaveBeenCalledWith('engine')
    handler(LOST_FILES_REPAIR)({}, 'engine', ['1', 7, null])
    expect(files.repair).toHaveBeenCalledWith('engine', ['1'])
    handler(LOST_FILES_REPAIR)({}, 'engine', 'x')
    expect(files.repair).toHaveBeenLastCalledWith('engine', [])
  })
})

describe('taking tracks out of a library', () => {
  const step: RemovalStep = { ready: async () => true, run: async () => [] }

  it('hands the step of the program over, with known ids only', async () => {
    const files = register(null, step)
    expect(await handler(LOST_FILES_REMOVE)({}, 'engine', ['1', 7])).toEqual(['1'])
    expect(files.remove).toHaveBeenCalledWith('engine', ['1'], step)
  })

  // With its update switched off in Settings, Surco has no leave to write to that program.
  it('takes out nothing where Surco may not write', async () => {
    const files = register(null)
    expect(await handler(LOST_FILES_REMOVE)({}, 'engine', ['1'])).toEqual([])
    expect(files.remove).not.toHaveBeenCalled()
  })
})
