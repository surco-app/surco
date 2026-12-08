// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { fakeNode, factory } = vi.hoisted(() => {
  const fakeNode = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    schedule: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    addBuffers: vi.fn(async () => 2.5),
    dropBuffers: vi.fn(async () => undefined),
  }
  const factory = Object.assign(
    vi.fn(async () => fakeNode),
    { moduleUrl: '' },
  )
  return { fakeNode, factory }
})

vi.mock('signalsmith-stretch', () => ({ default: factory }))

import { createStretch } from './stretch'

const ctx = {} as AudioContext

describe('createStretch', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('points the package at a worklet served from the app origin, because the packaged policy refuses the blob URL it would build', async () => {
    await createStretch(ctx)
    expect(factory.moduleUrl).toMatch(/stretch-worklet\.js$/)
    expect(factory).toHaveBeenCalledWith(ctx)
  })

  // The worklet's address is the page's own: a module importing this one where there is no page
  // (a test in node, the main process) must not fail on the import.
  it('imports where there is no document, and resolves the worklet only when a stretcher is made', async () => {
    vi.resetModules()
    vi.stubGlobal('document', undefined)
    try {
      await expect(import('./stretch')).resolves.toBeDefined()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('forwards schedule, addBuffers and stop to the node the factory returned', async () => {
    const stretch = await createStretch(ctx)
    stretch.schedule({ active: true, rate: 1.02 })
    const channels = [new Float32Array(4)]
    await expect(stretch.addBuffers(channels)).resolves.toBe(2.5)
    stretch.stop(3)
    expect(fakeNode.schedule).toHaveBeenCalledWith({ active: true, rate: 1.02 })
    expect(fakeNode.addBuffers).toHaveBeenCalledWith(channels, [channels[0].buffer])
    expect(fakeNode.stop).toHaveBeenCalledWith(3)
    expect(stretch.node).toBe(fakeNode)
  })

  // Cloned, each chunk of the window lived twice, and the freed copies stayed resident: the deck's
  // chunks are made for the worklet and handed over whole.
  it('hands the chunks it feeds over to the worklet instead of copying them, a shared channel once', async () => {
    const stretch = await createStretch(ctx)
    const left = new Float32Array(8)
    const right = new Float32Array(8)
    await stretch.addBuffers([left, right])
    await stretch.addBuffers([left, left])
    expect(fakeNode.addBuffers).toHaveBeenNthCalledWith(
      1,
      [left, right],
      [left.buffer, right.buffer],
    )
    expect(fakeNode.addBuffers).toHaveBeenNthCalledWith(2, [left, left], [left.buffer])
  })

  it('on dispose disconnects the node and drops its buffers so a closed deck holds no audio', async () => {
    const stretch = await createStretch(ctx)
    stretch.dispose()
    expect(fakeNode.disconnect).toHaveBeenCalled()
    expect(fakeNode.dropBuffers).toHaveBeenCalled()
  })
})
