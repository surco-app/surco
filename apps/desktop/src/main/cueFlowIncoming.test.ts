import { execFileSync } from 'node:child_process'
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { cueFlowAppLink, packCueFlow } from '../shared/cueFlowPackage'
import { BUNDLED_FLOWS } from '../shared/cueFlows'
import {
  CUE_FLOW_MAX_BYTES,
  CUE_FLOW_MAX_PENDING,
  cueFlowArgs,
  readCueFlowFile,
  registersAppScheme,
  routeCueFlow,
  textOfAppLink,
} from './cueFlowIncoming'

const deps = (over: Partial<Parameters<typeof routeCueFlow>[1]> = {}) => ({
  window: () => null,
  ready: () => true,
  createWindow: vi.fn(),
  send: vi.fn(),
  pending: [] as string[],
  ...over,
})

// Windows hands a double-clicked .surcoflow and a clicked surcoapp:// link over as argv,
// mixed with Chromium's switches and the audio files the old path already takes.
describe('cueFlowArgs', () => {
  it('argv splits files and links', () => {
    expect(
      cueFlowArgs(
        ['Surco.exe', '--x', 'C:\\a.surcoflow', 'surcoapp://flow/abc', 'C:\\b.mp3'],
        () => true,
      ),
    ).toEqual({ files: ['C:\\a.surcoflow'], links: ['surcoapp://flow/abc'] })
  })

  // surco:// is the internal media scheme: a web page must never reach it through argv.
  it('never takes the media scheme for a link', () => {
    expect(cueFlowArgs(['Surco.exe', 'surco://media/x'], () => true)).toEqual({
      files: [],
      links: [],
    })
  })

  it('drops a flow file that is not there', () => {
    expect(cueFlowArgs(['Surco.exe', 'C:\\gone.surcoflow'], () => false).files).toEqual([])
  })
})

describe('textOfAppLink', () => {
  const pack = packCueFlow(BUNDLED_FLOWS[0], 'X')

  it('turns a flow link into its package', () => {
    expect(textOfAppLink(cueFlowAppLink(pack))).toBe(pack)
  })

  // Only the flow host is ours to act on; anything else still reaches the renderer as
  // empty text so the user sees "not a flow" instead of a click that does nothing.
  it('sends any other surcoapp link as not a flow', () => {
    expect(textOfAppLink(cueFlowAppLink(pack).replace('://flow/', '://other/'))).toBe('')
    expect(textOfAppLink('surcoapp://flow/%%%')).toBe('')
  })
})

// Linux ships without the link (the spec leaves it to Import file and drop), and the Store's
// appx manifest declares the scheme itself; a dev build must never claim it for the installed app.
describe('registersAppScheme', () => {
  const env = { platform: 'darwin' as NodeJS.Platform, packaged: true, windowsStore: false }

  it('registers the link on a packaged macOS or Windows install', () => {
    expect(registersAppScheme(env)).toBe(true)
    expect(registersAppScheme({ ...env, platform: 'win32' })).toBe(true)
  })

  it('leaves Linux, the Store and dev builds alone', () => {
    expect(registersAppScheme({ ...env, platform: 'linux' })).toBe(false)
    expect(registersAppScheme({ ...env, platform: 'win32', windowsStore: true })).toBe(false)
    expect(registersAppScheme({ ...env, packaged: false })).toBe(false)
  })
})

describe('routeCueFlow', () => {
  it('cold launch keeps the package', () => {
    const d = deps()
    routeCueFlow('{"a":1}', d)
    expect(d.pending).toEqual(['{"a":1}'])
    expect(d.createWindow).toHaveBeenCalledTimes(1)
  })

  it('only buffers before the app is ready, since the launch itself creates the window', () => {
    const d = deps({ ready: () => false })
    routeCueFlow('{"a":1}', d)
    expect(d.pending).toEqual(['{"a":1}'])
    expect(d.createWindow).not.toHaveBeenCalled()
  })

  // The page can finish loading before React subscribes; a push in that gap reaches no one,
  // so even a loaded window gets nothing pushed until its renderer has drained the buffer,
  // which it does right after it starts listening.
  it('buffers for a window whose renderer has not drained yet, which it does once it mounts', () => {
    const d = deps({ window: () => ({ drained: false }) })
    routeCueFlow('{"a":1}', d)
    expect(d.pending).toEqual(['{"a":1}'])
    expect(d.send).not.toHaveBeenCalled()
  })

  // Links clicked over and over while the window loads must not pile up in main without
  // end; the renderer only needs the latest few when it mounts.
  it('keeps only the latest flows while the window is not up', () => {
    const d = deps({ window: () => ({ drained: false }) })
    for (let i = 0; i < CUE_FLOW_MAX_PENDING + 5; i++) routeCueFlow(String(i), d)
    expect(d.pending).toHaveLength(CUE_FLOW_MAX_PENDING)
    expect(d.pending.at(-1)).toBe(String(CUE_FLOW_MAX_PENDING + 4))
  })

  it('hands the package straight to a window that is up', () => {
    const d = deps({ window: () => ({ drained: true }) })
    routeCueFlow('{"a":1}', d)
    expect(d.send).toHaveBeenCalledWith('{"a":1}')
    expect(d.pending).toEqual([])
  })
})

// A flow is a few KB of JSON. Anything else opened or dropped as one must not be read
// whole into memory and shipped across IPC.
describe('readCueFlowFile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'surco-cueflow-'))

  it('refuses big or foreign files', async () => {
    const big = join(dir, 'big.surcoflow')
    writeFileSync(big, 'x'.repeat(300 * 1024))
    expect(300 * 1024).toBeGreaterThan(CUE_FLOW_MAX_BYTES)
    expect(await readCueFlowFile(big)).toBeNull()

    const foreign = join(dir, 'x.json')
    writeFileSync(foreign, '{}')
    expect(await readCueFlowFile(foreign)).toBeNull()
  })

  it('reads a flow file whatever the case of its extension', async () => {
    const pack = packCueFlow(BUNDLED_FLOWS[0], 'X')
    const file = join(dir, 'ok.SurcoFlow')
    writeFileSync(file, pack)
    expect(await readCueFlowFile(file)).toBe(pack)
  })

  // stat reports size 0 for a device, so a size check alone would let a link to
  // /dev/zero fill main's memory.
  it.skipIf(process.platform === 'win32')('refuses a flow name pointing at a device', async () => {
    const link = join(dir, 'z.surcoflow')
    symlinkSync('/dev/zero', link)
    expect(await readCueFlowFile(link)).toBeNull()
  })

  // Opening a FIFO for reading waits for a writer, which would hang a thread for good.
  it.skipIf(process.platform === 'win32')('refuses a flow name that is a pipe', async () => {
    const fifo = join(dir, 'p.surcoflow')
    execFileSync('mkfifo', [fifo])
    expect(await readCueFlowFile(fifo)).toBeNull()
  })

  it('gives null for a file that cannot be read', async () => {
    expect(await readCueFlowFile(join(dir, 'missing.surcoflow'))).toBeNull()
  })
})
