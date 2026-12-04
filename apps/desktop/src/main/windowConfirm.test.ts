import { EventEmitter } from 'node:events'
import type { BrowserWindow, IpcMain, MessageBoxOptions } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DJ_CONFIRM_CLOSE,
  DJ_CONFIRM_CLOSE_REPLY,
  DJ_CONFIRM_CLOSE_SEEN,
  DJ_CONFIRM_CLOSE_WITHDRAWN,
  type DjConfirmClose,
} from '../shared/djApi'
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
    webContents: EventEmitter & { send: ReturnType<typeof vi.fn>; isDestroyed: () => boolean }
  }
  win.isDestroyed = () => false
  win.webContents = Object.assign(new EventEmitter(), { send: vi.fn(), isDestroyed: () => false })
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
  const seen = (id: number, sender: unknown = win.webContents) =>
    ipc.emit(DJ_CONFIRM_CLOSE_SEEN, { sender }, id)
  return { ask, native, win: win as unknown as BrowserWindow, rawWin: win, sent, reply, seen }
}

afterEach(() => {
  vi.useRealTimers()
})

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

  // Electron throws "Object has been destroyed" on any read of a closed window, so the
  // answer must not depend on reaching its page again.
  it('cancels when the window closes even though the closed window can no longer be read', async () => {
    const { ask, rawWin } = setup()
    const answer = ask(rawWin as unknown as BrowserWindow, OPTS)
    const contents = rawWin.webContents
    Object.defineProperty(rawWin, 'webContents', {
      get: () => {
        throw new TypeError('Object has been destroyed')
      },
    })
    rawWin.isDestroyed = () => true
    rawWin.emit('closed')
    expect(await answer).toBe(1)
    expect(contents.listenerCount('did-start-navigation')).toBe(0)
    expect(contents.listenerCount('render-process-gone')).toBe(0)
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

  // A page showing its error screen has no dialog to show the question in, and the write
  // that asked would wait until the window closed.
  it('asks in the native dialog when the page never says it got the question', async () => {
    vi.useFakeTimers()
    const { ask, native, win, sent, reply } = setup()
    native.mockResolvedValue(1)
    const answer = ask(win, OPTS)
    await vi.advanceTimersByTimeAsync(1500)
    expect(native).toHaveBeenCalledWith(win, OPTS)
    expect(await answer).toBe(1)
    reply(sent().id, true)
    expect(native).toHaveBeenCalledTimes(1)
  })

  // A page busy for longer than the wait still shows the question once it catches up, and
  // the DJ would face it twice, with the second one answering nothing.
  it('takes the question back from the page when it falls back to the native dialog', async () => {
    vi.useFakeTimers()
    const { ask, win, rawWin, sent } = setup()
    void ask(win, OPTS)
    await vi.advanceTimersByTimeAsync(1500)
    expect(rawWin.webContents.send).toHaveBeenLastCalledWith(DJ_CONFIRM_CLOSE_WITHDRAWN, sent().id)
  })

  // Electron throws on send to a page already torn down while its window is still closing;
  // the write behind the question must still get its answer.
  it('still asks natively when the page is gone before its window says it closed', async () => {
    vi.useFakeTimers()
    const { ask, native, rawWin } = setup()
    const contents = rawWin.webContents
    const answer = ask(rawWin as unknown as BrowserWindow, OPTS)
    contents.isDestroyed = () => true
    contents.send.mockImplementation(() => {
      throw new TypeError('Object has been destroyed')
    })
    await vi.advanceTimersByTimeAsync(1500)
    expect(native).toHaveBeenCalled()
    expect(await answer).toBe(0)
  })

  it('keeps the question in its own dialog once the page says it got it', async () => {
    vi.useFakeTimers()
    const { ask, native, win, sent, reply, seen } = setup()
    const answer = ask(win, OPTS)
    seen(sent().id)
    await vi.advanceTimersByTimeAsync(5000)
    expect(native).not.toHaveBeenCalled()
    reply(sent().id, true)
    expect(await answer).toBe(0)
  })

  it('does not take another window saying it got the question as this page having it', async () => {
    vi.useFakeTimers()
    const { ask, native, win, sent, seen } = setup()
    void ask(win, OPTS)
    seen(sent().id, fakeWindow().webContents)
    await vi.advanceTimersByTimeAsync(1500)
    expect(native).toHaveBeenCalledWith(win, OPTS)
  })
})
