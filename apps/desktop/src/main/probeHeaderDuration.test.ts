import { execFileSync } from 'node:child_process'
import { mkdtempSync, openSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => tmpdir() } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import { probeHeaderDuration } from './ffmpeg'

const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-header-duration-'))
const streamed = join(dir, 'streamed.flac')
const headed = join(dir, 'headed.wav')

beforeAll(() => {
  const sine = ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8']
  // Encoded to a pipe, the FLAC carries no sample count: its header gives no length.
  const fd = openSync(streamed, 'w')
  execFileSync(FF, [...sine, '-c:a', 'flac', '-f', 'flac', '-'], {
    stdio: ['ignore', fd, 'inherit'],
  })
  execFileSync(FF, ['-y', ...sine, headed])
})

// Read for every track of a list whose waves Surco has not drawn: decoding a whole file there
// would stall the sweep for minutes on a NAS, so a header that says nothing is no length.
describe('probeHeaderDuration', () => {
  it('knows no length for a file whose header gives none, decoding nothing', async () => {
    expect(await probeHeaderDuration(streamed)).toBeNull()
  })

  it('gives the length the header carries', async () => {
    const seconds = (await probeHeaderDuration(headed)) as number
    expect(Math.abs(seconds - 8)).toBeLessThan(0.01)
  })
})
