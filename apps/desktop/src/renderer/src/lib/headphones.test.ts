// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resetAudioOutput } from './audioOutput'
import { cueOutput, resetHeadphones, setHeadphones, watchRoomDevice } from './headphones'

const cans = { kind: 'device' as const, id: 'cans', label: 'Cans' }

afterEach(() => {
  resetHeadphones()
  resetAudioOutput()
  Reflect.deleteProperty(navigator, 'mediaDevices')
})

describe('watchRoomDevice', () => {
  // The default may have moved onto the headphones' device while nobody watched: the old list
  // must not vouch for them while the new one is on its way.
  it('forgets the device list when it stops watching, so a later watcher starts silent', async () => {
    const media = Object.assign(new EventTarget(), {
      enumerateDevices: vi.fn(() =>
        Promise.resolve([{ kind: 'audiooutput', deviceId: 'cans', groupId: 'g' }]),
      ),
    })
    Object.defineProperty(navigator, 'mediaDevices', { value: media, configurable: true })
    setHeadphones(cans)
    const first = new Promise<void>((resolve) => {
      const stop = watchRoomDevice(() => {
        resolve()
        stop()
      })
    })
    await first
    media.enumerateDevices.mockImplementation(() => new Promise(() => {}))
    const stop = watchRoomDevice(() => {})
    expect(cueOutput()).toBeNull()
    stop()
  })
})
