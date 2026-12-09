import { describe, expect, it, vi } from 'vitest'
import { QUIT_ANSWER, QUIT_ASK, QUIT_SEEN, QUIT_WITHDRAWN } from '../shared/quitApi'
import { createQuitApi } from './quit'

function fakeIpc() {
  return { on: vi.fn(), removeListener: vi.fn(), send: vi.fn() }
}

describe('createQuitApi', () => {
  it('hands the quit question to the renderer and stops after unsubscribing, so a closed dialog never answers twice', () => {
    const ipc = fakeIpc()
    const cb = vi.fn()
    const off = createQuitApi(ipc).onAsk(cb)
    const [channel, listener] = ipc.on.mock.calls[0]
    expect(channel).toBe(QUIT_ASK)
    const question = { id: 3, running: 1, exporting: false }
    listener({}, question)
    expect(cb).toHaveBeenCalledWith(question)
    off()
    expect(ipc.removeListener).toHaveBeenCalledWith(QUIT_ASK, listener)
  })

  it('does not tell the main process the question arrived by itself, as seen is the dialog saying it is mounted', () => {
    const ipc = fakeIpc()
    createQuitApi(ipc).onAsk(vi.fn())
    const [, listener] = ipc.on.mock.calls[0]
    listener({}, { id: 3, running: 1, exporting: false })
    expect(ipc.send).not.toHaveBeenCalled()
  })

  it('tells the main process the question arrived only when the dialog says so', () => {
    const ipc = fakeIpc()
    createQuitApi(ipc).seen(3)
    expect(ipc.send).toHaveBeenCalledWith(QUIT_SEEN, 3)
  })

  it('hands the renderer a question the main process took back', () => {
    const ipc = fakeIpc()
    const cb = vi.fn()
    const off = createQuitApi(ipc).onWithdrawn(cb)
    const [channel, listener] = ipc.on.mock.calls[0]
    expect(channel).toBe(QUIT_WITHDRAWN)
    listener({}, 3)
    expect(cb).toHaveBeenCalledWith(3)
    off()
    expect(ipc.removeListener).toHaveBeenCalledWith(QUIT_WITHDRAWN, listener)
  })

  it('sends the answer back with the question id, so the main process resumes the quit that asked', () => {
    const ipc = fakeIpc()
    createQuitApi(ipc).answer(3, true)
    expect(ipc.send).toHaveBeenCalledWith(QUIT_ANSWER, 3, true)
  })
})
