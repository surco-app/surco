import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { statfs } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { ipcMain } from 'electron'
import log from 'electron-log/main'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { SIDE_LEVEL_STEP_SEC } from '../shared/sideCuts'

vi.mock('electron', () => ({ app: { isPackaged: false }, ipcMain: { handle: vi.fn() } }))
vi.mock('electron-log/main', () => ({
  default: { warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return { ...real, statfs: vi.fn(real.statfs) }
})
vi.mock('./renameRetry', async (original) => {
  const real = await original<typeof import('./renameRetry')>()
  return {
    ...real,
    removeTemp: vi.fn(real.removeTemp),
    renameWithRetry: vi.fn(real.renameWithRetry),
  }
})
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import { createActiveConversions } from './activeConversions'
import { isAbortError } from './analysisCancel'
import { registerSplitSideIpc } from './audioIpc'
import { measureSideLevels, probeAudio } from './ffmpeg'
import { removeTemp, renameWithRetry } from './renameRetry'
import { splitSide } from './splitSide'

const FF = ffmpegStatic as unknown as string
const root = mkdtempSync(join(tmpdir(), 'surco-split-side-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let dir = ''
let counter = 0
beforeEach(() => {
  dir = join(root, `case-${counter++}`)
  mkdirSync(dir)
})

const ffmpeg = (...args: string[]): Buffer =>
  execFileSync(FF, ['-v', 'error', '-y', ...args], { maxBuffer: 1024 * 1024 * 256 })

const NOISE = '(random(0)-0.5)|(random(1)-0.5)'
const record = (name: string, seconds: number, rate: number, ...codec: string[]): string => {
  const path = join(dir, name)
  ffmpeg('-f', 'lavfi', '-i', `aevalsrc=${NOISE}:s=${rate}:d=${seconds}`, ...codec, path)
  return path
}

// 24-bit stereo whose every frame holds its own number, so a piece cut one sample away
// from where it was asked cannot match.
function rampWav(name: string, seconds: number, rate: number): string {
  const frames = seconds * rate
  const data = Buffer.alloc(frames * 6)
  for (let i = 0; i < frames; i++) {
    data.writeIntLE(i, i * 6, 3)
    data.writeIntLE(-i, i * 6 + 3, 3)
  }
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(2, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 6, 28)
  head.writeUInt16LE(6, 32)
  head.writeUInt16LE(24, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  const path = join(dir, name)
  writeFileSync(path, Buffer.concat([head, data]))
  return path
}

// Interleaved stereo samples, wide enough to hold any source exactly.
const samplesOf = (path: string, float = false): Int32Array | Float64Array => {
  const raw = ffmpeg('-i', path, '-map', '0:a', '-f', float ? 'f64le' : 's32le', '-')
  const bytes = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
  return float ? new Float64Array(bytes) : new Int32Array(bytes)
}

// The first frame outside the edge fades that differs from the recording, or null.
function firstDifference(
  piece: Int32Array | Float64Array,
  source: Int32Array | Float64Array,
  fromFrame: number,
  rate: number,
): number | null {
  const edge = 2 * (Math.ceil(0.02 * rate) + 1)
  for (let i = edge; i < piece.length - edge; i++)
    if (piece[i] !== source[fromFrame * 2 + i]) return i
  return null
}

const hash = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex')

describe('splitSide', () => {
  it('writes each piece with the samples of the recording', async () => {
    const side = rampWav('Side A.wav', 5, 96000)
    const paths = await splitSide(side, [
      { name: 'A1', startSec: 0.2, endSec: 2.3 },
      { name: 'A2', startSec: 2.5, endSec: 4.9 },
    ])
    expect(paths).toEqual([join(dir, 'Side A', 'A1.wav'), join(dir, 'Side A', 'A2.wav')])
    const source = samplesOf(side)
    const [first, second] = paths.map((path) => samplesOf(path))
    expect(first.length / 2).toBe(2.1 * 96000)
    expect(second.length / 2).toBe(2.4 * 96000)
    expect(firstDifference(first, source, 0.2 * 96000, 96000)).toBeNull()
    expect(firstDifference(second, source, 2.5 * 96000, 96000)).toBeNull()
    // The cut itself is faded: a step in surface noise would click.
    expect(second[0]).toBe(0)
  })

  // Where two tracks run into each other both share one cut, at a time that falls
  // between two samples: every sample has to go to one of them, and to only one.
  it.each([44100, 48000, 96000])(
    'shares a cut between two pieces without losing a sample at %i Hz',
    async (rate) => {
      const side = rampWav('side.wav', 4, rate)
      const cut = 1.9237
      const paths = await splitSide(side, [
        { name: 'A1', startSec: 0, endSec: cut },
        { name: 'A2', startSec: cut, endSec: 4 },
      ])
      const source = samplesOf(side)
      const [first, second] = paths.map((path) => samplesOf(path))
      expect(first.length + second.length).toBe(source.length)
      // Cuts are placed to the millisecond.
      expect(first.length / 2).toBe(Math.round(1.924 * rate))
      expect(firstDifference(first, source, 0, rate)).toBeNull()
      expect(firstDifference(second, source, first.length / 2, rate)).toBeNull()
    },
  )

  it.each(['wav', 'flac', 'aiff'])(
    'keeps the format, depth, rate and channels of a %s',
    async (ext) => {
      const side = record(
        `side.${ext}`,
        3,
        96000,
        ...(ext === 'flac'
          ? ['-c:a', 'flac', '-sample_fmt', 's32']
          : ['-c:a', ext === 'wav' ? 'pcm_s24le' : 'pcm_s24be']),
      )
      const [first] = await splitSide(side, [
        { name: 'A1', startSec: 0, endSec: 1.5 },
        { name: 'A2', startSec: 1.5, endSec: 3 },
      ])
      expect(basename(first)).toBe(`A1.${ext}`)
      const { codecName, sampleFmt, bitsPerRawSample, sampleRate, channels } =
        await probeAudio(side)
      expect(await probeAudio(first)).toMatchObject({
        codecName,
        sampleFmt,
        bitsPerRawSample,
        sampleRate,
        channels,
      })
      expect(bitsPerRawSample).toBe(24)
      expect(firstDifference(samplesOf(first), samplesOf(side), 0, 96000)).toBeNull()
    },
  )

  // 32-bit FLAC is refused by the encoder unless asked for, and 8-bit and 64-bit float
  // recordings have no depth of their own in the probe.
  it.each([
    ['wav', 'pcm_u8', []],
    ['wav', 'pcm_s16le', []],
    ['wav', 'pcm_s32le', []],
    ['wav', 'pcm_f32le', []],
    ['wav', 'pcm_f64le', []],
    ['aiff', 'pcm_s16be', []],
    ['aiff', 'pcm_f32be', []],
    ['flac', 'flac', ['-sample_fmt', 's16']],
    ['flac', 'flac', ['-sample_fmt', 's32', '-bits_per_raw_sample', '32', '-strict', '-2']],
  ])('keeps every bit of a %s holding %s %s', async (ext, codec, extra) => {
    const side = record(`side.${ext}`, 3, 44100, '-c:a', codec, ...extra)
    const paths = await splitSide(side, [
      { name: 'A1', startSec: 0.1, endSec: 1.5 },
      { name: 'A2', startSec: 1.5, endSec: 2.9 },
    ])
    const before = await probeAudio(side)
    const after = await probeAudio(paths[1])
    expect(after.codecName).toBe(before.codecName)
    expect(after.bitsPerRawSample).toBe(before.bitsPerRawSample)
    const float = codec.startsWith('pcm_f')
    const source = samplesOf(side, float)
    expect(firstDifference(samplesOf(paths[0], float), source, 4410, 44100)).toBeNull()
    expect(firstDifference(samplesOf(paths[1], float), source, 66150, 44100)).toBeNull()
  })

  it('leaves the recording untouched', async () => {
    const side = record('side.wav', 3, 44100)
    const before = { hash: hash(side), mtimeMs: statSync(side).mtimeMs }
    await splitSide(side, [
      { name: 'A1', startSec: 0, endSec: 1.5 },
      { name: 'A2', startSec: 1.5, endSec: 3 },
    ])
    expect({ hash: hash(side), mtimeMs: statSync(side).mtimeMs }).toEqual(before)
  })

  // The recording's title and cover describe the whole side, never one of its songs.
  it('does not carry the tags of the recording', async () => {
    const side = record('side.flac', 3, 44100, '-metadata', 'title=Whole side')
    const [first] = await splitSide(side, [
      { name: 'A1', startSec: 0, endSec: 1.5 },
      { name: 'A2', startSec: 1.5, endSec: 3 },
    ])
    const tags = (path: string): string =>
      ffmpeg('-i', path, '-fflags', '+bitexact', '-f', 'ffmetadata', '-').toString().trim()
    expect(tags(side)).toContain('Whole side')
    expect(tags(first)).toBe(';FFMETADATA1')
  })

  const halves = [
    { name: 'A1', startSec: 0, endSec: 1.5 },
    { name: 'A2', startSec: 1.5, endSec: 3 },
  ]

  it('makes a second folder when the first exists', async () => {
    const side = record('side.wav', 3, 44100)
    const [first] = await splitSide(side, halves)
    const kept = hash(first)
    const again = await splitSide(side, halves)
    expect(again[0]).toBe(join(dir, 'side 2', 'A1.wav'))
    expect(hash(first)).toBe(kept)
    expect(readdirSync(join(dir, 'side'))).toEqual(['A1.wav', 'A2.wav'])
  })

  it('gives two runs at once a folder each', async () => {
    const side = record('side.wav', 3, 44100)
    const runs = await Promise.all([splitSide(side, halves), splitSide(side, halves)])
    expect(new Set(runs.flat()).size).toBe(4)
    expect(readdirSync(dir).sort()).toEqual(['side', 'side 2', 'side.wav'])
  })

  // The header promises 10 s and the audio stops before, as a copy that was cut short leaves
  // it: the second piece passes for a good one until its audio is counted.
  it('removes only what it wrote when a piece fails', async () => {
    const whole = record('whole.flac', 10, 44100)
    const side = join(dir, 'side.flac')
    writeFileSync(side, readFileSync(whole).subarray(0, statSync(whole).size * 0.4))
    const before = hash(side)
    await expect(
      splitSide(side, [
        { name: 'A1', startSec: 0, endSec: 2 },
        { name: 'A2', startSec: 2, endSec: 9 },
      ]),
    ).rejects.toThrow('SURCO_ERR:recordingCutShort')
    expect(readdirSync(dir).sort()).toEqual(['side.flac', 'whole.flac'])
    expect(hash(side)).toBe(before)
  })

  // ffmpeg can end well on a full disk with a short file behind it. Told as a damaged
  // recording, the DJ would look for the fault in the vinyl instead of making room.
  it('says the disk is full when a piece comes up short with no room left', async () => {
    const whole = record('whole.flac', 10, 44100)
    const side = join(dir, 'side.flac')
    writeFileSync(side, readFileSync(whole).subarray(0, statSync(whole).size * 0.4))
    vi.mocked(statfs).mockResolvedValueOnce({ bavail: 3, bsize: 4096 } as never)
    await expect(
      splitSide(side, [
        { name: 'A1', startSec: 0, endSec: 2 },
        { name: 'A2', startSec: 2, endSec: 9 },
      ]),
    ).rejects.toThrow('SURCO_ERR:diskFull')
    expect(readdirSync(dir).sort()).toEqual(['side.flac', 'whole.flac'])
  })

  it('leaves a file it did not write when it is cancelled', { timeout: 30_000 }, async () => {
    const side = record('side.flac', 120, 96000, '-c:a', 'flac', '-sample_fmt', 's32')
    const folder = join(dir, 'side')
    const cancel = new AbortController()
    const split = splitSide(
      side,
      [
        { name: 'A1', startSec: 0, endSec: 60 },
        { name: 'A2', startSec: 60, endSec: 120 },
      ],
      cancel.signal,
    )
    const settled = expect(split).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(readdirSync(folder).length).toBeGreaterThan(0), { interval: 5 })
    writeFileSync(join(folder, 'mine.txt'), 'kept')
    cancel.abort()
    await settled
    expect(readdirSync(folder)).toEqual(['mine.txt'])
    expect(existsSync(side)).toBe(true)
  })

  // A finished piece another program holds stays in the user's folder: the log is the only
  // place that says which file it was.
  it('logs a finished piece it could not take back', async () => {
    const side = record('side.wav', 3, 44100)
    const first = join(dir, 'side', 'A1.wav')
    const { renameWithRetry: rename } =
      await vi.importActual<typeof import('./renameRetry')>('./renameRetry')
    vi.mocked(renameWithRetry)
      .mockImplementationOnce(rename)
      .mockRejectedValueOnce(new Error('rename refused'))
    vi.mocked(removeTemp).mockResolvedValueOnce(true)
    vi.mocked(log.warn).mockClear()
    await expect(splitSide(side, halves)).rejects.toThrow('rename refused')
    expect(readdirSync(join(dir, 'side'))).toEqual(['A1.wav'])
    expect(vi.mocked(log.warn).mock.calls.flat()).toContain(first)
  })

  it('tells a cancel before the first piece from a failure', async () => {
    const side = record('side.wav', 3, 44100)
    await expect(splitSide(side, halves, AbortSignal.abort())).rejects.toSatisfy(isAbortError)
    expect(readdirSync(dir)).toEqual(['side.wav'])
  })

  it('answers the window that a split cancelled at once was cancelled', async () => {
    const side = record('side.wav', 3, 44100)
    registerSplitSideIpc({
      media: { isAllowed: () => true, allowAll: vi.fn() },
      conversions: createActiveConversions(),
      tmpFiles: { track: vi.fn(), untrack: vi.fn() },
      keepAwake: { hold: (work) => work(() => {}) },
    })
    const call = (channel: string, ...args: unknown[]): unknown =>
      vi
        .mocked(ipcMain.handle)
        .mock.calls.find(([name]) => name === channel)?.[1]({} as never, ...args)
    vi.mocked(log.error).mockClear()
    const split = call('audio:splitSide', side, halves)
    call('audio:cancelSplitSide', side)
    await expect(split).rejects.toThrow('SURCO_ERR:conversionCancelled')
    expect(log.error).not.toHaveBeenCalled()
    expect(readdirSync(dir)).toEqual(['side.wav'])
  })

  // An encoder writing to a pipe can't go back to put the length in the header. The last
  // FLAC block is a partial one here, so a clock that stops where it starts reads short.
  it('splits a FLAC whose header has no length up to its last sample', async () => {
    const side = join(dir, 'side.flac')
    writeFileSync(
      side,
      ffmpeg('-f', 'lavfi', '-i', `aevalsrc=${NOISE}:s=44100:d=3.05`, '-f', 'flac', '-'),
    )
    expect((await probeAudio(side)).headerSeconds).toBeUndefined()
    const levels = (await measureSideLevels(side)) ?? []
    const paths = await splitSide(side, [
      halves[0],
      { name: 'A2', startSec: 1.5, endSec: levels.length * SIDE_LEVEL_STEP_SEC },
    ])
    const source = samplesOf(side)
    const last = samplesOf(paths[1])
    expect(source.length / 2).toBe(3.05 * 44100)
    expect(last.length / 2).toBe(1.55 * 44100)
    expect(firstDifference(last, source, 1.5 * 44100, 44100)).toBeNull()
  })

  it.each([
    ['a single piece', [{ name: 'A1', startSec: 0, endSec: 3 }]],
    ['a piece under a second', [{ name: 'A1', startSec: 0, endSec: 0.9 }, halves[1]]],
    ['a piece ending before it starts', [halves[0], { name: 'A2', startSec: 3, endSec: 1.6 }]],
    ['a piece past the end', [halves[0], { name: 'A2', startSec: 1.5, endSec: 4 }]],
    ['a piece before the start', [{ name: 'A1', startSec: -1, endSec: 1.5 }, halves[1]]],
    ['pieces out of order', [halves[1], halves[0]]],
    ['overlapping pieces', [halves[0], { name: 'A2', startSec: 1.4, endSec: 3 }]],
    ['a bound that is no number', [halves[0], { name: 'A2', startSec: Number.NaN, endSec: 3 }]],
  ])('refuses %s before touching the disk', async (_case, pieces) => {
    const side = record('side.wav', 3, 44100)
    await expect(splitSide(side, pieces)).rejects.toThrow()
    expect(readdirSync(dir)).toEqual(['side.wav'])
  })

  it('refuses a recording that is not lossless', async () => {
    const mp3 = record('side.mp3', 3, 44100)
    const adpcm = record('adpcm.wav', 3, 44100, '-c:a', 'adpcm_ms')
    await expect(splitSide(mp3, halves)).rejects.toThrow()
    await expect(splitSide(adpcm, halves)).rejects.toThrow()
    expect(readdirSync(dir).sort()).toEqual(['adpcm.wav', 'side.mp3'])
  })

  // Levels come in whole steps, so the last piece can be asked to end up to one step
  // after the audio does.
  it('ends the last piece with the recording when asked for a little more', async () => {
    const side = record('side.wav', 3, 44100)
    const paths = await splitSide(side, [halves[0], { name: 'A2', startSec: 1.5, endSec: 3.05 }])
    const last = samplesOf(paths[1])
    expect(last.length / 2).toBe(1.5 * 44100)
    // Its fade still ends on the last sample instead of after it.
    expect(Math.abs(last[last.length - 1])).toBeLessThan(2 ** 31 / 500)
  })

  it('writes a title with slashes and colons as a valid name', async () => {
    const side = record('side.wav', 3, 44100)
    const paths = await splitSide(side, [
      { ...halves[0], name: 'A1 Intro/Outro: 12" Mix?' },
      { ...halves[1], name: '../../escape' },
    ])
    expect(paths.map((path) => basename(path))).toEqual([
      'A1 Intro-Outro- 12- Mix-.wav',
      '-..-escape.wav',
    ])
    expect(readdirSync(join(dir, 'side')).length).toBe(2)
  })

  it.each([
    ['a device name', 'CON', 'CON_.wav'],
    ['a trailing space', 'Title ', 'Title.wav'],
    ['nothing left', ' ', '1.wav'],
  ])('writes %s as a name Windows accepts', async (_case, name, written) => {
    const side = record('side.wav', 3, 44100)
    const [first] = await splitSide(side, [{ ...halves[0], name }, halves[1]])
    expect(basename(first)).toBe(written)
  })

  it('shortens a name too long for the disk', async () => {
    const side = record('side.wav', 3, 44100)
    const paths = await splitSide(
      side,
      halves.map((half) => ({ ...half, name: 'é'.repeat(300) })),
    )
    expect(new Set(paths).size).toBe(2)
    for (const path of paths)
      expect(Buffer.byteLength(basename(path).normalize('NFD'))).toBeLessThanOrEqual(255)
  })

  it('keeps both pieces when two share a name', async () => {
    const side = record('side.wav', 3, 44100)
    const paths = await splitSide(side, [
      { ...halves[0], name: 'Untitled' },
      { ...halves[1], name: 'UNTITLED' },
    ])
    expect(paths.map((path) => basename(path))).toEqual(['Untitled.wav', 'UNTITLED (2).wav'])
  })

  // Windows drops the final dot of a folder, so the paths handed back would not exist.
  it('names the folder without a final dot', async () => {
    const side = record('Side A..wav', 3, 44100)
    const [first] = await splitSide(side, halves)
    expect(first).toBe(join(dir, 'Side A', 'A1.wav'))
  })

  // A crash leaves the half-written files: the next launch deletes the ones listed.
  it('lists its unfinished files until they are done with', async () => {
    const side = record('side.wav', 3, 44100)
    const listed = new Set<string>()
    const seen: string[] = []
    await splitSide(side, halves, undefined, {
      track: (path) => {
        seen.push(path)
        listed.add(path)
      },
      untrack: (path) => listed.delete(path),
    })
    expect(seen.map((path) => basename(path))).toEqual([
      expect.stringMatching(/^\.A1\.tmp-.{8}\.wav$/),
      expect.stringMatching(/^\.A2\.tmp-.{8}\.wav$/),
    ])
    expect(listed.size).toBe(0)
  })
})

describe('measureSideLevels', () => {
  it('measures a side longer than one read', async () => {
    const side = join(dir, 'tone.wav')
    ffmpeg('-f', 'lavfi', '-i', 'sine=f=440:r=96000:d=5,volume=0.5', '-c:a', 'pcm_s24le', side)
    const levels = await measureSideLevels(side, undefined, 2)
    expect(levels).toHaveLength(50)
    const spread = Math.max(...(levels ?? [])) - Math.min(...(levels ?? []))
    expect(spread).toBeLessThan(0.2)
  })

  // The cut thresholds are in dB of samples in ±1, with both channels at their own level:
  // a downmix that added them would read 3 dB hot.
  it('reads a full scale tone in both channels as -3 dB', async () => {
    const side = join(dir, 'tone.wav')
    ffmpeg('-f', 'lavfi', '-i', 'aevalsrc=sin(2*PI*440*t)|sin(2*PI*440*t):s=44100:d=2', side)
    const levels = (await measureSideLevels(side)) ?? []
    expect(levels[10]).toBeCloseTo(-3.01, 1)
  })

  it('gives silence a finite level', async () => {
    const side = join(dir, 'silence.wav')
    ffmpeg('-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '2', side)
    expect(await measureSideLevels(side)).toEqual(new Array(20).fill(-100))
  })

  it('stops when it is cancelled', async () => {
    const side = record('side.wav', 3, 44100)
    await expect(measureSideLevels(side, AbortSignal.abort())).rejects.toSatisfy(isAbortError)
  })
})
