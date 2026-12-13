// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  outputLabel,
  resetAudioOutput,
  routeAudio,
  setAudioOutput,
  useOutputDevices,
} from './audioOutput'

function fakeSink(rejectIds: string[] = []) {
  return {
    setSinkId: vi.fn((id: string) =>
      rejectIds.includes(id) ? Promise.reject(new Error('NotFoundError')) : Promise.resolve(),
    ),
  }
}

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

  it('brings the sound back when the device is plugged in again', async () => {
    const sink = fakeSink()
    routeAudio(sink)
    setAudioOutput('dev-1')
    await flush()
    sink.setSinkId.mockClear()
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(sink.setSinkId).toHaveBeenCalledWith('dev-1')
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
    await flush()
    expect(result.current).toEqual([])
    devices.enumerateDevices.mockResolvedValue([raw('audiooutput', 'x', 'DDJ')])
    act(() => {
      devices.dispatchEvent(new Event('devicechange'))
    })
    await waitFor(() => expect(result.current).toEqual([{ id: 'x', label: 'DDJ' }]))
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
