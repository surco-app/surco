// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHeadphoneBus } from './headphoneBus'

type Edge = { to: FakeNode; output: number; input: number }

class FakeNode {
  out: Edge[] = []
  channelCount = 2
  channelCountMode = 'max'
  channelInterpretation = 'speakers'
  connect = vi.fn((to: FakeNode, output = 0, input = 0) => {
    this.out.push({ to, output, input })
    return to
  })
  disconnect = vi.fn(() => {
    this.out = []
  })
}
class FakeGain extends FakeNode {
  gain = { value: 1 }
}
class FakeDestination extends FakeNode {
  maxChannelCount = 2
  channelCountMode = 'explicit'
}
class FakeStreamDestination extends FakeNode {
  stream = { id: 'cue-stream' }
}
class FakeStreamSource extends FakeNode {
  constructor(readonly stream: unknown) {
    super()
  }
}

class FakeContext {
  state = 'running'
  destination = new FakeDestination()
  made: FakeNode[] = []
  options: unknown
  setSinkId = vi.fn(async (_id: string) => {})
  close = vi.fn(async () => {
    this.state = 'closed'
  })
  suspend = vi.fn(async () => {
    this.state = 'suspended'
  })
  resume = vi.fn(async () => {
    this.state = 'running'
  })
  #make<T extends FakeNode>(node: T): T {
    this.made.push(node)
    return node
  }
  createGain = () => this.#make(new FakeGain())
  createChannelMerger = (inputs = 6) => this.#make(Object.assign(new FakeNode(), { inputs }))
  createChannelSplitter = (outputs = 6) => this.#make(Object.assign(new FakeNode(), { outputs }))
  createMediaStreamDestination = () => this.#make(new FakeStreamDestination())
  createMediaStreamSource = (stream: unknown) => this.#make(new FakeStreamSource(stream))
}

const gainOf = (node: FakeNode): number => (node instanceof FakeGain ? node.gain.value : 1)

function paths(from: FakeNode, to: FakeNode): { edges: Edge[]; gain: number }[] {
  const found: { edges: Edge[]; gain: number }[] = []
  const walk = (node: FakeNode, edges: Edge[], gain: number): void => {
    if (node === to) {
      found.push({ edges, gain })
      return
    }
    for (const edge of node.out) walk(edge.to, [...edges, edge], gain * gainOf(edge.to))
  }
  walk(from, [], gainOf(from))
  return found
}

const heard = (from: FakeNode, to: FakeNode, input = 0): number =>
  paths(from, to)
    .filter((p) => p.edges.at(-1)?.input === input)
    .reduce((sum, p) => sum + p.gain, 0)

const reachable = (from: FakeNode): Set<FakeNode> => {
  const seen = new Set<FakeNode>()
  const walk = (node: FakeNode): void => {
    for (const { to } of node.out) {
      if (seen.has(to)) continue
      seen.add(to)
      walk(to)
    }
  }
  walk(from)
  return seen
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
}

let ctx: FakeContext
let master: FakeGain
let seconds: FakeContext[]
let devices: EventTarget & { enumerateDevices: ReturnType<typeof vi.fn> }
let present: string[]

const make = () =>
  createHeadphoneBus(ctx as unknown as AudioContext, master as unknown as AudioNode)
const tap = (bus: ReturnType<typeof make>, which: 'a' | 'b') =>
  bus.input(which) as unknown as FakeNode
const mergerOf = (c: FakeContext) =>
  c.made.find((n) => 'inputs' in n && reachable(n).has(c.destination)) as FakeNode

beforeEach(() => {
  ctx = new FakeContext()
  master = new FakeGain()
  seconds = []
  present = []
  devices = Object.assign(new EventTarget(), {
    enumerateDevices: vi.fn(async () =>
      present.map((deviceId) => ({ kind: 'audiooutput', deviceId, label: deviceId })),
    ),
  })
  Object.defineProperty(navigator, 'mediaDevices', { value: devices, configurable: true })
  vi.stubGlobal(
    'AudioContext',
    class extends FakeContext {
      constructor(options: unknown) {
        super()
        this.options = options
        this.setSinkId = vi.fn(async (id: string) => {
          if (!present.includes(id)) throw new Error('NotFoundError')
        })
        seconds.push(this)
      }
    },
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'mediaDevices')
})

