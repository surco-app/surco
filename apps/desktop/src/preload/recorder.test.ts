import { describe, expect, it, vi } from 'vitest'
import { createRecorderApi } from './recorder'

function fakeIpc() {
  return { invoke: vi.fn(async () => undefined), on: vi.fn(), removeListener: vi.fn() }
}

describe('createRecorderApi', () => {
  // The window comes and goes while a recording runs: one left behind would draw for nobody,
  // twenty times a second.
  it.each([
    ['onState', 'recorder:state'],
    ['onLevels', 'recorder:levels'],
    ['onNews', 'recorder:news'],
  ] as const)('%s hands over what main sends until it is unsubscribed', (method, channel) => {
    const ipc = fakeIpc()
    const cb = vi.fn()
    const off = createRecorderApi(ipc)[method](cb)
    const [on, listener] = ipc.on.mock.calls[0]
    expect(on).toBe(channel)
    listener({}, { seconds: 3 })
    expect(cb).toHaveBeenCalledWith({ seconds: 3 })
    off()
    expect(ipc.removeListener).toHaveBeenCalledWith(channel, listener)
  })

  it('sends the input with its pair, the name of the recording and the options', () => {
    const ipc = fakeIpc()
    const api = createRecorderApi(ipc)
    void api.choose('mixer', 5)
    void api.keep('Warehouse')
    void api.settle('/m/take.wav', '/m/take.aiff')
    void api.setOptions({ rate: null })
    void api.pickFolder()
    expect(ipc.invoke.mock.calls).toEqual([
      ['recorder:choose', 'mixer', 5],
      ['recorder:keep', 'Warehouse'],
      ['recorder:settle', '/m/take.wav', '/m/take.aiff'],
      ['recorder:setOptions', { rate: null }],
      ['recorder:pickFolder'],
    ])
  })
})
