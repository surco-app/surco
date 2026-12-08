declare module 'signalsmith-stretch' {
  interface StretchNode extends AudioNode {
    schedule(change: object): void
    start(when?: number): void
    stop(when?: number): void
    addBuffers(channels: Float32Array[], transfer?: ArrayBufferLike[]): Promise<number>
    dropBuffers(toSeconds?: number): Promise<unknown>
    // Surco's own, added where the app builds the worklet: the processor stops asking to be kept.
    release(): Promise<unknown>
  }
  interface StretchFactory {
    (ctx: BaseAudioContext): Promise<StretchNode>
    moduleUrl?: string
  }
  const createNode: StretchFactory
  export default createNode
}
