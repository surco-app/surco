// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  onAudioOutput,
  onSinkSwitch,
  isSwitching,
  audioOutputId,
  outputChannels,
  sharesRoomDevice,
  outputLabel,
  playRouted,
  resetAudioOutput,
  routeAudio,
  setAudioOutput,
  useOutputDevices,
} from './audioOutput'

function fakeSink(rejectIds: string[] = []) {
  const sink = {
    sinkId: '',
    setSinkId: vi.fn((id: string) => {
      if (rejectIds.includes(id)) return Promise.reject(new Error('NotFoundError'))
      sink.sinkId = id
      return Promise.resolve()
    }),
  }
  return sink
}

const output = (deviceId: string) => ({ kind: 'audiooutput', deviceId, label: deviceId })

const flush = () => new Promise((r) => setTimeout(r, 0))

let devices: EventTarget & { enumerateDevices: ReturnType<typeof vi.fn> }

beforeEach(() => {
  devices = Object.assign(new EventTarget(), { enumerateDevices: vi.fn().mockResolvedValue([]) })
  Object.defineProperty(navigator, 'mediaDevices', { value: devices, configurable: true })
})

afterEach(() => {
  resetAudioOutput()
  Reflect.deleteProperty(navigator, 'mediaDevices')
})

describe('routing', () => {
  it('leaves the default path untouched while nothing is chosen', () => {
    const sink = fakeSink()
    routeAudio(sink)
    expect(sink.setSinkId).not.toHaveBeenCalled()
  })

  it('routes every registered sink to the chosen device, including ones registered later', async () => {
    const a = fakeSink()
    routeAudio(a)
    setAudioOutput('dev-1')
    const b = fakeSink()
    routeAudio(b)
    await flush()
    expect(a.setSinkId).toHaveBeenCalledWith('dev-1')
    expect(b.setSinkId).toHaveBeenCalledWith('dev-1')
  })

  it('does nothing when the same id is set again', async () => {
    const sink = fakeSink()
    routeAudio(sink)
    setAudioOutput('dev-1')
    setAudioOutput('dev-1')
    await flush()
    expect(sink.setSinkId).toHaveBeenCalledTimes(1)
  })

  it('falls back to the system output when the device is gone', async () => {
    const sink = fakeSink(['gone'])
    routeAudio(sink)
    setAudioOutput('gone')
    await flush()
    expect(sink.setSinkId).toHaveBeenNthCalledWith(1, 'gone')
    expect(sink.setSinkId).toHaveBeenNthCalledWith(2, '')
  })

  it('does not let a late rejection of an older choice overwrite a newer one', async () => {
    let rejectOld: (e: Error) => void = () => {}
    const sink = {
      sinkId: '',
      setSinkId: vi.fn((id: string) =>
        id === 'old'
          ? new Promise<void>((_, reject) => {
              rejectOld = reject
            })
          : Promise.resolve(),
      ),
    }
    routeAudio(sink)
    setAudioOutput('old')
    setAudioOutput('new')
    rejectOld(new Error('NotFoundError'))
    await flush()
    expect(sink.setSinkId).not.toHaveBeenCalledWith('')
  })

  it('swallows a rejected fallback', async () => {
    const sink = fakeSink(['gone', ''])
    routeAudio(sink)
    setAudioOutput('gone')
    await flush()
    expect(sink.setSinkId).toHaveBeenCalledTimes(2)
  })

  it('moves every sink to the system output when the chosen device vanishes and back when it returns', async () => {
    const a = fakeSink()
    const b = fakeSink()
    routeAudio(a)
    routeAudio(b)
    devices.enumerateDevices.mockResolvedValue([output('dev-1')])
    setAudioOutput('dev-1')
    await flush()
    devices.enumerateDevices.mockResolvedValue([])
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(a.sinkId).toBe('')
    expect(b.sinkId).toBe('')
    devices.enumerateDevices.mockResolvedValue([output('dev-1')])
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(a.sinkId).toBe('dev-1')
    expect(b.sinkId).toBe('dev-1')
  })

  it('leaves sinks alone on devicechange when they already sit where they belong', async () => {
    const sink = fakeSink()
    routeAudio(sink)
    devices.enumerateDevices.mockResolvedValue([output('dev-1')])
    setAudioOutput('dev-1')
    await flush()
    sink.setSinkId.mockClear()
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(sink.setSinkId).not.toHaveBeenCalled()
  })

  it('ignores a devicechange answer that arrives after the choice changed', async () => {
    const sink = fakeSink()
    routeAudio(sink)
    setAudioOutput('dev-1')
    await flush()
    let answer: (d: unknown[]) => void = () => {}
    devices.enumerateDevices.mockReturnValue(new Promise((r) => (answer = r)))
    devices.dispatchEvent(new Event('devicechange'))
    setAudioOutput('')
    await flush()
    sink.setSinkId.mockClear()
    answer([output('dev-1')])
    await flush()
    expect(sink.setSinkId).not.toHaveBeenCalled()
  })

  it('ends on the device after a quick unplug and replug, while the switch away is still landing', async () => {
    const settle: (() => void)[] = []
    const sink = {
      sinkId: '',
      setSinkId: vi.fn(
        (id: string) =>
          new Promise<void>((r) =>
            settle.push(() => {
              sink.sinkId = id
              r()
            }),
          ),
      ),
    }
    routeAudio(sink)
    devices.enumerateDevices.mockResolvedValue([output('dev-1')])
    setAudioOutput('dev-1')
    settle.shift()?.()
    await flush()
    devices.enumerateDevices.mockResolvedValue([])
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    devices.enumerateDevices.mockResolvedValue([output('dev-1')])
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    while (settle.length) {
      settle.shift()?.()
      await flush()
    }
    expect(sink.sinkId).toBe('dev-1')
  })

  it('tries a failed switch again on the next devicechange, as a device just plugged in may not take it yet', async () => {
    const sink = fakeSink()
    routeAudio(sink)
    devices.enumerateDevices.mockResolvedValue([output('dev-1')])
    setAudioOutput('dev-1')
    await flush()
    devices.enumerateDevices.mockResolvedValue([])
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    sink.setSinkId.mockImplementationOnce(() => Promise.reject(new Error('NotReadableError')))
    devices.enumerateDevices.mockResolvedValue([output('dev-1')])
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(sink.sinkId).toBe('')
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(sink.sinkId).toBe('dev-1')
  })

  it('acts only on the latest device list when two answers arrive out of order', async () => {
    const sink = fakeSink()
    routeAudio(sink)
    devices.enumerateDevices.mockResolvedValue([output('dev-1')])
    setAudioOutput('dev-1')
    await flush()
    let older: (d: unknown[]) => void = () => {}
    let newer: (d: unknown[]) => void = () => {}
    devices.enumerateDevices.mockReturnValueOnce(new Promise((r) => (older = r)))
    devices.enumerateDevices.mockReturnValueOnce(new Promise((r) => (newer = r)))
    devices.dispatchEvent(new Event('devicechange'))
    devices.dispatchEvent(new Event('devicechange'))
    newer([output('dev-1')])
    await flush()
    older([])
    await flush()
    expect(sink.sinkId).toBe('dev-1')
  })

  it('does not touch sinks on devicechange when nothing is chosen', async () => {
    const sink = fakeSink()
    routeAudio(sink)
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(sink.setSinkId).not.toHaveBeenCalled()
  })

  it('leaves unregistered sinks alone', async () => {
    const sink = fakeSink()
    const unregister = routeAudio(sink)
    unregister()
    setAudioOutput('dev-1')
    await flush()
    expect(sink.setSinkId).not.toHaveBeenCalled()
  })

  it('works without navigator.mediaDevices', async () => {
    Reflect.deleteProperty(navigator, 'mediaDevices')
    const sink = fakeSink()
    routeAudio(sink)
    setAudioOutput('dev-1')
    await flush()
    expect(sink.setSinkId).toHaveBeenCalledWith('dev-1')
  })
})

