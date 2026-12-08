import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'

// The package exports no package.json: it is read beside the module it resolves to.
const { version } = JSON.parse(
  readFileSync(
    join(dirname(createRequire(import.meta.url).resolve('signalsmith-stretch')), 'package.json'),
    'utf8',
  ),
) as { version: string }

export const STRETCH_WORKLET_FILE = 'stretch-worklet.js'

// The package only exposes this module as a blob URL it builds inside createNode, and
// the packaged policy (script-src 'self') refuses blob scripts. Running createNode
// against stubs makes it hand us the exact source it would have put in the blob.
export async function stretchWorkletSource(): Promise<string> {
  const pkg = 'signalsmith-stretch'
  const { default: createNode } = (await import(pkg)) as {
    default: (ctx: unknown) => Promise<unknown>
  }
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
  return `// signalsmith-stretch ${version}, MIT License (Signalsmith Audio), buffer walk fixed by Surco\n${patchBufferWalk(source)}`
}

// 1.3.2 walks its held buffers counting the samples it copied as if they were the buffer's
// length, and never moves on the sample it reads from: a block crossing from one buffer into
// the next indexes the second wrongly and throws, which stops the processor for good. The deck
// feeds it 1 s chunks, so the key-locked voice went silent within a second.
const WALK = `\t\t\t\t\t\taudioSamples += count;
\t\t\t\t\t\tblockSamples += count;
\t\t\t\t\t} else { // we're already past this buffer - skip it
\t\t\t\t\t\taudioSamples += audioBuffer[0].length;
\t\t\t\t\t}`
const WALKED = `\t\t\t\t\t\tinputSamples += count;
\t\t\t\t\t\tblockSamples += count;
\t\t\t\t\t}
\t\t\t\t\taudioSamples = bufferEnd;`

// Exact text or nothing: a new release that moved the loop fails the build instead of shipping
// the bug again or half a fix.
export function patchBufferWalk(source: string): string {
  const parts = source.split(WALK)
  if (parts.length !== 2)
    throw new Error(
      `signalsmith-stretch: the buffer walk to fix was found ${parts.length - 1} times, not once`,
    )
  return parts.join(WALKED)
}

export function stretchWorklet(): Plugin {
  return {
    name: 'surco-stretch-worklet',
    configureServer(server) {
      server.middlewares.use(`/${STRETCH_WORKLET_FILE}`, async (_req, res) => {
        try {
          const source = await stretchWorkletSource()
          res.setHeader('Content-Type', 'text/javascript')
          res.end(source)
        } catch (error) {
          res.statusCode = 500
          res.end(String(error))
        }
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