describe('with no headphones', () => {
  it('connects the room straight to the output and nothing else, as before headphones', () => {
    const bus = make()
    bus.route(null)
    expect(master.out).toEqual([{ to: ctx.destination, output: 0, input: 0 }])
    expect(reachable(tap(bus, 'a')).has(ctx.destination)).toBe(false)
    expect(reachable(tap(bus, 'b')).has(ctx.destination)).toBe(false)
    expect(ctx.destination.channelCount).toBe(2)
    expect(ctx.destination.channelInterpretation).toBe('speakers')
  })
})

describe('split into one cable', () => {
  it('sends the room in mono to the left and the headphones in mono to the right', () => {
    const bus = make()
    bus.setCue('a', true)
    bus.route({ kind: 'split' })
    const merger = mergerOf(ctx)
    expect((merger as FakeNode & { inputs: number }).inputs).toBe(2)
    expect(merger.out).toEqual([{ to: ctx.destination, output: 0, input: 0 }])
    expect(ctx.destination.channelInterpretation).toBe('discrete')
    expect(heard(master, merger, 0)).toBeCloseTo(1)
    expect(heard(tap(bus, 'a'), merger, 0)).toBe(0)
    expect(heard(tap(bus, 'a'), merger, 1)).toBeGreaterThan(0)
    expect(merger.channelInterpretation).toBe('speakers')
  })
})

describe('the MIX and LEVEL knobs', () => {
  const split = () => {
    const bus = make()
    bus.route({ kind: 'split' })
    return { bus, merger: mergerOf(ctx) }
  }

  it('starts with the cues off, MIX in the middle and LEVEL at 0.75', () => {
    const { bus, merger } = split()
    expect(heard(tap(bus, 'a'), merger, 1)).toBe(0)
    expect(heard(tap(bus, 'b'), merger, 1)).toBe(0)
    expect(heard(master, merger, 1)).toBeCloseTo(Math.SQRT1_2 * 0.75)
  })

  it('hears only the cued channel at MIX 0, and nothing with no cue on, as a DJM does', () => {
    const { bus, merger } = split()
    bus.setMix(0)
    bus.setLevel(1)
    expect(heard(master, merger, 1)).toBeCloseTo(0)
    expect(heard(tap(bus, 'a'), merger, 1)).toBe(0)
    bus.setCue('a', true)
    expect(heard(tap(bus, 'a'), merger, 1)).toBeCloseTo(1)
    expect(heard(tap(bus, 'b'), merger, 1)).toBe(0)
  })

  it('blends cue and master with equal power at 0.5, as the crossfader does', () => {
    const { bus, merger } = split()
    bus.setCue('b', true)
    bus.setMix(0.5)
    bus.setLevel(1)
    expect(heard(tap(bus, 'b'), merger, 1)).toBeCloseTo(Math.SQRT1_2)
    expect(heard(master, merger, 1)).toBeCloseTo(Math.SQRT1_2)
  })

  it('hears only the room at MIX 1', () => {
    const { bus, merger } = split()
    bus.setCue('a', true)
    bus.setMix(1)
    bus.setLevel(1)
    expect(heard(tap(bus, 'a'), merger, 1)).toBeCloseTo(0)
    expect(heard(master, merger, 1)).toBeCloseTo(1)
  })

  it('scales the headphones by LEVEL after MIX and never the room', () => {
    const { bus, merger } = split()
    bus.setCue('a', true)
    bus.setMix(0)
    bus.setLevel(0.4)
    expect(heard(tap(bus, 'a'), merger, 1)).toBeCloseTo(0.4)
    expect(heard(master, merger, 0)).toBeCloseTo(1)
  })

  it('turns a channel off the headphones when its CUE goes off', () => {
    const { bus, merger } = split()
    bus.setMix(0)
    bus.setLevel(1)
    bus.setCue('a', true)
    bus.setCue('a', false)
    expect(heard(tap(bus, 'a'), merger, 1)).toBe(0)
  })
})

