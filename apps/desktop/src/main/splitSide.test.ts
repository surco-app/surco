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
  utimesSync,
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
import { type ResplitDeps, resplitSide, splitSide, undoResplit } from './splitSide'
import { createSurcoTrash, type SurcoTrash } from './surcoTrash'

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
      trash: { stash: vi.fn(), restore: vi.fn(), list: vi.fn() },
      usedByLibraries: async (paths) => paths.map(() => false),
      noteWritten: async () => {},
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

describe('resplitSide', () => {
  const tone = (): string => {
    const path = join(dir, 'side.wav')
    ffmpeg('-f', 'lavfi', '-i', 'sine=f=440:r=44100:d=6', '-ac', '2', path)
    return path
  }
  const thirds = [
    { name: 'A1', startSec: 0, endSec: 2 },
    { name: 'A2', startSec: 2, endSec: 4 },
    { name: 'A3', startSec: 4, endSec: 6 },
  ]
  const trashOf = (maxBytes?: number): SurcoTrash =>
    createSurcoTrash(join(dir, 'trash'), { maxBytes }, async () => 1024 ** 4)
  const depsOf = (trash: SurcoTrash = trashOf()): ResplitDeps => ({
    trash,
    usedByLibraries: async (paths) => paths.map(() => false),
  })
  const contents = (folder: string): Record<string, string> =>
    Object.fromEntries(
      readdirSync(folder)
        .sort()
        .map((name) => [name, hash(join(folder, name))]),
    )
  const split = async () => {
    const side = tone()
    const folder = join(dir, 'side')
    const paths = await splitSide(side, thirds)
    return { side, folder, paths, before: contents(folder) }
  }
  const seconds = (path: string): number => samplesOf(path).length / 2 / 44100

  it('rewrites one song and leaves the others byte for byte', async () => {
    const { side, folder, paths, before } = await split()
    const trash = trashOf()
    const { paths: written, backups } = await resplitSide(
      side,
      [{ name: 'A2', startSec: 2.5, endSec: 4 }],
      [paths[1]],
      folder,
      depsOf(trash),
    )
    expect(written).toEqual([paths[1]])
    expect(seconds(paths[1])).toBe(1.5)
    const after = contents(folder)
    expect(after).toEqual({ ...before, 'A2.wav': expect.not.stringMatching(before['A2.wav']) })
    const [kept] = await trash.list()
    expect(kept).toMatchObject({ id: backups[0], originalPath: paths[1], reason: 'deleted' })
    expect(hash(kept.storedPath)).toBe(before['A2.wav'])
  })

  it('writes pieces apart from each other in one go', async () => {
    const { side, folder, paths } = await split()
    const { paths: written } = await resplitSide(
      side,
      [
        { name: 'A1', startSec: 0, endSec: 1.5 },
        { name: 'A3', startSec: 4.5, endSec: 6 },
      ],
      [paths[0], paths[2]],
      folder,
      depsOf(),
    )
    expect(written).toEqual([paths[0], paths[2]])
    expect(written.map(seconds)).toEqual([1.5, 1.5])
  })

  // The converted song keeps its file, so its name is taken. A share may fold case.
  it('gives a new piece another name when its own is taken', async () => {
    const { side, folder, before } = await split()
    const { paths: written } = await resplitSide(
      side,
      [
        { name: 'a1', startSec: 0, endSec: 1.5 },
        { name: 'A1', startSec: 1.5, endSec: 3 },
      ],
      [],
      folder,
      depsOf(),
    )
    expect(written.map((path) => basename(path))).toEqual(['a1 (2).wav', 'A1 (3).wav'])
    expect(contents(folder)).toMatchObject(before)
  })

  it('leaves in place what Backups cannot take', async () => {
    const { side, folder, paths, before } = await split()
    const {
      paths: written,
      backups,
      left,
    } = await resplitSide(
      side,
      [{ name: 'A2', startSec: 2.5, endSec: 4 }],
      [paths[1]],
      folder,
      depsOf(trashOf(1000)),
    )
    expect(backups).toEqual([])
    expect(left).toEqual([paths[1]])
    expect(written).toEqual([join(folder, 'A2 (2).wav')])
    expect(contents(folder)).toMatchObject(before)
  })

  // Making room would delete for good what the same recut had just set aside.
  it('sends nothing out of Backups to make room', async () => {
    const { side, folder, paths, before } = await split()
    const trash = trashOf(statSync(paths[0]).size * 1.5)
    const { paths: written, backups } = await resplitSide(
      side,
      [{ name: 'A1', startSec: 0, endSec: 4 }],
      [paths[0], paths[1]],
      folder,
      depsOf(trash),
    )
    expect(backups).toHaveLength(1)
    expect((await trash.list()).map((entry) => entry.originalPath)).toEqual([paths[0]])
    expect(written).toEqual([paths[0]])
    expect(contents(folder)['A2.wav']).toBe(before['A2.wav'])
  })

  const recut = [
    { name: 'A1', startSec: 0, endSec: 2.5 },
    { name: 'A2', startSec: 2.5, endSec: 4 },
  ]

  it('a failure halfway leaves the old files where they were', async () => {
    const { side, folder, paths, before } = await split()
    const trash = trashOf()
    const { renameWithRetry: rename } =
      await vi.importActual<typeof import('./renameRetry')>('./renameRetry')
    vi.mocked(renameWithRetry)
      .mockImplementationOnce(rename)
      .mockRejectedValueOnce(new Error('rename refused'))
    await expect(
      resplitSide(side, recut, paths.slice(0, 2), folder, depsOf(trash)),
    ).rejects.toThrow('rename refused')
    expect(contents(folder)).toEqual(before)
    expect(await trash.list()).toEqual([])
  })

  it('a file that will not go to Backups leaves the folder as it was', async () => {
    const { side, folder, paths, before } = await split()
    const real = trashOf()
    const stash = vi
      .fn(real.stash)
      .mockImplementationOnce(real.stash)
      .mockRejectedValueOnce(new Error('locked'))
    await expect(
      resplitSide(side, recut, paths.slice(0, 2), folder, {
        ...depsOf({ ...real, stash }),
      }),
    ).rejects.toThrow('locked')
    expect(contents(folder)).toEqual(before)
  })

  it('sets no file aside until the new ones are proven', async () => {
    const { folder, paths, before } = await split()
    const whole = record('whole.flac', 10, 44100)
    const short = join(dir, 'short.flac')
    writeFileSync(short, readFileSync(whole).subarray(0, statSync(whole).size * 0.4))
    const trash = trashOf()
    const stash = vi.spyOn(trash, 'stash')
    await expect(
      resplitSide(
        short,
        [{ name: 'A1', startSec: 0, endSec: 9 }],
        [paths[0]],
        folder,
        depsOf(trash),
      ),
    ).rejects.toThrow('SURCO_ERR:recordingCutShort')
    expect(stash).not.toHaveBeenCalled()
    expect(contents(folder)).toEqual(before)
  })

  it.each(['before', 'while setting aside', 'while naming', 'at the last name'])(
    'leaves the folder as it was when it is cancelled %s',
    async (when) => {
      const { side, folder, paths, before } = await split()
      const trash = trashOf()
      const asked: string[] = []
      const cancel = new AbortController()
      const { renameWithRetry: rename } =
        await vi.importActual<typeof import('./renameRetry')>('./renameRetry')
      const thenCancel = async (from: string, to: string): Promise<void> => {
        await rename(from, to)
        cancel.abort()
      }
      if (when === 'before') cancel.abort()
      if (when === 'while setting aside') {
        const { stash } = trash
        trash.stash = async (...args) => {
          const entry = await stash(...args)
          asked.push(args[0])
          cancel.abort()
          return entry
        }
      }
      if (when === 'while naming') vi.mocked(renameWithRetry).mockImplementationOnce(thenCancel)
      if (when === 'at the last name')
        vi.mocked(renameWithRetry).mockImplementationOnce(rename).mockImplementationOnce(thenCancel)
      await expect(
        resplitSide(side, recut, paths.slice(0, 2), folder, depsOf(trash), cancel.signal),
      ).rejects.toSatisfy(isAbortError)
      // No more files leave the folder once it is cancelled.
      expect(asked).toEqual(when === 'while setting aside' ? [paths[0]] : [])
      expect(contents(folder)).toEqual(before)
      expect(await trash.list()).toEqual([])
    },
  )

  it('makes a new folder when the old one is gone', async () => {
    const side = tone()
    const one = [{ name: 'A1', startSec: 0, endSec: 2 }]
    const deps = depsOf()
    const first = await resplitSide(side, one, [], null, deps)
    expect(first.paths).toEqual([join(dir, 'side', 'A1.wav')])
    const second = await resplitSide(side, one, [], join(dir, 'elsewhere'), deps)
    expect(second.paths).toEqual([join(dir, 'side 2', 'A1.wav')])
    await undoResplit(side, second.undo, [], deps)
    expect(existsSync(join(dir, 'side 2'))).toBe(false)
  })

  // A song joined to one the DJ had taken off the list goes with it.
  it('sets a file aside with nothing to write', async () => {
    const { side, folder, paths } = await split()
    const deps = depsOf()
    const { paths: written, backups } = await resplitSide(side, [], [paths[0]], folder, deps)
    expect(written).toEqual([])
    expect(backups).toHaveLength(1)
    expect(readdirSync(folder)).toEqual(['A2.wav', 'A3.wav'])
  })

  it('never touches the recording', async () => {
    const { side, folder, paths } = await split()
    const before = { hash: hash(side), mtimeMs: statSync(side).mtimeMs }
    const deps = depsOf()
    const { undo } = await resplitSide(side, recut, [paths[0]], folder, deps)
    await undoResplit(side, undo, [], deps)
    await expect(resplitSide(side, recut, [side], folder, deps)).rejects.toThrow()
    expect({ hash: hash(side), mtimeMs: statSync(side).mtimeMs }).toEqual(before)
  })

  it('undo puts the old files back', async () => {
    const { side, folder, paths, before } = await split()
    const trash = trashOf()
    const more = [...recut, { name: 'New', startSec: 4, endSec: 5 }]
    const done = await resplitSide(side, more, paths, folder, depsOf(trash))
    expect(await undoResplit(side, done.undo, [], depsOf(trash))).toEqual({
      notRemoved: [],
      notRestored: [],
    })
    expect(contents(folder)).toEqual(before)
    expect(await trash.list()).toEqual([])
  })

  // Converted in place, or tagged by a program: it is the DJ's file by then.
  it('undo leaves a piece changed since it was written', async () => {
    const { side, folder, paths, before } = await split()
    const deps = depsOf()
    const more = [...recut, { name: 'New', startSec: 4, endSec: 5 }]
    const done = await resplitSide(side, more, paths, folder, deps)
    writeFileSync(done.paths[0], 'converted')
    writeFileSync(done.paths[2], 'tagged')
    const second = hash(done.paths[1])
    const changed = { 'A1.wav': hash(done.paths[0]), 'New.wav': hash(done.paths[2]) }
    expect(await undoResplit(side, done.undo, [], deps)).toEqual({
      notRemoved: [done.paths[0], join(folder, 'A2 (2).wav'), done.paths[2]],
      notRestored: [done.backups[0]],
    })
    expect(contents(folder)).toEqual({
      ...changed,
      'A2 (2).wav': second,
      'A2.wav': before['A2.wav'],
      'A3.wav': before['A3.wav'],
    })
    expect((await deps.trash.list()).map((entry) => entry.id)).toEqual([done.backups[0]])
  })

  it('undo leaves a piece alone when its old file can no longer come back', async () => {
    const { side, folder, paths, before } = await split()
    const deps = depsOf()
    const done = await resplitSide(side, recut, paths.slice(0, 2), folder, deps)
    const written = contents(folder)
    // Its entry is still listed, but the copy itself is not there.
    const [first, second] = await Promise.all(
      done.backups.map(async (id) => (await deps.trash.list()).find((entry) => entry.id === id)),
    )
    rmSync(second?.storedPath as string)
    vi.mocked(renameWithRetry).mockClear()
    expect(await undoResplit(side, done.undo, [], deps)).toEqual({
      notRemoved: [join(folder, 'A1 (2).wav'), done.paths[1]],
      notRestored: [done.backups[1]],
    })
    expect(first?.originalPath).toBe(paths[0])
    expect(vi.mocked(renameWithRetry).mock.calls.map(([from]) => from)).not.toContain(paths[1])
    expect(contents(folder)).toEqual({
      ...written,
      'A1.wav': before['A1.wav'],
      'A1 (2).wav': written['A1.wav'],
    })
  })

  it('undo takes back only a recut of that recording', async () => {
    const { side, folder, paths } = await split()
    const deps = depsOf()
    const done = await resplitSide(side, recut, paths.slice(0, 2), folder, deps)
    const after = contents(folder)
    await expect(undoResplit(join(dir, 'other.wav'), done.undo, [], deps)).rejects.toThrow()
    await expect(undoResplit(side, 'unknown', [], deps)).rejects.toThrow()
    expect(contents(folder)).toEqual(after)
    await undoResplit(side, done.undo, [], deps)
    await expect(undoResplit(side, done.undo, [], deps)).rejects.toThrow()
  })

  // Deleted first, the song would have neither its new file nor its old one.
  it('undo keeps a new piece when something else took the place of its old file', async () => {
    const { side, folder, paths } = await split()
    const deps = depsOf()
    const retitled = [{ name: 'Title', startSec: 2.5, endSec: 4 }]
    const done = await resplitSide(side, retitled, [paths[1]], folder, deps)
    writeFileSync(paths[1], 'mine')
    const after = contents(folder)
    expect(await undoResplit(side, done.undo, [], deps)).toEqual({
      notRemoved: [join(folder, 'Title.wav')],
      notRestored: done.backups,
    })
    expect(contents(folder)).toEqual(after)
  })

  it('undo keeps the other half of a song whose first half was converted in place', async () => {
    const { side, folder, paths } = await split()
    const deps = depsOf()
    const halves = [
      { name: 'A1', startSec: 0, endSec: 1 },
      { name: 'New', startSec: 1, endSec: 2 },
    ]
    const done = await resplitSide(side, halves, [paths[0]], folder, deps)
    writeFileSync(done.paths[0], 'converted')
    const after = contents(folder)
    expect(await undoResplit(side, done.undo, [], deps)).toEqual({
      notRemoved: done.paths,
      notRestored: done.backups,
    })
    expect(contents(folder)).toEqual(after)
  })

  it('undo keeps a piece a library uses by now, and its old file stays in Backups', async () => {
    const { side, folder, paths, before } = await split()
    const deps = depsOf()
    const done = await resplitSide(side, recut, paths.slice(0, 2), folder, deps)
    const after = contents(folder)
    const usedByLibraries = vi.fn(async (asked: string[]) =>
      asked.map((path) => path === done.paths[0]),
    )
    expect(await undoResplit(side, done.undo, [], { ...deps, usedByLibraries })).toEqual({
      notRemoved: [done.paths[0], join(folder, 'A2 (2).wav')],
      notRestored: [done.backups[0]],
    })
    expect(usedByLibraries.mock.calls).toEqual([[done.paths]])
    expect(contents(folder)).toEqual({
      ...after,
      'A2.wav': before['A2.wav'],
      'A2 (2).wav': after['A2.wav'],
    })
  })

  // Nobody asks Music here: the window says which ones it knows to be there.
  it('undo keeps the pieces the window says are in Music', async () => {
    const { side, folder, paths, before } = await split()
    const deps = depsOf()
    const done = await resplitSide(side, recut, paths.slice(0, 2), folder, deps)
    const after = contents(folder)
    expect(await undoResplit(side, done.undo, [done.paths[0]], deps)).toEqual({
      notRemoved: [done.paths[0], join(folder, 'A2 (2).wav')],
      notRestored: [done.backups[0]],
    })
    expect(contents(folder)).toMatchObject({
      'A1.wav': after['A1.wav'],
      'A2.wav': before['A2.wav'],
    })
  })

  it('undo changes nothing when no library can answer', async () => {
    const { side, folder, paths } = await split()
    const deps = depsOf()
    const done = await resplitSide(side, recut, paths.slice(0, 2), folder, deps)
    const after = contents(folder)
    const usedByLibraries = vi.fn().mockRejectedValue(new Error('timed out'))
    expect(await undoResplit(side, done.undo, [], { ...deps, usedByLibraries })).toEqual({
      notRemoved: done.paths,
      notRestored: done.backups,
    })
    expect(contents(folder)).toEqual(after)
  })

  it('undo puts a new piece back when its old file fails to return', async () => {
    const { side, folder, paths } = await split()
    const deps = depsOf()
    const more = [recut[0], { name: 'New', startSec: 2.5, endSec: 4 }]
    const done = await resplitSide(side, more, [paths[0]], folder, deps)
    const after = contents(folder)
    const restore = vi.fn().mockRejectedValue(new Error('share gone'))
    expect(
      await undoResplit(side, done.undo, [], { ...deps, trash: { ...deps.trash, restore } }),
    ).toEqual({ notRemoved: done.paths, notRestored: done.backups })
    expect(contents(folder)).toEqual(after)
  })

  it('can be undone again after an undo that moved nothing', async () => {
    const { side, folder, paths, before } = await split()
    const deps = depsOf()
    const done = await resplitSide(side, recut, paths.slice(0, 2), folder, deps)
    const usedByLibraries = vi.fn().mockRejectedValue(new Error('timed out'))
    await undoResplit(side, done.undo, [], { ...deps, usedByLibraries })
    const restore = vi.fn().mockRejectedValue(new Error('share gone'))
    await undoResplit(side, done.undo, [], { ...deps, trash: { ...deps.trash, restore } })
    expect(await undoResplit(side, done.undo, [], deps)).toEqual({
      notRemoved: [],
      notRestored: [],
    })
    expect(contents(folder)).toEqual(before)
  })

  it('cannot be undone twice once it deleted the new pieces', async () => {
    const { side, folder } = await split()
    const deps = depsOf()
    const done = await resplitSide(side, [{ ...recut[0], name: 'New' }], [], folder, deps)
    await undoResplit(side, done.undo, [], deps)
    await expect(undoResplit(side, done.undo, [], deps)).rejects.toThrow('no such recut')
  })

  it('cannot be undone twice once one old file came back', async () => {
    const { side, folder, paths } = await split()
    const deps = depsOf()
    const pieces = [{ ...recut[0], name: 'New' }]
    const done = await resplitSide(side, pieces, paths.slice(0, 2), folder, deps)
    const restore: SurcoTrash['restore'] = async (id) => {
      if (id === done.backups[1]) throw new Error('share gone')
      return deps.trash.restore(id)
    }
    await undoResplit(side, done.undo, [], { ...deps, trash: { ...deps.trash, restore } })
    await expect(undoResplit(side, done.undo, [], deps)).rejects.toThrow('no such recut')
  })

  it('undo keeps a piece changed while the old files were coming back', async () => {
    const { side, folder, paths, before } = await split()
    const deps = depsOf()
    const more = [recut[0], { name: 'New', startSec: 2.5, endSec: 4 }]
    const done = await resplitSide(side, more, [paths[0]], folder, deps)
    const restore: SurcoTrash['restore'] = async (id) => {
      const hidden = readdirSync(folder).find((name) => name.startsWith('.')) as string
      writeFileSync(join(folder, hidden), 'tagged')
      writeFileSync(done.paths[1], 'tagged')
      return deps.trash.restore(id)
    }
    const both = { ...deps, trash: { ...deps.trash, restore } }
    expect(await undoResplit(side, done.undo, [], both)).toEqual({
      notRemoved: [join(folder, 'A1 (2).wav'), done.paths[1]],
      notRestored: [],
    })
    const now = contents(folder)
    expect(now['A1.wav']).toBe(before['A1.wav'])
    expect(readFileSync(join(folder, 'A1 (2).wav'), 'utf8')).toBe('tagged')
    expect(readFileSync(done.paths[1], 'utf8')).toBe('tagged')
  })

  const again = [
    { name: 'A1', startSec: 0, endSec: 1.5 },
    { name: 'A2', startSec: 1.5, endSec: 4 },
  ]

  it('undoes two recuts one after the other back to the first cuts', async () => {
    const { side, folder, paths, before } = await split()
    const deps = depsOf()
    const first = await resplitSide(side, recut, paths.slice(0, 2), folder, deps)
    const between = contents(folder)
    const second = await resplitSide(side, again, first.paths, folder, deps)
    const nothing = { notRemoved: [], notRestored: [] }
    expect(await undoResplit(side, second.undo, [], deps)).toEqual(nothing)
    expect(contents(folder)).toEqual(between)
    expect(await undoResplit(side, first.undo, [], deps)).toEqual(nothing)
    expect(contents(folder)).toEqual(before)
    expect(await deps.trash.list()).toEqual([])
  })

  it('undoing the first of two recuts touches nothing the second wrote', async () => {
    const { side, folder, paths } = await split()
    const deps = depsOf()
    const first = await resplitSide(side, recut, paths.slice(0, 2), folder, deps)
    const second = await resplitSide(side, again, first.paths, folder, deps)
    const after = contents(folder)
    expect(await undoResplit(side, first.undo, [], deps)).toEqual({
      notRemoved: first.paths,
      notRestored: first.backups,
    })
    expect(contents(folder)).toEqual(after)
    expect(await undoResplit(side, second.undo, [], deps)).toEqual({
      notRemoved: [],
      notRestored: [],
    })
  })

  // Size and time can match by chance on a disk that keeps whole seconds.
  it('never takes for its own a piece a later recut wrote in its place', async () => {
    const { side, folder, paths } = await split()
    const deps = depsOf()
    const first = await resplitSide(side, [recut[1]], [paths[1]], folder, deps)
    const { atime, mtime } = statSync(first.paths[0])
    const same = [{ name: 'A2', startSec: 1, endSec: 2.5 }]
    const second = await resplitSide(side, same, first.paths, folder, deps)
    utimesSync(second.paths[0], atime, mtime)
    const after = contents(folder)
    await undoResplit(side, first.undo, [], deps)
    expect(contents(folder)).toEqual(after)
  })

  it('undo says nothing of a piece the DJ had deleted', async () => {
    const { side, folder, paths, before } = await split()
    const deps = depsOf()
    const done = await resplitSide(side, recut, paths.slice(0, 2), folder, deps)
    rmSync(done.paths[0])
    expect(await undoResplit(side, done.undo, [], deps)).toEqual({
      notRemoved: [],
      notRestored: [],
    })
    expect(contents(folder)).toEqual(before)
  })

  // The DJ changed it before the second recut set it aside: it comes back, but as theirs.
  it('does not take back as its own a piece that was changed in between', async () => {
    const { side, folder, paths } = await split()
    const deps = depsOf()
    const first = await resplitSide(side, recut, paths.slice(0, 2), folder, deps)
    writeFileSync(first.paths[0], 'tagged')
    const tagged = hash(first.paths[0])
    const second = await resplitSide(side, again, first.paths, folder, deps)
    await undoResplit(side, second.undo, [], deps)
    const { notRemoved } = await undoResplit(side, first.undo, [], deps)
    expect(notRemoved).toContain(first.paths[0])
    expect(hash(first.paths[0])).toBe(tagged)
  })

  it('still undoes the first recut after a second one failed', async () => {
    const { side, folder, paths, before } = await split()
    const deps = depsOf()
    const first = await resplitSide(side, recut, paths.slice(0, 2), folder, deps)
    vi.mocked(renameWithRetry).mockRejectedValueOnce(new Error('rename refused'))
    // A move back from another disk can give the file a new time.
    const { restore } = deps.trash
    const touching = async (id: string) => {
      const back = await restore(id)
      utimesSync(back.restoredTo, 1000, 1000)
      return back
    }
    await expect(
      resplitSide(side, again, first.paths, folder, {
        ...deps,
        trash: { ...deps.trash, restore: touching },
      }),
    ).rejects.toThrow('rename refused')
    await undoResplit(side, first.undo, [], deps)
    expect(contents(folder)).toEqual(before)
  })

  it('undo keeps a folder the recut did not make', async () => {
    const side = tone()
    const folder = join(dir, 'mine')
    mkdirSync(folder)
    const deps = depsOf()
    const done = await resplitSide(side, [thirds[0]], [], folder, deps)
    await undoResplit(side, done.undo, [], deps)
    expect(readdirSync(folder)).toEqual([])
  })

  // Its cues are placed on the old audio, and the same name would play another. Asked once
  // for all of them: a question reads every library.
  it('leaves in place a file a library uses, and asks once for all of them', async () => {
    const { side, folder, paths, before } = await split()
    const usedByLibraries = vi.fn(async (asked: string[]) => asked.map((path) => path === paths[0]))
    const deps = { ...depsOf(), usedByLibraries }
    const done = await resplitSide(side, recut, paths.slice(0, 2), folder, deps)
    expect(usedByLibraries.mock.calls).toEqual([[paths.slice(0, 2)]])
    expect(done.left).toEqual([paths[0]])
    expect(done.backups).toHaveLength(1)
    expect(done.paths).toEqual([join(folder, 'A1 (2).wav'), paths[1]])
    expect(contents(folder)['A1.wav']).toBe(before['A1.wav'])
  })

  it('leaves every file in place when no library can answer', async () => {
    const { side, folder, paths, before } = await split()
    const done = await resplitSide(side, recut, paths.slice(0, 2), folder, {
      ...depsOf(),
      usedByLibraries: vi.fn().mockRejectedValue(new Error('timed out')),
    })
    expect(done.left).toEqual(paths.slice(0, 2))
    expect(contents(folder)).toMatchObject(before)
  })

  it('does not wait for the libraries once it is cancelled', async () => {
    const { side, folder, paths, before } = await split()
    const cancel = new AbortController()
    const usedByLibraries = (): Promise<boolean[]> => {
      setImmediate(() => cancel.abort())
      return new Promise(() => {})
    }
    const deps = { ...depsOf(), usedByLibraries }
    await expect(
      resplitSide(side, recut, paths.slice(0, 2), folder, deps, cancel.signal),
    ).rejects.toSatisfy(isAbortError)
    expect(contents(folder)).toEqual(before)
  })

  it('leaves in place a file outside the folder of the side', async () => {
    const { side, folder, paths } = await split()
    const other = join(dir, 'other.wav')
    writeFileSync(other, 'mine')
    const deps = depsOf()
    const done = await resplitSide(side, [], [other, paths[0]], folder, deps)
    expect(done.left).toEqual([other])
    expect(existsSync(other)).toBe(true)
    expect((await deps.trash.list()).map((entry) => entry.originalPath)).toEqual([paths[0]])
  })

  it('says an old file stayed in Backups when it could not put it back', async () => {
    const { side, folder, paths } = await split()
    const deps = depsOf()
    deps.trash.restore = vi.fn().mockRejectedValue(new Error('share gone'))
    vi.mocked(renameWithRetry).mockRejectedValueOnce(new Error('rename refused'))
    const failed = resplitSide(side, recut, [paths[0]], folder, deps)
    await expect(failed).rejects.toThrow(/^SURCO_ERR:songsLeftInBackups: A1\.wav.*rename refused/)
  })

  it('does not pass for cancelled when an old file stayed in Backups', async () => {
    const { side, folder, paths } = await split()
    const deps = depsOf()
    const cancel = new AbortController()
    const { stash } = deps.trash
    deps.trash.stash = async (...args) => {
      const entry = await stash(...args)
      cancel.abort()
      return entry
    }
    deps.trash.restore = vi.fn().mockRejectedValue(new Error('share gone'))
    const failed = resplitSide(side, recut, [paths[0]], folder, deps, cancel.signal)
    await expect(failed).rejects.not.toSatisfy(isAbortError)
  })

  it('undoes the rest when a piece was moved and a copy was deleted', async () => {
    const { side, folder, paths, before } = await split()
    const trash = trashOf()
    const done = await resplitSide(side, recut, paths.slice(0, 2), folder, depsOf(trash))
    const written = contents(folder)
    rmSync(done.paths[0])
    await trash.remove(done.backups[0])
    expect(await undoResplit(side, done.undo, [], depsOf(trash))).toEqual({
      notRemoved: [join(folder, 'A2 (2).wav')],
      notRestored: [done.backups[0]],
    })
    expect(contents(folder)).toEqual({
      'A2 (2).wav': written['A2.wav'],
      'A2.wav': before['A2.wav'],
      'A3.wav': before['A3.wav'],
    })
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