describe('useOutputDevices', () => {
  const raw = (kind: string, deviceId: string, label: string) => ({ kind, deviceId, label })

  it('lists real outputs with clean labels and drops pseudo devices', async () => {
    devices.enumerateDevices.mockResolvedValue([
      raw('audiooutput', 'default', 'Default - Speakers'),
      raw('audiooutput', 'communications', 'Communications'),
      raw('audiooutput', '', 'Nameless'),
      raw('audioinput', 'mic', 'Mic'),
      raw('audiooutput', 'abc', 'Studio Display Speakers (05ac:1114)'),
    ])
    const { result } = renderHook(() => useOutputDevices())
    await waitFor(() =>
      expect(result.current).toEqual([{ id: 'abc', label: 'Studio Display Speakers' }]),
    )
  })

  it('refreshes on devicechange', async () => {
    const { result } = renderHook(() => useOutputDevices())
    await waitFor(() => expect(result.current).toEqual([]))
    devices.enumerateDevices.mockResolvedValue([raw('audiooutput', 'x', 'DDJ')])
    act(() => {
      devices.dispatchEvent(new Event('devicechange'))
    })
    await waitFor(() => expect(result.current).toEqual([{ id: 'x', label: 'DDJ' }]))
  })

  it('keeps the answer of the latest enumeration when an older one resolves last', async () => {
    const answers: ((d: unknown[]) => void)[] = []
    devices.enumerateDevices.mockImplementation(() => new Promise((r) => answers.push(r)))
    const { result } = renderHook(() => useOutputDevices())
    act(() => {
      devices.dispatchEvent(new Event('devicechange'))
    })
    answers[1]([raw('audiooutput', 'new', 'New')])
    await waitFor(() => expect(result.current).toEqual([{ id: 'new', label: 'New' }]))
    answers[0]([raw('audiooutput', 'old', 'Old')])
    await flush()
    expect(result.current).toEqual([{ id: 'new', label: 'New' }])
  })

  it('is not loaded until the first enumeration answers', async () => {
    const { result } = renderHook(() => useOutputDevices())
    expect(result.current).toBeNull()
    await waitFor(() => expect(result.current).toEqual([]))
  })

  it('stops listening on unmount', async () => {
    const { unmount } = renderHook(() => useOutputDevices())
    await flush()
    unmount()
    devices.enumerateDevices.mockClear()
    devices.dispatchEvent(new Event('devicechange'))
    expect(devices.enumerateDevices).not.toHaveBeenCalled()
  })

  it('returns an empty list without navigator.mediaDevices', () => {
    Reflect.deleteProperty(navigator, 'mediaDevices')
    const { result } = renderHook(() => useOutputDevices())
    expect(result.current).toEqual([])
  })
})

