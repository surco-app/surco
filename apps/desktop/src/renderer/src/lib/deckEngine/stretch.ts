import createNode from 'signalsmith-stretch'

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
  stop(when?: number): void
  dispose(): void
}

export async function createStretch(ctx: AudioContext): Promise<Stretch> {
  // Relative to the page so it resolves under file:// in the packaged app and under the
  // dev server alike; both are 'self', which is all the packaged policy allows scripts from.
  // Read here, not on import: a module with no page imports this one too.
  createNode.moduleUrl = new URL('./stretch-worklet.js', document.baseURI).href
  const node = await createNode(ctx)
  return {
    node,
    // Handed over, not cloned: a chunk the deck made for the worklet would otherwise live twice.
    addBuffers: (channels) =>
      node.addBuffers(channels, [...new Set(channels.map((c) => c.buffer))]),
    dropBuffers: (toSeconds) => node.dropBuffers(toSeconds),
    schedule: (change) => node.schedule(change),
    stop: (when) => node.stop(when),
    dispose() {
      node.disconnect()
      void node.dropBuffers()
    },
  }
}