describe('channels 3 and 4', () => {
  it('leaves the room as with no headphones and the headphones on nothing with only 2 channels', () => {
    const bus = make()
    bus.setCue('a', true)
    bus.route({ kind: 'channels' })
    expect(master.out).toEqual([{ to: ctx.destination, output: 0, input: 0 }])
    expect(reachable(tap(bus, 'a')).has(ctx.destination)).toBe(false)
    expect(ctx.destination.channelCount).toBe(2)
  })

  it('opens four discrete channels: room L/R to 1 and 2, headphones L/R to 3 and 4', () => {
    ctx.destination.maxChannelCount = 4
    const bus = make()
    bus.setCue('a', true)
    bus.setMix(0)
    bus.setLevel(1)
    bus.route({ kind: 'channels' })
    expect(ctx.destination.channelCount).toBe(4)
    expect(ctx.destination.channelCountMode).toBe('explicit')
    expect(ctx.destination.channelInterpretation).toBe('discrete')
    const merger = mergerOf(ctx)
    expect((merger as FakeNode & { inputs: number }).inputs).toBe(4)
    const lanes = (from: FakeNode) =>
      paths(from, merger)
        .filter((p) => p.gain > 0)
        .map((p) => [p.edges.at(-1)?.output, p.edges.at(-1)?.input])
        .sort()
    expect(lanes(master)).toEqual([
      [0, 0],
      [1, 1],
    ])
    expect(lanes(tap(bus, 'a'))).toEqual([
      [0, 2],
      [1, 3],
    ])
  })

  it('spreads a mono room or cue to both sides before splitting, as the system output does', () => {
    ctx.destination.maxChannelCount = 4
    const bus = make()
    bus.route({ kind: 'channels' })
    const splitters = ctx.made.filter((n) => 'outputs' in n)
    expect(splitters).toHaveLength(2)
    for (const splitter of splitters) {
      const feeding = [master, ...ctx.made].filter((n) => n.out.some((e) => e.to === splitter))
      expect(feeding).toHaveLength(1)
      expect(feeding[0]).toMatchObject({
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
      })
    }
  })
})

describe('another device', () => {
  const device = { kind: 'device', id: 'phones', label: 'Phones' } as const

  it('plays the headphones on a second context sent to the device, and the room as before', async () => {
    present = ['phones']
    const bus = make()
    bus.setCue('a', true)
    bus.route(device)
    await flush()
    expect(paths(master, ctx.destination).map((p) => p.edges.length)).toEqual([1])
    const stream = ctx.made.find((n) => n instanceof FakeStreamDestination) as FakeNode
    expect(reachable(tap(bus, 'a')).has(stream)).toBe(true)
    expect(seconds).toHaveLength(1)
    expect(seconds[0].options).toEqual({ latencyHint: 'interactive' })
    expect(seconds[0].setSinkId).toHaveBeenCalledWith('phones')
    const source = seconds[0].made.find((n) => n instanceof FakeStreamSource) as FakeStreamSource
    expect(source.stream).toBe((stream as FakeStreamDestination).stream)
    expect(source.out.map((e) => e.to)).toEqual([seconds[0].destination])
  })

  it('stays silent when the device refuses, never falling back to the system output', async () => {
    const bus = make()
    bus.setCue('a', true)
    bus.route(device)
    await flush()
    expect(seconds[0].setSinkId).toHaveBeenCalledWith('phones')
    expect(seconds[0].setSinkId).not.toHaveBeenCalledWith('')
    expect(seconds[0].made.some((n) => n.out.length > 0)).toBe(false)
    expect(seconds[0].close).toHaveBeenCalled()
    expect(paths(master, ctx.destination).map((p) => p.edges.length)).toEqual([1])
    expect(reachable(tap(bus, 'a')).has(ctx.destination)).toBe(false)
  })

  it('goes silent when the device leaves and comes back when it returns', async () => {
    present = ['phones']
    const bus = make()
    bus.route(device)
    await flush()
    present = []
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(seconds[0].close).toHaveBeenCalled()
    present = ['phones']
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(seconds).toHaveLength(2)
    expect(seconds[1].setSinkId).toHaveBeenCalledWith('phones')
    expect(seconds[1].state).toBe('running')
  })

  it('rests and wakes with the mixer', async () => {
    present = ['phones']
    const bus = make()
    bus.route(device)
    await flush()
    bus.suspend()
    expect(seconds[0].suspend).toHaveBeenCalled()
    bus.resume()
    expect(seconds[0].resume).toHaveBeenCalled()
  })

  it('makes its device context asleep when the mixer is asleep', async () => {
    present = ['phones']
    ctx.state = 'suspended'
    const bus = make()
    bus.route(device)
    await flush()
    expect(seconds[0].suspend).toHaveBeenCalled()
  })
})