describe('outputLabel', () => {
  it('strips a trailing USB id or Built-in tag only', () => {
    expect(outputLabel('Studio Display Speakers (05ac:1114)')).toBe('Studio Display Speakers')
    expect(outputLabel('MacBook Pro Speakers (Built-in)')).toBe('MacBook Pro Speakers')
    expect(outputLabel('MacBook Pro Speakers (built-in)')).toBe('MacBook Pro Speakers')
    expect(outputLabel('Speakers (Realtek(R) Audio)')).toBe('Speakers (Realtek(R) Audio)')
  })
})

describe('playRouted', () => {
  it('plays at once when no switch is on its way, so the default path loses no time', () => {
    const el = { ...fakeSink(), play: vi.fn(() => Promise.resolve()) }
    routeAudio(el)
    void playRouted(el, () => true)
    expect(el.play).toHaveBeenCalledOnce()
  })

  it('waits for the switch to the chosen device before sounding, so nothing leaks out of the system output', async () => {
    let land: () => void = () => {}
    const el = {
      sinkId: '',
      setSinkId: vi.fn(() => new Promise<void>((r) => (land = r))),
      play: vi.fn(() => Promise.resolve()),
    }
    routeAudio(el)
    setAudioOutput('dev-1')
    const played = playRouted(el, () => true)
    await flush()
    expect(el.play).not.toHaveBeenCalled()
    land()
    await played
    expect(el.play).toHaveBeenCalledOnce()
  })
})

