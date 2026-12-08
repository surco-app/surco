// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { fakeNode, factory } = vi.hoisted(() => {
  const fakeNode = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    schedule: vi.fn(),
    start: vi.fn(),
    addBuffers: vi.fn(async () => 2.5),
    dropBuffers: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
  }
  const factory = Object.assign(
    vi.fn(async () => fakeNode),
    { moduleUrl: '' },
  )
  return { fakeNode, factory }
})

vi.mock('signalsmith-stretch', () => ({ default: factory }))

import { createStretch, STRETCH_WAIT_MS } from './stretch'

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

  it('forwards schedule and addBuffers to the node the factory returned', async () => {
    const stretch = await createStretch(ctx)
    stretch.schedule({ active: true, rate: 1.02 })
    const channels = [new Float32Array(4)]
    await expect(stretch.addBuffers(channels)).resolves.toBe(2.5)
    expect(fakeNode.schedule).toHaveBeenCalledWith({ active: true, rate: 1.02 })
    expect(fakeNode.addBuffers).toHaveBeenCalledWith(channels, [channels[0].buffer])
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

  // The library resolves only when the worklet says its WASM is up: one that never came up left
  // the deck loading for good, PLAY lit and nothing logged.
  describe('a stretcher that never comes up', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('gives up on it after a while, with a reason the deck can log', async () => {
      vi.useFakeTimers()
      factory.mockImplementationOnce(() => new Promise(() => {}))
      const made = createStretch(ctx)
      const settled = vi.fn()
      made.catch(settled)
      await vi.advanceTimersByTimeAsync(STRETCH_WAIT_MS - 1)
      expect(settled).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      await expect(made).rejects.toThrow(/stretcher/)
    })

    it('disconnects one that comes up after it was given up on', async () => {
      vi.useFakeTimers()
      let comeUp = (_node: typeof fakeNode) => {}
      factory.mockImplementationOnce(() => new Promise((resolve) => (comeUp = resolve)))
      const made = createStretch(ctx).catch(() => null)
      await vi.advanceTimersByTimeAsync(STRETCH_WAIT_MS)
      expect(await made).toBeNull()
      comeUp(fakeNode)
      await vi.advanceTimersByTimeAsync(0)
      expect(fakeNode.disconnect).toHaveBeenCalled()
      expect(fakeNode.release).toHaveBeenCalled()
    })
  })

  it('on dispose disconnects the node and drops its buffers so a closed deck holds no audio', async () => {
    const stretch = await createStretch(ctx)
    stretch.dispose()
    expect(fakeNode.disconnect).toHaveBeenCalled()
    expect(fakeNode.dropBuffers).toHaveBeenCalled()
  })

  // Every track loaded makes a stretcher: one left asking the audio thread to keep it stayed alive,
  // its WASM instance with it, for as long as the player was open.
  it('on dispose tells the worklet to let go of its processor, after its buffers are dropped', async () => {
    const stretch = await createStretch(ctx)
    stretch.dispose()
    expect(fakeNode.release).toHaveBeenCalledOnce()
    expect(fakeNode.release.mock.invocationCallOrder[0]).toBeGreaterThan(
      fakeNode.dropBuffers.mock.invocationCallOrder[0],
    )
  })
})
