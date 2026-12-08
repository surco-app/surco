import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { patchBufferWalk, stretchWorkletSource } from './stretchWorklet'

describe('stretchWorkletSource', () => {
  it('returns the worklet module the package would have put in a blob, so it can be served from the app origin instead', async () => {
    const code = await stretchWorkletSource()
    expect(code).toContain('registerProcessor')
    expect(code).toContain('signalsmith-stretch')
  })

  it('keeps the package licence with the code it ships', async () => {
    expect(await stretchWorkletSource()).toMatch(/^\/\/ signalsmith-stretch .*MIT/)
  })
})

interface Processor {
  wasmReady: boolean
  bufferLength: number
  buffersIn: number[]
  wasmModule: { HEAP8: Int8Array; exports?: { memory: { buffer: ArrayBuffer } } }
  port: { onmessage: (event: { data: unknown[] }) => void }
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean
}

// The worklet as the app serves it, run in node with its real wasm: the walk under test is the
// one that copies the held buffers into the stretcher's input before each block.
async function processor(): Promise<Processor> {
  let Made: (new (options: object) => Processor) | null = null
  const scope = {
    sampleRate: 1000,
    currentTime: 0,
    AudioWorkletProcessor: class {
      port = { postMessage: () => {}, onmessage: null }
    },
    registerProcessor: (_key: string, made: new (options: object) => Processor) => {
      Made = made
    },
  }
  vm.createContext(scope)
  vm.runInContext(await stretchWorkletSource(), scope)
  if (!Made) throw new Error('no processor registered')
  const p = new (Made as new (options: object) => Processor)({
    numberOfOutputs: 1,
    outputChannelCount: [2],
  })
  for (let i = 0; i < 100 && !p.wasmReady; i++) await new Promise((r) => setTimeout(r, 10))
  return p
}

const call = (p: Processor, method: string, ...args: unknown[]): void =>
  p.port.onmessage({ data: [0, method, ...args] })

// Each held sample is its track index plus one, so a zero is padding and any other value names
// the sample it was copied from.
const held = (p: Processor, lengths: number[]): void => {
  let at = 0
  for (const length of lengths) {
    const left = Float32Array.from({ length }, (_, i) => at + i + 1)
    call(p, 'addBuffers', [left, left.map((v) => -v)])
    at += length
  }
}

// The block reads the bufferLength samples ending at its input time plus the input latency:
// scheduled at input `from` at the context's time 0, that read starts exactly at `from`.
const readFrom = (p: Processor, from: number): { left: number[]; right: number[] } => {
  call(p, 'schedule', { output: 0, active: true, input: from / 1000, rate: 1 })
  p.process([[]], [[new Float32Array(128), new Float32Array(128)]])
  const memory = p.wasmModule.exports?.memory.buffer ?? p.wasmModule.HEAP8.buffer
  const channel = (c: number) => [...new Float32Array(memory, p.buffersIn[c], p.bufferLength)]
  return { left: channel(0), right: channel(1) }
}

const expected = (p: Processor, from: number, heldFrom: number, heldTo: number): number[] =>
  Array.from({ length: p.bufferLength }, (_, i) => {
    const sample = from + i
    return sample >= heldFrom && sample < heldTo ? sample + 1 : 0
  })

describe('the worklet walking its held buffers', () => {
  it('reads a block inside one buffer of several, as the deck feeds it in chunks', async () => {
    const p = await processor()
    held(p, [1000, 1000, 1000])
    const read = readFrom(p, 100)
    expect(read.left).toEqual(expected(p, 100, 0, 3000))
    expect(read.right).toEqual(expected(p, 100, 0, 3000).map((v) => -v))
  })

  it('reads a block across the boundary of two buffers', async () => {
    const p = await processor()
    held(p, [100, 100, 100])
    expect(readFrom(p, 50).left).toEqual(expected(p, 50, 0, 300))
  })

  it('reads a block spanning three buffers', async () => {
    const p = await processor()
    held(p, [50, 50, 50, 50])
    expect(p.bufferLength).toBeGreaterThan(100)
    expect(readFrom(p, 30).left).toEqual(expected(p, 30, 0, 200))
  })

  it('pads with silence a block starting before the first buffer', async () => {
    const p = await processor()
    held(p, [50, 50, 50])
    expect(readFrom(p, -40).left).toEqual(expected(p, -40, 0, 150))
  })

  it('reads from the right place once the oldest buffers are dropped', async () => {
    const p = await processor()
    held(p, [50, 50, 50, 50])
    call(p, 'dropBuffers', 0.1)
    expect(readFrom(p, 80).left).toEqual(expected(p, 80, 100, 200))
  })
})

describe('patchBufferWalk', () => {
  it('fails the build when the package no longer has the walk it fixes, rather than ship it unfixed', () => {
    expect(() => patchBufferWalk('registerProcessor()')).toThrow(/signalsmith-stretch/)
  })
})

describe('the dev server`s worklet', () => {
  // A throw left the request open and became an unhandled rejection: the deck waited on a
  // module that never came, with nothing said.
  it('answers 500 with the reason when the worklet cannot be built', async () => {
    vi.resetModules()
    vi.doMock('signalsmith-stretch', () => ({
      default: async () => {
        new Blob(['registerProcessor()'])
      },
    }))
    try {
      const { stretchWorklet } = await import('./stretchWorklet')
      let handler: ((req: unknown, res: unknown) => Promise<void>) | undefined
      const server = { middlewares: { use: (_path: string, h: typeof handler) => (handler = h) } }
      ;(stretchWorklet().configureServer as (s: unknown) => void)(server)
      const res = { statusCode: 200, setHeader: vi.fn(), end: vi.fn() }

      await handler?.({}, res)

      expect(res.statusCode).toBe(500)
      expect(res.end).toHaveBeenCalledWith(
        expect.stringMatching(/buffer walk to fix was found 0 times/),
      )
    } finally {
      vi.doUnmock('signalsmith-stretch')
      vi.resetModules()
    }
  })
})