describe('outputChannels', () => {
  afterEach(() => vi.unstubAllGlobals())

  function stubContext(
    maxChannelCount: number,
    fail = false,
    close = vi.fn().mockResolvedValue(undefined),
    unreadable = false,
  ) {
    const made = vi.fn()
    class FakeContext {
      destination = unreadable
        ? {
            get maxChannelCount(): number {
              throw new Error('InvalidStateError')
            },
          }
        : { maxChannelCount }
      close = close
      constructor(options?: unknown) {
        made(options)
        if (fail) throw new Error('NotFoundError')
      }
    }
    vi.stubGlobal('AudioContext', FakeContext)
    return { close, made }
  }

  it('reads how many channels a device can play and releases the context it opened', async () => {
    const { close, made } = stubContext(4)
    expect(await outputChannels('ddj')).toBe(4)
    expect(made).toHaveBeenCalledWith({ sinkId: 'ddj' })
    expect(close).toHaveBeenCalled()
  })

  it('probes the system output without a sink, as an empty id means no choice', async () => {
    const { made } = stubContext(2)
    expect(await outputChannels('')).toBe(2)
    expect(made).toHaveBeenCalledWith(undefined)
  })

  it('still answers when closing the context fails, as the count was already read', async () => {
    stubContext(4, false, vi.fn().mockRejectedValue(new Error('InvalidStateError')))
    expect(await outputChannels('ddj')).toBe(4)
  })

  it('closes the context even when its channel count cannot be read', async () => {
    const close = vi.fn().mockResolvedValue(undefined)
    stubContext(4, false, close, true)
    expect(await outputChannels('ddj')).toBe(2)
    expect(close).toHaveBeenCalled()
  })

  it('assumes stereo when the device cannot be opened, so a probe never blocks the settings', async () => {
    stubContext(8, true)
    expect(await outputChannels('gone')).toBe(2)
  })
})

