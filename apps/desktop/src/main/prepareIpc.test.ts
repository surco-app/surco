import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ipcMain } from 'electron'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))
vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

import { registerPrepareIpc } from './prepareIpc'
import { createPrepareStore } from './prepareStore'

function handler(channel: string): (...args: unknown[]) => unknown {
  const call = [...vi.mocked(ipcMain.handle).mock.calls].reverse().find(([n]) => n === channel)
  if (!call) throw new Error(`${channel} not registered`)
  return call[1] as (...args: unknown[]) => unknown
}

const a = { contentId: 'engine:1', path: '/m/a.flac' }

async function setup() {
  const file = join(await mkdtemp(join(tmpdir(), 'surco-prepareipc-')), 'prepare.json')
  const changed = vi.fn()
  registerPrepareIpc(createPrepareStore(file), changed)
  return { changed }
}

describe('registerPrepareIpc', () => {
  it('adds through the renderer and tells every window once', async () => {
    const { changed } = await setup()
    expect(await handler('prepare:add')({}, 'engine', [a])).toEqual([a])
    expect(await handler('prepare:list')({})).toEqual({ engine: [a] })
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('removes and puts back through the renderer, telling the windows each time', async () => {
    const { changed } = await setup()
    await handler('prepare:add')({}, 'engine', [a])
    expect(await handler('prepare:remove')({}, 'engine', [a])).toEqual([{ ...a, at: 0 }])
    expect(await handler('prepare:restore')({}, 'engine', [{ ...a, at: 0 }])).toBe(true)
    expect(await handler('prepare:list')({})).toEqual({ engine: [a] })
    expect(changed).toHaveBeenCalledTimes(3)
  })

  it('tells nobody when nothing changed', async () => {
    const { changed } = await setup()
    await handler('prepare:add')({}, 'engine', [a])
    expect(await handler('prepare:add')({}, 'engine', [a])).toEqual([])
    expect(await handler('prepare:remove')({}, 'traktor', [a])).toEqual([])
    expect(await handler('prepare:restore')({}, 'engine', [])).toBe(true)
    expect(await handler('prepare:restore')({}, 'engine', [{ ...a, at: 0 }])).toBe(true)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('ignores an unknown program or a malformed list', async () => {
    const { changed } = await setup()
    for (const [program, tracks] of [
      ['appleMusic', [a]],
      ['bogus', [a]],
      ['engine', null],
      ['engine', [{ path: 7 }]],
    ]) {
      expect(await handler('prepare:add')({}, program, tracks)).toBeNull()
      expect(await handler('prepare:remove')({}, program, tracks)).toBeNull()
      expect(await handler('prepare:restore')({}, program, tracks)).toBe(false)
    }
    expect(await handler('prepare:restore')({}, 'engine', [a])).toBe(false)
    expect(await handler('prepare:restore')({}, 'engine', [{ ...a, at: -1 }])).toBe(false)
    expect(await handler('prepare:list')({})).toEqual({})
    expect(changed).not.toHaveBeenCalled()
  })
})
