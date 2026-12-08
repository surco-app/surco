import createNode from 'signalsmith-stretch'
import { STRETCH_WORKLET_FILE } from '../../../../shared/stretchWorklet'

export interface Stretch {
  readonly node: AudioNode
  addBuffers(channels: Float32Array[]): Promise<number>
  dropBuffers(toSeconds?: number): Promise<unknown>
  schedule(change: {
    output?: number
    active?: boolean
    input?: number
    rate?: number
    semitones?: number
    loopStart?: number
    loopEnd?: number
  }): void
  dispose(): void
}

// The library resolves only on the worklet's word that its WASM is up: a WASM that never came up
// left the deck loading for good, with nothing logged. Far over the half second a whole load
// takes here.
export const STRETCH_WAIT_MS = 5000

export async function createStretch(ctx: AudioContext): Promise<Stretch> {
  // Relative to the page so it resolves under file:// in the packaged app and under the
  // dev server alike; both are 'self', which is all the packaged policy allows scripts from.
  // Read here, not on import: a module with no page imports this one too.
  createNode.moduleUrl = new URL(`./${STRETCH_WORKLET_FILE}`, document.baseURI).href
  const made = createNode(ctx)
  let wait: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    wait = setTimeout(
      () => reject(new Error(`the stretcher was not up after ${STRETCH_WAIT_MS} ms`)),
      STRETCH_WAIT_MS,
    )
  })
  let node: Awaited<typeof made>
  try {
    node = await Promise.race([made, late])
  } catch (e) {
    // One that comes up after all would sit in the mixer's graph with no deck to let go of it.
    made.then(
      (n) => {
        n.disconnect()
        void n.release()
      },
      () => {},
    )
    throw e
  } finally {
    clearTimeout(wait)
  }
  return {
    node,
    // Handed over, not cloned: a chunk the deck made for the worklet would otherwise live twice.
    addBuffers: (channels) =>
      node.addBuffers(channels, [...new Set(channels.map((c) => c.buffer))]),
    dropBuffers: (toSeconds) => node.dropBuffers(toSeconds),
    schedule: (change) => node.schedule(change),
    dispose() {
      node.disconnect()
      void node.dropBuffers()
      // The worklet's own process() always asked the audio thread to keep it: every track loaded
      // left a processor and its WASM instance alive until the player was left.
      void node.release()
    },
  }
}