describe('the room output choice', () => {
  afterEach(() => resetAudioOutput())

  it('tells whoever follows it, and only when it really changes', () => {
    const listener = vi.fn()
    const off = onAudioOutput(listener)
    setAudioOutput('ddj')
    setAudioOutput('ddj')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(audioOutputId()).toBe('ddj')
    off()
    setAudioOutput('')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('sink switches', () => {
  it('tells a listener before setSinkId is called and after it settles, whether it resolves or rejects', async () => {
    const sink = fakeSink(['bad'])
    const seen: string[] = []
    sink.setSinkId.mockImplementation((id: string) => {
      seen.push(`set ${id}`)
      return id === 'bad' ? Promise.reject(new Error('NotFoundError')) : Promise.resolve()
    })
    onSinkSwitch((phase, which) => {
      if (which === sink) seen.push(phase)
    })
    routeAudio(sink)
    setAudioOutput('ddj')
    await flush()
    expect(seen).toEqual(['before', 'set ddj', 'after'])
    seen.length = 0
    setAudioOutput('bad')
    await flush()
    expect(seen).toEqual(['before', 'set bad', 'before', 'set ', 'after'])
  })

  it('tells it after a switch that changes nothing, as no sinkchange follows one', async () => {
    const sink = fakeSink()
    routeAudio(sink)
    setAudioOutput('ddj')
    await flush()
    const seen: string[] = []
    onSinkSwitch((phase) => seen.push(phase))
    setAudioOutput('')
    setAudioOutput('ddj')
    await flush()
    expect(seen).toEqual(['before', 'before', 'after'])
  })

  it('tells it before a switch made on a device change, where the audio output did not change', async () => {
    const sink = fakeSink()
    routeAudio(sink)
    setAudioOutput('ddj')
    await flush()
    const seen: string[] = []
    onSinkSwitch((phase) => seen.push(phase))
    devices.enumerateDevices.mockResolvedValue([])
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(seen).toEqual(['before', 'after'])
  })

  // The sink is already there: nothing is switched, so nothing is parked and routed again.
  it('says nothing about a switch to the sink the context is already on', async () => {
    const sink = fakeSink()
    const seen: string[] = []
    onSinkSwitch((phase) => seen.push(phase))
    routeAudio(sink)
    setAudioOutput('ddj')
    await flush()
    seen.length = 0
    sink.setSinkId.mockClear()
    devices.enumerateDevices.mockResolvedValue([])
    sink.sinkId = ''
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(sink.setSinkId).toHaveBeenCalledWith('')
    expect(seen).toEqual([])
  })

  it('says whether a sink has a switch on the way', async () => {
    const sink = fakeSink()
    routeAudio(sink)
    expect(isSwitching(sink)).toBe(false)
    setAudioOutput('ddj')
    expect(isSwitching(sink)).toBe(true)
    await flush()
    expect(isSwitching(sink)).toBe(false)
  })
})

describe('sharesRoomDevice', () => {
  const dev = (deviceId: string, label: string, groupId = '') => ({ deviceId, label, groupId })
  const system = dev('default', 'Default - MacBook Speakers (built-in)', 'g1')
  const speakers = dev('spk', 'MacBook Speakers (built-in)', 'g1')
  const jack = dev('jack', 'External Headphones (built-in)', 'g1')
  const cans = dev('cans', 'Cans', 'g2')
  const all = [system, speakers, jack, cans]

  it('resolves the system output by its name, without the default prefix', () => {
    expect(sharesRoomDevice(all, '', 'spk')).toBe(true)
    expect(sharesRoomDevice(all, '', 'jack')).toBe(false)
    expect(sharesRoomDevice(all, '', 'cans')).toBe(false)
  })

  it('falls back to the system output when the chosen device is gone', () => {
    expect(sharesRoomDevice(all, 'gone', 'spk')).toBe(true)
    expect(sharesRoomDevice(all, 'gone', 'cans')).toBe(false)
  })

  // Chromium may give separate outputs of one piece of hardware the same group: a room chosen
  // on one of them must not silence the other.
  it('compares by id alone when the room is on an explicit device that is there', () => {
    expect(sharesRoomDevice(all, 'spk', 'spk')).toBe(true)
    expect(sharesRoomDevice(all, 'spk', 'jack')).toBe(false)
  })

  it('resolves the system output by its group when its name matches nothing and one device has it', () => {
    const named = [dev('default', 'Default', 'g1'), dev('spk', 'Speakers', 'g1'), cans]
    expect(sharesRoomDevice(named, '', 'spk')).toBe(true)
    expect(sharesRoomDevice(named, '', 'cans')).toBe(false)
  })

  it('takes every device as the room when the system output cannot be told apart, the safe side', () => {
    const unknown = [
      dev('default', 'Default', 'g1'),
      dev('spk', 'Speakers', 'g1'),
      dev('jack', 'Jack', 'g1'),
      cans,
    ]
    expect(sharesRoomDevice(unknown, '', 'cans')).toBe(true)
    expect(sharesRoomDevice(unknown, '', 'spk')).toBe(true)
  })

  it.each([
    ['Predeterminado - MacBook Speakers (built-in)'],
    ['デフォルト - MacBook Speakers (built-in)'],
  ])("resolves a system output whose label carries another language's prefix (%s)", (label) => {
    const localized = [dev('default', label, 'g9'), speakers, jack, cans]
    expect(sharesRoomDevice(localized, '', 'spk')).toBe(true)
    expect(sharesRoomDevice(localized, '', 'jack')).toBe(false)
    expect(sharesRoomDevice(localized, '', 'cans')).toBe(false)
  })

  it('takes the longest device name when several end the system output label', () => {
    const plain = dev('plain', 'Speakers', 'g3')
    const usb = dev('usb', 'USB - Speakers', 'g4')
    const nested = [dev('default', 'Predeterminado - USB - Speakers', 'g9'), plain, usb]
    expect(sharesRoomDevice(nested, '', 'usb')).toBe(true)
    expect(sharesRoomDevice(nested, '', 'plain')).toBe(false)
  })

  it('compares plain ids when there is no system entry to resolve', () => {
    const bare = [dev('spk', '', ''), dev('cans', '', '')]
    expect(sharesRoomDevice(bare, 'spk', 'spk')).toBe(true)
    expect(sharesRoomDevice(bare, '', 'spk')).toBe(false)
  })
})
