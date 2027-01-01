import { execFileSync } from 'node:child_process'
import { mkdtempSync, openSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => tmpdir() } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import { heldAudio, probeHeaderDuration } from './ffmpeg'

const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-header-duration-'))
const streamed = join(dir, 'streamed.flac')
const headed = join(dir, 'headed.wav')
const xing = join(dir, 'xing.mp3')
const guessed = join(dir, 'guessed.mp3')

beforeAll(() => {
  const sine = ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8']
  // Encoded to a pipe, the FLAC carries no sample count: its header gives no length.
  const fd = openSync(streamed, 'w')
  execFileSync(FF, [...sine, '-c:a', 'flac', '-f', 'flac', '-'], {
    stdio: ['ignore', fd, 'inherit'],
  })
  execFileSync(FF, ['-y', ...sine, headed])
  const vbr = ['-y', ...sine, '-c:a', 'libmp3lame', '-q:a', '2']
  execFileSync(FF, [...vbr, xing])
  execFileSync(FF, [...vbr, '-write_xing', '0', guessed])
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

  // Within the encoder's ~50 ms of delay and padding, far under the second the check allows.
  it("gives an MP3's length from its Xing frame count", async () => {
    const seconds = (await probeHeaderDuration(xing)) as number
    expect(Math.abs(seconds - 8)).toBeLessThan(0.1)
  })

  // With no frame count ffprobe divides the file size by the first frame's bitrate: on a VBR
  // file that is percents off, enough to call the right audio another.
  it('knows no length for an MP3 whose length ffprobe could only estimate from its bitrate', async () => {
    expect(await probeHeaderDuration(guessed)).toBeNull()
  })
})

// Held against the length Engine DJ analysed, to the millisecond: a guess there left the row of
// a VBR MP3 on its old size for good, and the DJ with a warning on every save.
describe('heldAudio', () => {
  it('measures an MP3 whose length ffprobe could only estimate from its bitrate', async () => {
    const audio = await heldAudio(guessed)
    const pcm = execFileSync(FF, ['-v', 'error', '-i', guessed, '-f', 's16le', '-ac', '1', '-'], {
      maxBuffer: 1 << 26,
    })
    expect(audio?.sampleRate).toBe(44100)
    expect(Math.abs((audio?.seconds ?? 0) - pcm.length / 2 / 44100)).toBeLessThan(0.001)
  })

  it('measures a file whose header gives no length', async () => {
    expect(Math.abs(((await heldAudio(streamed))?.seconds ?? 0) - 8)).toBeLessThan(0.001)
  })
})
