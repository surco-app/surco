import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import { WINDOW_SAMPLES, WINDOWS, windowsOf } from './embeddingEngine'
import { decodeMono16k } from './ffmpeg'

let dir = ''
let set = ''

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'surco-long-decode-'))
  set = join(dir, 'set.flac')
  // Silent for its first half and a tone for the rest, so a window says where it was read.
  execFileSync(ffmpegStatic as unknown as string, [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=8000:duration=1800'],
    ...['-af', "volume='if(lt(t,900),0,1)':eval=frame", set],
  ])
}, 60_000)

afterAll(() => rmSync(dir, { recursive: true, force: true }))

const loudest = (pcm: Float32Array): number => pcm.reduce((max, v) => Math.max(max, Math.abs(v)), 0)

describe('the audio Similar listens to in a recorded set', () => {
  // Over about 25 minutes the decode overran its ceiling and the set was never listened to.
  it('takes its windows from the start to the end of half an hour of audio', async () => {
    const pcm = await decodeMono16k(set)
    expect(pcm.length).toBe(WINDOWS * WINDOW_SAMPLES)
    const window = (i: number) => pcm.subarray(i * WINDOW_SAMPLES, (i + 1) * WINDOW_SAMPLES)
    expect(loudest(window(0))).toBeLessThan(0.001)
    expect(loudest(window(15))).toBeLessThan(0.001)
    expect(loudest(window(16))).toBeGreaterThan(0.05)
    expect(loudest(window(WINDOWS - 1).subarray(WINDOW_SAMPLES - 1600))).toBeGreaterThan(0.05)
    expect(windowsOf(pcm)).toEqual(pcm)
  }, 60_000)
})