describe('whether the cue is live', () => {
  const device = { kind: 'device', id: 'phones', label: 'Phones' } as const

  it('is not with no headphones, and is with a split cable', () => {
    const bus = make()
    expect(bus.live()).toBe(false)
    bus.route({ kind: 'split' })
    expect(bus.live()).toBe(true)
    bus.route(null)
    expect(bus.live()).toBe(false)
  })

  it('is for channels 3 and 4 only when the output has four', () => {
    const bus = make()
    bus.route({ kind: 'channels' })
    expect(bus.live()).toBe(false)
    ctx.destination.maxChannelCount = 4
    bus.route({ kind: 'channels' })
    expect(bus.live()).toBe(true)
  })

  it('is for a device only once its context was sent there, and not when it refuses or leaves', async () => {
    present = ['phones']
    const bus = make()
    bus.route(device)
    expect(bus.live()).toBe(false)
    await flush()
    expect(bus.live()).toBe(true)
    present = []
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(bus.live()).toBe(false)
  })

  it('is not for a device that refuses', async () => {
    const bus = make()
    bus.route(device)
    await flush()
    expect(bus.live()).toBe(false)
  })

  it('tells its listeners each time it changes, and no more once they let go', async () => {
    present = ['phones']
    const bus = make()
    const listener = vi.fn()
    const off = bus.onLive(listener)
    bus.route({ kind: 'split' })
    expect(listener).toHaveBeenCalledTimes(1)
    bus.route({ kind: 'split' })
    expect(listener).toHaveBeenCalledTimes(1)
    off()
    bus.route(null)
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('routing again', () => {
  it('leaves nothing of the previous mode connected', async () => {
    present = ['phones']
    ctx.destination.maxChannelCount = 4
    const bus = make()
    bus.setCue('a', true)
    bus.route({ kind: 'split' })
    bus.route({ kind: 'channels' })
    bus.route({ kind: 'device', id: 'phones', label: 'Phones' })
    await flush()
    bus.route(null)
    await flush()
    expect(master.out).toEqual([{ to: ctx.destination, output: 0, input: 0 }])
    expect(reachable(tap(bus, 'a')).has(ctx.destination)).toBe(false)
    expect(ctx.destination.channelCount).toBe(2)
    expect(ctx.destination.channelInterpretation).toBe('speakers')
    expect(seconds.every((s) => s.state === 'closed')).toBe(true)
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(seconds).toHaveLength(1)
  })

  it('closes a device context whose switch lands after the mode changed', async () => {
    present = ['phones']
    const bus = make()
    bus.route({ kind: 'device', id: 'phones', label: 'Phones' })
    bus.route(null)
    await flush()
    expect(seconds[0].close).toHaveBeenCalledTimes(1)
    expect(seconds[0].made.some((n) => n.out.length > 0)).toBe(false)
  })

  it('closes a refused device context once when the refusal lands after the mode changed', async () => {
    const bus = make()
    bus.route({ kind: 'device', id: 'phones', label: 'Phones' })
    bus.route(null)
    await flush()
    expect(seconds[0].close).toHaveBeenCalledTimes(1)
  })

  const heldCheck = async (leave: (bus: ReturnType<typeof make>) => void) => {
    const bus = make()
    bus.route({ kind: 'device', id: 'phones', label: 'Phones' })
    await flush()
    let answer = (_all: unknown[]) => {}
    devices.enumerateDevices.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    )
    present = ['phones']
    devices.dispatchEvent(new Event('devicechange'))
    leave(bus)
    answer([{ kind: 'audiooutput', deviceId: 'phones', label: 'phones' }])
    await flush()
    expect(seconds).toHaveLength(1)
  }

  it('ignores a device check that answers after the mode changed', () =>
    heldCheck((bus) => bus.route(null)))

  it('ignores a device check that answers after dispose', () => heldCheck((bus) => bus.dispose()))
})

describe('dispose', () => {
  it('disconnects everything it made, closes the device context and stops listening', async () => {
    present = ['phones']
    const added = vi.spyOn(devices, 'addEventListener')
    const removed = vi.spyOn(devices, 'removeEventListener')
    const bus = make()
    bus.setCue('a', true)
    bus.route({ kind: 'device', id: 'phones', label: 'Phones' })
    await flush()
    bus.dispose()
    expect(removed.mock.calls).toEqual(added.mock.calls)
    expect(master.out).toEqual([])
    expect(ctx.made.every((n) => n.out.length === 0)).toBe(true)
    expect(seconds[0].state).toBe('closed')
    devices.dispatchEvent(new Event('devicechange'))
    await flush()
    expect(seconds).toHaveLength(1)
  })
})
