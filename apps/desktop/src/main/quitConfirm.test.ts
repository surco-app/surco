import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserWindow, IpcMain } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QUIT_ANSWER, QUIT_ASK, QUIT_SEEN, QUIT_WITHDRAWN, type QuitAsk } from '../shared/quitApi'
import { createQuitConfirm } from './quitConfirm'

function fakeWindow() {
  const win = new EventEmitter() as EventEmitter & {
    isDestroyed: () => boolean
    isVisible: ReturnType<typeof vi.fn>
    isMinimized: ReturnType<typeof vi.fn>
    show: ReturnType<typeof vi.fn>
    restore: ReturnType<typeof vi.fn>
    webContents: EventEmitter & { send: ReturnType<typeof vi.fn>; isDestroyed: () => boolean }
  }
  win.isDestroyed = () => false
  win.isVisible = vi.fn(() => true)
  win.isMinimized = vi.fn(() => false)
  win.show = vi.fn()
  win.restore = vi.fn()
  win.webContents = Object.assign(new EventEmitter(), { send: vi.fn(), isDestroyed: () => false })
  return win
}

function setup() {
  const ipc = new EventEmitter()
  const native = vi.fn(async () => true)
  const ask = createQuitConfirm({ ipc: ipc as unknown as Pick<IpcMain, 'on'>, native })
  const win = fakeWindow()
  const sent = (): QuitAsk => win.webContents.send.mock.calls[0][1]
  const reply = (id: number, quit: boolean, sender: unknown = win.webContents) =>
    ipc.emit(QUIT_ANSWER, { sender }, id, quit)
  const seen = (id: number, sender: unknown = win.webContents) =>
    ipc.emit(QUIT_SEEN, { sender }, id)
  return { ask, native, win: win as unknown as BrowserWindow, rawWin: win, sent, reply, seen }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('createQuitConfirm', () => {
  it('asks the page what is running, so its dialog can name it', async () => {
    const { ask, win, rawWin, sent, reply } = setup()
    const answer = ask(win, 2, true, 1, true, true)
    expect(rawWin.webContents.send).toHaveBeenCalledWith(QUIT_ASK, {
      id: expect.any(Number),
      running: 2,
      exporting: true,
      playing: true,
      recording: true,
    })
    reply(sent().id, true)
    expect(await answer).toBe(true)
  })

  it('reads a cancel as not quitting, so the work keeps going', async () => {
    const { ask, win, sent, reply } = setup()
    const answer = ask(win, 1, false, 0, false, false)
    reply(sent().id, false)
    expect(await answer).toBe(false)
  })

  // The page answers at once, with no dialog, when nothing would be lost; showing the window
  // then would pop it up and activate the app for nothing.
  it('leaves a hidden or minimized window alone on asking', () => {
    const { ask, win, rawWin } = setup()
    rawWin.isVisible.mockReturnValue(false)
    rawWin.isMinimized.mockReturnValue(true)
    void ask(win, 1, false, 0, false, false)
    expect(rawWin.show).not.toHaveBeenCalled()
    expect(rawWin.restore).not.toHaveBeenCalled()
  })

  it('shows a hidden window once the page says its dialog is up, so it is not asked in the dark', () => {
    const { ask, win, rawWin, sent, seen } = setup()
    rawWin.isVisible.mockReturnValue(false)
    void ask(win, 1, false, 0, false, false)
    seen(sent().id)
    expect(rawWin.show).toHaveBeenCalled()
  })

  it('restores a minimized window once the page says its dialog is up', () => {
    const { ask, win, rawWin, sent, seen } = setup()
    rawWin.isMinimized.mockReturnValue(true)
    void ask(win, 1, false, 0, false, false)
    seen(sent().id)
    expect(rawWin.restore).toHaveBeenCalled()
  })

  it('shows the window before the native box falls back over it', async () => {
    vi.useFakeTimers()
    const { ask, native, win, rawWin } = setup()
    rawWin.isVisible.mockReturnValue(false)
    void ask(win, 1, false, 0, false, false)
    await vi.advanceTimersByTimeAsync(1500)
    expect(rawWin.show).toHaveBeenCalled()
    expect(rawWin.show.mock.invocationCallOrder[0]).toBeLessThan(native.mock.invocationCallOrder[0])
  })

  it('leaves a visible window alone', () => {
    const { ask, win, rawWin, sent, seen } = setup()
    void ask(win, 1, false, 0, false, false)
    seen(sent().id)
    expect(rawWin.show).not.toHaveBeenCalled()
    expect(rawWin.restore).not.toHaveBeenCalled()
  })

  it('ignores an answer to another question', async () => {
    const { ask, win, sent, reply } = setup()
    let settled = false
    const answer = ask(win, 1, false, 0, false, false).then((r) => {
      settled = true
      return r
    })
    reply(sent().id + 1, true)
    await Promise.resolve()
    expect(settled).toBe(false)
    reply(sent().id, false)
    expect(await answer).toBe(false)
  })

  it('ignores an answer from another window, so only the page that showed the question can quit the app', async () => {
    const { ask, win, sent, reply } = setup()
    let settled = false
    const answer = ask(win, 1, false, 0, false, false).then((r) => {
      settled = true
      return r
    })
    reply(sent().id, true, fakeWindow().webContents)
    await Promise.resolve()
    expect(settled).toBe(false)
    reply(sent().id, false)
    expect(await answer).toBe(false)
  })

  it('falls back to the native dialog when there is no window to ask in', async () => {
    const { ask, native } = setup()
    expect(await ask(null, 1, true, 2, true, false)).toBe(true)
    expect(native).toHaveBeenCalledWith(null, 1, true, 2, true, false)
  })

  it('falls back to the native dialog when the window is already gone', async () => {
    const { ask, native, rawWin } = setup()
    rawWin.isDestroyed = () => true
    expect(await ask(rawWin as unknown as BrowserWindow, 1, false, 0, false, false)).toBe(true)
    expect(native).toHaveBeenCalledWith(null, 1, false, 0, false, false)
    expect(rawWin.webContents.send).not.toHaveBeenCalled()
  })

  it('does not quit when the window closes with the question up', async () => {
    const { ask, native, win, rawWin } = setup()
    const answer = ask(win, 1, false, 0, false, false)
    rawWin.emit('closed')
    expect(await answer).toBe(false)
    expect(native).not.toHaveBeenCalled()
  })

  it('does not quit when the page reloads with the question up, as the new page never saw it', async () => {
    const { ask, rawWin } = setup()
    const answer = ask(rawWin as unknown as BrowserWindow, 1, false, 0, false, false)
    rawWin.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(await answer).toBe(false)
  })

  it('keeps waiting through an in-page navigation, which leaves the dialog up', async () => {
    const { ask, rawWin, reply, sent } = setup()
    const answer = ask(rawWin as unknown as BrowserWindow, 1, false, 0, false, false)
    rawWin.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    reply(sent().id, true)
    expect(await answer).toBe(true)
  })

  it('does not quit when the page crashes with the question up', async () => {
    const { ask, rawWin } = setup()
    const answer = ask(rawWin as unknown as BrowserWindow, 1, false, 0, false, false)
    rawWin.webContents.emit('render-process-gone', {}, { reason: 'crashed' })
    expect(await answer).toBe(false)
  })

  it('asks in the native dialog when the page never says it got the question', async () => {
    vi.useFakeTimers()
    const { ask, native, win, sent, reply } = setup()
    native.mockResolvedValue(false)
    const answer = ask(win, 1, true, 3, false, false)
    await vi.advanceTimersByTimeAsync(1500)
    expect(native).toHaveBeenCalledWith(win, 1, true, 3, false, false)
    expect(await answer).toBe(false)
    reply(sent().id, true)
    expect(native).toHaveBeenCalledTimes(1)
  })

  it('takes the question back from the page when it falls back to the native dialog', async () => {
    vi.useFakeTimers()
    const { ask, win, rawWin, sent } = setup()
    void ask(win, 1, false, 0, false, false)
    await vi.advanceTimersByTimeAsync(1500)
    expect(rawWin.webContents.send).toHaveBeenLastCalledWith(QUIT_WITHDRAWN, sent().id)
  })

  it('still asks natively when the page is gone before its window says it closed', async () => {
    vi.useFakeTimers()
    const { ask, native, rawWin } = setup()
    const contents = rawWin.webContents
    const answer = ask(rawWin as unknown as BrowserWindow, 1, false, 0, false, false)
    contents.isDestroyed = () => true
    contents.send.mockImplementation(() => {
      throw new TypeError('Object has been destroyed')
    })
    await vi.advanceTimersByTimeAsync(1500)
    expect(native).toHaveBeenCalled()
    expect(await answer).toBe(true)
  })

  it('keeps the question in its own dialog once the page says it got it', async () => {
    vi.useFakeTimers()
    const { ask, native, win, sent, reply, seen } = setup()
    const answer = ask(win, 1, false, 0, false, false)
    seen(sent().id)
    await vi.advanceTimersByTimeAsync(5000)
    expect(native).not.toHaveBeenCalled()
    reply(sent().id, true)
    expect(await answer).toBe(true)
  })

  it('does not take another window saying it got the question as this page having it', async () => {
    vi.useFakeTimers()
    const { ask, native, win, sent, seen } = setup()
    void ask(win, 1, false, 0, false, false)
    seen(sent().id, fakeWindow().webContents)
    await vi.advanceTimersByTimeAsync(1500)
    expect(native).toHaveBeenCalledWith(win, 1, false, 0, false, false)
  })
})

describe('quit wiring in index.ts', () => {
  const source = readFileSync(join(__dirname, 'index.ts'), 'utf-8')

  it("asks through Surco's own dialog, keeping the native box as the fallback", () => {
    expect(source).toMatch(/createQuitConfirm\(\{\s*ipc: ipcMain,/)
    expect(source).toMatch(
      /confirm: \(running, exporting, unsavedCues, playing, recording\) =>\s*quitConfirm\(win,/,
    )
    expect(source).toMatch(
      /quitDialog\(\s*createMenuT\(menuLocale\(\)\),\s*running,\s*exporting,\s*unsavedCues,\s*playing,\s*recording,?\s*\)/,
    )
  })

  // The app must not go before surco-rec has closed the file.
  it('asks about a recording, and waits for its file before quitting', () => {
    expect(source).toContain('recording: () => recorder?.recording() ?? false,')
    expect(source).toMatch(/settle: [^}]*recorder\?\.finish\(\)/)
  })
})
