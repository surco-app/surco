declare module 'signalsmith-stretch' {
  interface StretchNode extends AudioNode {
    schedule(change: object): void
    start(when?: number): void
    stop(when?: number): void
    addBuffers(channels: Float32Array[], transfer?: ArrayBufferLike[]): Promise<number>
    dropBuffers(toSeconds?: number): Promise<unknown>
  }
  interface StretchFactory {
    (ctx: BaseAudioContext): Promise<StretchNode>
    moduleUrl?: string
  }
  const createNode: StretchFactory
  export default createNode
}
