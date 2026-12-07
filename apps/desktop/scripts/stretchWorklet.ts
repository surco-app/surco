import type { Plugin } from 'vite'

export const STRETCH_WORKLET_FILE = 'stretch-worklet.js'

// The package only exposes this module as a blob URL it builds inside createNode, and
// the packaged policy (script-src 'self') refuses blob scripts. Running createNode
// against stubs makes it hand us the exact source it would have put in the blob.
export async function stretchWorkletSource(): Promise<string> {
  const pkg = 'signalsmith-stretch'
  const { default: createNode } = (await import(pkg)) as { default: (ctx: unknown) => Promise<unknown> }
  const g = globalThis as Record<string, unknown>
  const saved = { Blob: g.Blob, AudioWorkletNode: g.AudioWorkletNode, create: URL.createObjectURL }
  let source = ''
  g.AudioWorkletNode = class {
    constructor() {
      throw new Error('worklet not registered')
    }
  }
  g.Blob = class {
    constructor(parts: string[]) {
      source = parts.join('')
    }
  }
  URL.createObjectURL = () => 'blob:captured'
  const ctx = { audioWorklet: { addModule: () => new Promise(() => {}) } }
  try {
    void createNode(ctx)
    await new Promise((resolve) => setTimeout(resolve, 0))
  } finally {
    g.Blob = saved.Blob
    g.AudioWorkletNode = saved.AudioWorkletNode
    URL.createObjectURL = saved.create
  }
  if (!source) throw new Error('signalsmith-stretch did not build a worklet module')
  return source
}

export function stretchWorklet(): Plugin {
  return {
    name: 'surco-stretch-worklet',
    configureServer(server) {
      server.middlewares.use(`/${STRETCH_WORKLET_FILE}`, async (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript')
        res.end(await stretchWorkletSource())
      })
    },
    async generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: STRETCH_WORKLET_FILE,
        source: await stretchWorkletSource(),
      })
    },
  }
}
