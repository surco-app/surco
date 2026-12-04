import { EventEmitter } from 'node:events'
import type { BrowserWindow, IpcMain, MessageBoxOptions } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { DJ_CONFIRM_CLOSE, DJ_CONFIRM_CLOSE_REPLY, type DjConfirmClose } from '../shared/djApi'
import { createWindowConfirm } from './windowConfirm'

const OPTS: MessageBoxOptions = {
  type: 'warning',
  message: 'Close rekordbox?',
  detail: 'Surco needs it closed to write your cues.',
  buttons: ['Close rekordbox', 'Cancel'],
  defaultId: 0,
  cancelId: 1,
}

function fakeWindow() {
  const win = new EventEmitter() as EventEmitter & {
    isDestroyed: () => boolean
    webContents: EventEmitter & { send: ReturnType<typeof vi.fn> }
  }
  win.isDestroyed = () => false
  win.webContents = Object.assign(new EventEmitter(), { send: vi.fn() })
  return win
}

function setup() {
  const ipc = new EventEmitter()
  const native = vi.fn(async () => 0)
  const ask = createWindowConfirm({ ipc: ipc as unknown as Pick<IpcMain, 'on'>, native })
  const win = fakeWindow()
  const sent = (): DjConfirmClose => win.webContents.send.mock.calls[0][1]
  const reply = (id: number, confirmed: boolean, sender: unknown = win.webContents) =>
    ipc.emit(DJ_CONFIRM_CLOSE_REPLY, { sender }, id, confirmed)
  return { ask, native, win: win as unknown as BrowserWindow, rawWin: win, sent, reply }
}

describe('createWindowConfirm', () => {
  it("asks in Surco's own dialog with the native wording, so the question looks like the rest of the app", async () => {
    const { ask, native, win, rawWin, sent, reply } = setup()
    const answer = ask(win, OPTS)
    expect(rawWin.webContents.send).toHaveBeenCalledWith(DJ_CONFIRM_CLOSE, {
      id: expect.any(Number),
      title: 'Close rekordbox?',
      message: 'Surco needs it closed to write your cues.',
      confirmLabel: 'Close rekordbox',
      cancelLabel: 'Cancel',
    })
    reply(sent().id, true)
    expect(await answer).toBe(0)
    expect(native).not.toHaveBeenCalled()
  })

  it('reads a cancel in the dialog as the cancel button, so the program stays open', async () => {
    const { ask, win, sent, reply } = setup()
    const answer = ask(win, OPTS)
    reply(sent().id, false)
    expect(await answer).toBe(1)
  })

  it('ignores an answer to another question, so two programs asking at once never swap answers', async () => {
    const { ask, win, sent, reply } = setup()
    let settled = false
    const answer = ask(win, OPTS).then((r) => {
      settled = true
      return r
    })
    reply(sent().id + 1, true)
    await Promise.resolve()
    expect(settled).toBe(false)
    reply(sent().id, false)
    expect(await answer).toBe(1)
  })

  it('ignores an answer from another window, so only the page that showed the question can close the program', async () => {
    const { ask, win, sent, reply } = setup()
    let settled = false
    const answer = ask(win, OPTS).then((r) => {
      settled = true
      return r
    })
    reply(sent().id, true, fakeWindow().webContents)
    await Promise.resolve()
    expect(settled).toBe(false)
    reply(sent().id, false)
    expect(await answer).toBe(1)
  })

  it('falls back to the native dialog when there is no window to ask in', async () => {
    const { ask, native } = setup()
    expect(await ask(null, OPTS)).toBe(0)
    expect(native).toHaveBeenCalledWith(null, OPTS)
  })

  it('falls back to the native dialog when the window is already gone', async () => {
    const { ask, native, rawWin } = setup()
    rawWin.isDestroyed = () => true
    expect(await ask(rawWin as unknown as BrowserWindow, OPTS)).toBe(0)
    expect(native).toHaveBeenCalledWith(null, OPTS)
    expect(rawWin.webContents.send).not.toHaveBeenCalled()
  })

  it('cancels when the window closes with the question up, so a write never waits forever', async () => {
    const { ask, native, win, rawWin } = setup()
    const answer = ask(win, OPTS)
    rawWin.emit('closed')
    expect(await answer).toBe(1)
    expect(native).not.toHaveBeenCalled()
  })

  it('cancels when the page reloads with the question up, as the new page never saw it', async () => {
    const { ask, rawWin } = setup()
    const answer = ask(rawWin as unknown as BrowserWindow, OPTS)
    rawWin.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(await answer).toBe(1)
  })

  it('keeps waiting through an in-page navigation, which leaves the dialog up', async () => {
    const { ask, rawWin, reply, sent } = setup()
    const answer = ask(rawWin as unknown as BrowserWindow, OPTS)
    rawWin.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    reply(sent().id, true)
    expect(await answer).toBe(0)
  })

  it('cancels when the page crashes with the question up', async () => {
    const { ask, rawWin } = setup()
    const answer = ask(rawWin as unknown as BrowserWindow, OPTS)
    rawWin.webContents.emit('render-process-gone', {}, { reason: 'crashed' })
    expect(await answer).toBe(1)
  })
})
