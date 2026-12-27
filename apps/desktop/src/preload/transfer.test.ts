import { describe, expect, it, vi } from 'vitest'
import type { TransferRequest } from '../shared/transferPlan'
import { createTransferApi } from './transfer'

const REQ: TransferRequest = { from: 'traktor', to: 'rekordbox', playlistIds: ['7'] }

const fakeIpc = () => ({
  invoke: vi.fn(async () => undefined),
  on: vi.fn(),
  removeListener: vi.fn(),
})

describe('createTransferApi', () => {
  it.each([
    ['plan', 'transfer:plan', [REQ]],
    ['start', 'transfer:start', [REQ]],
    ['undo', 'transfer:undo', []],
    ['forget', 'transfer:forget', []],
  ] as const)(
    'invokes its own channel with the same arguments for %s',
    async (op, channel, args) => {
      const ipc = fakeIpc()
      const call = createTransferApi(ipc)[op] as (...a: unknown[]) => Promise<unknown>
      await call(...args)
      expect(ipc.invoke).toHaveBeenCalledWith(channel, ...args)
    },
  )

  // The modal unsubscribes when it closes, and a closed modal must not hear a later transfer.
  it('relays each event and stops on unsubscribe', () => {
    const ipc = fakeIpc()
    const seen = vi.fn()
    const stop = createTransferApi(ipc).onEvent(seen)
    const [channel, listener] = ipc.on.mock.calls[0] as unknown as [
      string,
      (e: unknown, p: unknown) => void,
    ]
    expect(channel).toBe('transfer:event')
    listener({}, { phase: 'writing', to: 'rekordbox' })
    expect(seen).toHaveBeenCalledWith({ phase: 'writing', to: 'rekordbox' })
    stop()
    expect(ipc.removeListener).toHaveBeenCalledWith('transfer:event', listener)
  })
})
